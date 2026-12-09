import { compareNames } from './workspace.js';

const formats = { png: 'PNG', jpg: 'JPEG', jpeg: 'JPEG', webp: 'WebP', gif: 'GIF', bmp: 'BMP', ico: 'ICO' };
const extension = path => /\.([^.\/]+)$/.exec(path)?.[1].toLowerCase();
export const isRaster = path => Object.hasOwn(formats, extension(path));
export const isSvg = path => extension(path) === 'svg';
export const isImage = path => isRaster(path) || isSvg(path);
export const imagePreview = file => file?.mode === 'raster' || file?.mode === 'image';
export const formatBytes = size => size < 1024 ? `${size} B` : size < 1024 ** 2
  ? `${(size / 1024).toFixed(1)} KiB` : `${(size / 1024 ** 2).toFixed(1)} MiB`;

export const imagePaths = (parent, entries) => entries.filter(entry => !entry.dir && isImage(entry.name))
  .map(({ name }) => name).sort(compareNames).map(name => parent ? `${parent}/${name}` : name);

export function siblingNavigation(paths, path) {
  const index = paths.indexOf(path);
  if (index >= 0) return { index: index + 1, count: paths.length, previous: paths[index - 1], next: paths[index + 1] };
  // A deleted image isn't counted, but the nearest surviving neighbors are
  // still reachable. All paths have the same parent, so comparing names has
  // the same ordering as the directory listing.
  const name = path.slice(path.lastIndexOf('/') + 1);
  const next = paths.findIndex(p => compareNames(p.slice(p.lastIndexOf('/') + 1), name) > 0);
  return { index: null, count: paths.length, previous: paths[(next < 0 ? paths.length : next) - 1], next: paths[next] };
}

function invalid() { throw new Error('Corrupted or unsupported image'); }

const crcTable = Uint32Array.from({ length: 256 }, (_, value) => {
  for (let bit = 0; bit < 8; bit++) value = (value >>> 1) ^ ((value & 1) ? 0xedb88320 : 0);
  return value;
});

function pngCrc(bytes, start, end) {
  let crc = 0xffffffff;
  for (let i = start; i < end; i++) crc = (crc >>> 8) ^ crcTable[(crc ^ bytes[i]) & 255];
  return (crc ^ 0xffffffff) >>> 0;
}

