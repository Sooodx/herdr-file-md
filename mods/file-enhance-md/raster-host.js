import { Buffer } from 'buffer';
import { createHash } from 'crypto';
import { mkdir, readdir, readFile, unlink, writeFile } from 'fs/promises';
import { rasterCacheDir } from './core/raster-cache.js';

// Subsecond mtime catches same-size edits; inode/ctime also catch replacements
// or copies that preserve the old mtime. Keep the stamp opaque to the core.
const statScript = `[ -f "$1" ] || { [ -e "$1" ] && exit 4; exit 3; };
  LC_ALL=C stat -Lc '%s %i %y %z' -- "$1" 2>/dev/null || LC_ALL=C stat -Lf '%z %i %.9Fm %.9Fc' "$1"`;
const MiB = 1024 ** 2;
const psLiteral = path => `'${path.replace(/['‘’‚‛]/g, '$&$&')}'`;

// Inline Markdown links are workspace-scoped. Check the physical parent and
// final filename before stat AND each binary read, including on remote hosts.
const scopedUnix = `root=$(CDPATH= cd -P "$2" && pwd -P) || exit 3
  parent=\${1%/*}; [ -n "$parent" ] || parent=/
  folder=$(CDPATH= cd -P "$parent" && pwd -P) || exit 3
  p="\${folder%/}/\${1##*/}"
  case "$p" in "\${root%/}/"*) ;; *) exit 6 ;; esac
  if [ -L "$p" ]; then p=$(realpath -- "$p" 2>/dev/null) || exit 6; fi
  case "$p" in "\${root%/}/"*) ;; *) exit 6 ;; esac
  set -- "$p"
`;
// Windows PowerShell's Resolve-Path need not resolve junction targets. Fail
// closed on reparse points below the selected root instead of following them.
const scopedWindows = `$base=[IO.Path]::GetFullPath($root).TrimEnd([char[]]'\\/') + [IO.Path]::DirectorySeparatorChar;
  $p=[IO.Path]::GetFullPath($p);
  if (-not $p.StartsWith($base,[StringComparison]::OrdinalIgnoreCase)) { exit 6 };
  $at=$base;
  foreach ($part in $p.Substring($base.Length).Split([IO.Path]::DirectorySeparatorChar)) {
    $at=[IO.Path]::Combine($at,$part); $item=Get-Item -LiteralPath $at -Force -ErrorAction SilentlyContinue;
    if ($null -eq $item) { exit 3 };
    if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { exit 6 };
  }; `;

export function rasterHost({ appHome, checking, exec, nativeWindows }) {
  const live = () => { if (checking()) throw new Error('Image I/O is disabled during check'); };
  const dir = () => `${appHome()}/${rasterCacheDir}`;
  async function run(path, on, unix, ps, root) {
    live();
    const scope = root ? `$root=${psLiteral(root)}; ${scopedWindows}` : '';
    const windows = () => exec('powershell', ['-NoProfile', '-NonInteractive', '-Command',
      `$ErrorActionPreference='Stop'; $p=${psLiteral(path)}; ${scope}${ps}`], { on });
    if (!on && nativeWindows()) return windows();
    try { return await exec('sh', ['-c', root ? scopedUnix + unix : unix, 'image-preview', path, ...(root ? [root] : [])], { on }); }
    catch (error) {
      if (on && /cannot start sh: program not found/i.test(String(error))) return windows();
      throw error;
    }
  }
  return {
    rasterStat: async (path, on, root) => {
      const r = await run(path, on, statScript, `if (-not (Test-Path -LiteralPath $p)) { exit 3 }; $f=Get-Item -LiteralPath $p; if ($f.PSIsContainer) { exit 4 }; [Console]::Write(('{0} {1} {2}' -f $f.Length,$f.LastWriteTimeUtc.Ticks,$f.CreationTimeUtc.Ticks))`, root);
      if (r.code === 3) return null;
      if (root && r.code === 6) return { blocked: true, error: 'Image link is outside the workspace or cannot be safely resolved' };
      const fields = /^(\d+)[ \t]+(.+)$/.exec(r.stdout.trim());
      if (r.code || !fields) throw new Error('Cannot stat image');
      return { size: Number(fields[1]), stamp: fields[2] };
    },
    readLocalRaster: async path => { live(); return readFile(path); },
    readRasterChunk: async (path, on, offset, blocks, root) => {
      // sh's first positional argument is the path, even for paths with spaces
      // or shell metacharacters. Compute the rest from bounded numeric inputs.
      const unix = `dd if="$1" bs=${MiB} skip=${offset / MiB} count=${blocks} 2>/dev/null | base64`;
      const ps = `$f=[IO.File]::Open($p,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::ReadWrite); try { $null=$f.Seek(${offset},[IO.SeekOrigin]::Begin); $b=New-Object byte[] ${blocks * 1048576}; $n=0; while ($n -lt $b.Length) { $r=$f.Read($b,$n,$b.Length-$n); if (!$r) { break }; $n += $r }; [Console]::Write([Convert]::ToBase64String($b,0,$n)) } finally { $f.Dispose() }`;
      const r = await run(path, on, root ? `[ -f "$1" ] || exit 3; ${unix}` : unix, ps, root);
      if (r.code) throw new Error('Cannot read image bytes');
      return Buffer.from(r.stdout, 'base64');
    },
    hashRaster: bytes => createHash('sha256').update(bytes).digest('hex'),
    decodeUtf8: bytes => Buffer.from(bytes).toString('utf8'),
    encodeUtf8: text => Buffer.from(text, 'utf8'),
    listRasterCache: async () => { live(); await mkdir(dir(), { recursive: true }); return readdir(dir()); },
    hasRasterCache: async name => { live(); return (await readdir(dir())).includes(name); },
    readRasterCache: async name => { live(); return readFile(`${dir()}/${name}`); },
    writeRasterCache: async (name, bytes) => { live(); await writeFile(`${dir()}/${name}`, bytes); },
    removeRasterCache: async name => { live(); await unlink(`${dir()}/${name}`); },
  };
}
