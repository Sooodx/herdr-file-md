export const PER_FOLDER = 500, TOTAL = 5000, POLL_MS = 10_000;
export const under = (root, path) => /[\\/]$/.test(root) && (!root.endsWith('\\') || /^[A-Za-z]:|^\\/.test(root)) ? root + path : `${root}/${path}`;
export const relativeFile = path => typeof path === 'string' && path !== '' && !path.split('/').some(p => !p || p === '.' || p === '..');
export const parentFolder = path => path.slice(0, Math.max(0, path.lastIndexOf('/')));
export const locationKey = ({ cwd, on, space }) => JSON.stringify([space ?? null, cwd || null, on ?? null]);
const ignored = ['.git', 'node_modules', 'vendor', 'dist', 'build', 'out', 'target', '.next', '.cache', '__pycache__', '.venv', 'coverage'];
export function compareNames(a, b) {
  // The mod runtime's localeCompare does not honor the Intl numeric option.
  // Compare digit runs explicitly so the tree and image navigation agree in
  // both the native runtime and Node, including numbers beyond MAX_SAFE_INTEGER.
  const left = a.toLowerCase().split(/(\d+)/), right = b.toLowerCase().split(/(\d+)/);
  for (let i = 0; i < Math.min(left.length, right.length); i++) {
    let order;
    if (i % 2) {
      const x = left[i].replace(/^0+/, ''), y = right[i].replace(/^0+/, '');
      order = x.length - y.length || (x < y ? -1 : x > y ? 1 : 0);
    } else order = left[i].localeCompare(right[i], undefined, { sensitivity: 'base' });
    if (order) return order;
  }
  return left.length - right.length || a.localeCompare(b);
}

const directoryScript = 'n=0; for p in "$2"/* "$2"/.[!.]* "$2"/..?*; do [ -e "$p" ] || [ -L "$p" ] || continue; name=${p##*/}; [ "$name" = .git ] && continue; if [ -d "$p" ]; then kind=d; else kind=f; fi; printf "%s\\0%s\\0" "$kind" "$name"; n=$((n+1)); [ "$1" = bounded ] && [ "$n" -gt 500 ] && break; done; test -d "$2"';
const psPrefix = '[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); $ErrorActionPreference = "Stop"; ';
/** @param {string} path */
export const psLiteral = path => `'${path.replace(/['‘’‚‛]/g, '$&$&')}'`;
const psChildren = 'Get-ChildItem -LiteralPath $p -Force';
const psIsDir = '($_.PSIsContainer -and (-not ($_.Attributes -band [IO.FileAttributes]::ReparsePoint) -or -not $_.LinkType -or ($_.Target -and [IO.Directory]::Exists(([IO.Path]::Combine([IO.Path]::GetDirectoryName($_.FullName), $_.Target[0]))))))';

/**
 * @template T
 * @param {{ nativeWindows: () => boolean }} host
 * @param {string | null | undefined} on
 * @param {() => Promise<T>} unix
 * @param {() => Promise<T>} windows
 * @param {'shell' | 'workspace'} [fallback]
 */
export async function onPlatform(host, on, unix, windows, fallback = 'workspace') {
  if (!on && host.nativeWindows()) return windows();
  try { return await unix(); }
  catch (error) {
    const programs = fallback === 'shell' ? 'sh' : '(?:sh|find)';
    if (on && new RegExp(`cannot start ${programs}: program not found`, 'i').test(String(error))) return windows();
    throw error;
  }
}

export async function listDirectory(host, context, path, all = false) {
  const { cwd, on } = context, absolute = path ? under(cwd, path) : cwd;
  return onPlatform(host, on, async () => {
    const r = await host.exec('sh', ['-c', directoryScript, 'files', all ? 'all' : 'bounded', absolute], { on });
    if (r.code !== 0) throw new Error(r.stderr || 'Cannot list this folder');
    const fields = r.stdout.split('\0'), out = [];
    for (let i = 0; i + 1 < fields.length; i += 2) out.push({ name: fields[i + 1], dir: fields[i] === 'd' });
    return out;
  }, async () => {
    const script = `${psPrefix} $p = ${psLiteral(absolute)}; @(${psChildren} | Where-Object Name -ne '.git'${all ? '' : ' | Select-Object -First 501'} | ForEach-Object { @{ name=$_.Name; dir=${psIsDir} } }) | ConvertTo-Json -Compress`;
    const r = await host.exec('powershell', ['-NoProfile', '-Command', script], { on });
    if (r.code !== 0) throw new Error(r.stderr || 'Cannot list this folder');
    const result = JSON.parse(r.stdout || '[]');
    return Array.isArray(result) ? result : [result];
  });
}

export function folderEntries(entries, room) {
  return entries.slice(0, Math.max(0, Math.min(PER_FOLDER, room))).sort((a, b) => Number(b.dir) - Number(a.dir) || compareNames(a.name, b.name));
}