// Read container headers, not pixels. Check enough structure to catch short
// and mismatched files before sending them to the native image decoder.
export function rasterMetadata(bytes, path) {
  const kind = formats[extension(path)], n = bytes.length;
  const d = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const text = (i, s) => i + s.length <= n && [...s].every((c, j) => bytes[i + j] === c.charCodeAt(0));
  const le16 = i => d.getUint16(i, true), le32 = i => d.getUint32(i, true);
  const le24 = i => bytes[i] + bytes[i + 1] * 256 + bytes[i + 2] * 65536;
  let width, height;
  if (kind === 'PNG' && text(0, '\x89PNG\r\n\x1a\n') && n >= 45 && d.getUint32(8) === 13 && text(12, 'IHDR')) {
    width = d.getUint32(16); height = d.getUint32(20);
    let data = false, end = false;
    for (let i = 8; i + 12 <= n;) {
      const len = d.getUint32(i), next = i + 12 + len;
      if (next > n || pngCrc(bytes, i + 4, next - 4) !== d.getUint32(next - 4)) invalid();
      if (text(i + 4, 'IDAT') && len) data = true;
      if (text(i + 4, 'IEND')) { end = len === 0; break; }
      i = next;
    }
    if (!data || !end) invalid();
  } else if (kind === 'JPEG' && text(0, '\xff\xd8')) {
    let scan = false, i = 2;
    while (i < n && bytes[i] === 0xff) {
      while (bytes[i] === 0xff) i++;
      const marker = bytes[i++];
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
      if (i + 2 > n) invalid();
      const len = d.getUint16(i);
      if (len < 2 || i + len > n) invalid();
      if (marker === 0xda) { scan = true; i += len; break; }
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        if (len < 8) invalid();
        height = d.getUint16(i + 3); width = d.getUint16(i + 5);
      }
      i += len;
    }
    let end = false;
    if (scan) for (let j = n - 2; j >= i; j--) if (bytes[j] === 0xff && bytes[j + 1] === 0xd9) { end = true; break; }
    if (!scan || !end) invalid();
  } else if (kind === 'WebP' && n >= 20 && text(0, 'RIFF') && text(8, 'WEBP')) {
    const end = le32(4) + 8;
    if (end > n || end < 20) invalid();
    let canvas, frame;
    for (let i = 12; i + 8 <= end;) {
      const len = le32(i + 4), p = i + 8, next = p + len + (len & 1);
      if (next > end) invalid();
      if (text(i, 'VP8X') && len === 10) canvas = [le24(p + 4) + 1, le24(p + 7) + 1];
      if (text(i, 'VP8L') && len >= 5 && bytes[p] === 0x2f) {
        const word = le32(p + 1);
        frame = [(word & 0x3fff) + 1, ((word >>> 14) & 0x3fff) + 1];
      }
      if (text(i, 'VP8 ') && len >= 10 && text(p + 3, '\x9d\x01\x2a')) frame = [le16(p + 6) & 0x3fff, le16(p + 8) & 0x3fff];
      if (text(i, 'ANMF') && len > 16 && canvas) frame = canvas;
      i = next;
    }
    if (!frame) invalid();
    [width, height] = canvas ?? frame;
  } else if (kind === 'GIF' && n >= 14 && (text(0, 'GIF87a') || text(0, 'GIF89a'))) {
    width = le16(6); height = le16(8);
    const table = flags => flags & 0x80 ? 3 * (2 << (flags & 7)) : 0;
    let i = 13 + table(bytes[10]), frame = false, end = false;
    while (i < n) {
      const marker = bytes[i++];
      if (marker === 0x3b) { end = true; break; }
      if (marker === 0x2c && i + 9 <= n) {
        i += 9 + table(bytes[i + 8]);
        if (i >= n || bytes[i] < 2 || bytes[i++] > 8) invalid();
        frame = true;
      } else if (marker === 0x21 && i < n) i++;
      else invalid();
      for (;;) {
        if (i >= n) invalid();
        const len = bytes[i++];
        if (!len) break;
        i += len;
      }
    }
    if (!frame || !end) invalid();
  } else if (kind === 'BMP' && n >= 26 && text(0, 'BM')) {
    const end = le32(2) || n, pixels = le32(10), dib = le32(14);
    if (end > n || pixels >= end || dib + 14 > pixels) invalid();
    let bpp, compression = 0;
    if (dib === 12) { width = le16(18); height = le16(20); bpp = le16(24); }
    else if (dib >= 40) {
      width = d.getInt32(18, true); height = Math.abs(d.getInt32(22, true));
      bpp = le16(28); compression = le32(30);
    } else invalid();
    if (!bpp || (!compression && pixels + Math.ceil(width * bpp / 32) * 4 * height > end)) invalid();
  } else if (kind === 'ICO' && n >= 22 && le16(0) === 0 && le16(2) === 1) {
    const count = le16(4), directoryEnd = 6 + 16 * count;
    if (!count || directoryEnd > n) invalid();
    let best = 0;
    for (let i = 6; i < directoryEnd; i += 16) {
      const w = bytes[i] || 256, h = bytes[i + 1] || 256, size = le32(i + 8), start = le32(i + 12);
      if (start < directoryEnd || !size || start + size > n) invalid();
      // Match the native ICO decoder's preference for color depth, then size.
      const score = le16(i + 6) * 65537 + w * h;
      if (score > best) { width = w; height = h; best = score; }
    }
  }
  if (!(width > 0 && height > 0)) invalid();
  if (width * height > 64_000_000 || Math.max(width, height) > 32768) throw new Error('Image dimensions are too large to preview');
  return { width, height, format: kind, size: n, extension: kind === 'JPEG' ? 'jpg' : extension(path) };
}