export async function searchIndex(host, context) {
  const { cwd, on } = context, opts = { cwd, on };
  const git = await host.exec('git', ['--no-optional-locks', 'ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', '.'], opts).catch(() => null);
  const fields = r => r.stdout.split('\0');
  let paths;
  if (git?.code === 0) paths = fields(git);
  else paths = await onPlatform(host, on, async () => {
    const prune = ignored.flatMap((name, i) => [...(i ? ['-o'] : []), '-name', name]);
    const r = await host.exec('find', ['.', '(', '-type', 'd', '(', ...prune, ')', ')', '-prune', '-o', '!', '-type', 'd', '-print0'], opts);
    if (r.code !== 0 && !r.stdout) throw new Error(r.stderr || 'Cannot search this folder');
    return fields(r).map(path => path.replace(/^\.\//, ''));
  }, async () => {
    const names = ignored.map(psLiteral).join(',');
    const script = `${psPrefix} $root = (Get-Location).Path; $skip = @(${names}); $dirs = New-Object System.Collections.Stack; $dirs.Push($root); while ($dirs.Count) { $p = $dirs.Pop(); ${psChildren} -ErrorAction SilentlyContinue | ForEach-Object { if ($_.PSIsContainer) { if (($skip -notcontains $_.Name) -and -not ($_.Attributes -band [IO.FileAttributes]::ReparsePoint)) { $dirs.Push($_.FullName) } } else { [Console]::Write($_.FullName.Substring($root.TrimEnd('\\').Length + 1).Replace('\\','/') + [char]0) } } }`;
    const r = await host.exec('powershell', ['-NoProfile', '-Command', script], opts);
    if (r.code !== 0 && !r.stdout) throw new Error(r.stderr || 'Cannot search this folder');
    return fields(r);
  });
  return [...new Set(paths.filter(path => path && !path.split('/').includes('.git')))].sort(compareNames)
    .map(path => ({ path, lower: path.toLowerCase() }));
}

export function matches(index, query) {
  const tokens = query.trim().toLowerCase().split(/\s+/), results = [];
  for (const { path, lower } of index) {
    if (tokens.every(token => lower.includes(token))) results.push(path);
    if (results.length === 100) break;
  }
  return results;
}

// This shape and key are intentionally compatible with shipped Files and Changes.
export async function repoStatus(host, root, on, request, current) {
  const scans = host.scans, repo = JSON.stringify([on, root]), now = host.now();
  for (const [key, scan] of scans) {
    if (scan.pollAt <= now || (!scan.pollAt && scan.task.is_done())) scans.delete(key);
  }
  while (current()) {
    let scan = scans.get(repo);
    const pending = scan && !scan.pollAt && !scan.task.is_done();
    const reusable = scan?.status?.code === 0 && host.now() < scan.pollAt &&
      (scan.started >= request.after || (!request.urgent && host.now() < scan.watchAt));
    if (!reusable && (!pending || (request.visiting && scan.started !== undefined && scan.started < request.after))) {
      if (!request.visiting && !host.active()) return null;
      const next = {};
      next.task = host.spawn(async task => {
        await task.sleep(25);
        if (!request.visiting && !task.active()) return;
        next.started = task.now();
        try {
          next.status = await task.exec('git', ['--no-optional-locks', '-c', 'core.fsmonitor=false', 'status', '--porcelain=v1', '-z', '--no-renames', '--untracked-files=all'], { cwd: root, on });
        } catch (error) { next.error = error; }
        finally {
          const finished = task.now(), duration = finished - next.started;
          const delay = duration < 500 ? 0 : Math.min(60_000, 5 * duration);
          next.watchAt = finished + delay;
          next.pollAt = finished + Math.max(POLL_MS, delay);
          if (next.status?.code !== 0 && scans.get(repo) === next) scans.delete(repo);
        }
      });
      scans.set(repo, next);
      scan = next;
    }
    while (current() && !scan.pollAt && !scan.task.is_done()) await host.sleep(50);
    if (!current() || (!scan.pollAt && !request.visiting && !host.active())) return null;
    if (scan.pollAt) return scan;
  }
  return null;
}

export function statusMarks(root, scan) {
  const marks = new Map();
  if (scan?.status?.code === 0) for (const entry of scan.status.stdout.split('\0').filter(Boolean).slice(0, TOTAL)) {
    const xy = entry.slice(0, 2);
    marks.set(under(root, entry.slice(3)), /U|AA|DD/.test(xy) ? 'U' : xy === '??' || xy.includes('A') ? 'A' : xy.includes('D') ? 'D' : 'M');
  }
  return marks;
}

export function markAt(context, path) {
  // Git reports slash-separated paths, including on a native Windows machine.
  const full = /^[a-zA-Z]:|^\\\\/.test(context.cwd ?? '') ? under(context.cwd.replaceAll('\\', '/'), path) : under(context.cwd, path);
  return context.marks.get(full);
}
