import { fileContent } from './document.js';
import { formatBytes, isSvg, rasterMetadata } from './raster.js';
import { decodeSvg, svgPreviewAsset } from './svg-preview.js';
import { under } from './workspace.js';

const MiB = 1024 ** 2;
const CACHE_COUNT = 64, CACHE_BYTES = 100 * MiB;
export const rasterCacheDir = 'data/file-enhance-md/images';
const cacheName = /^(\d+)-(\d+)-([0-9a-f]{64})\.(png|jpg|webp|gif|bmp|ico|svg)$/;

function equalBytes(a, b) {
  if (a?.length !== b.length) return false;
  for (let i = 0; i < b.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

// The dedicated directory is its own index: names encode creation order and
// byte count. This avoids a metadata file that can become stale after a crash.
export class RasterCache {
  async has(host, path) {
    if (!path?.startsWith(`${rasterCacheDir}/`)) return false;
    const name = path.slice(rasterCacheDir.length + 1);
    return cacheName.test(name) && await host.hasRasterCache(name).catch(() => false);
  }

  async publish(host, bytes, hash, ext) {
    if (host.checking()) return null;
    // Don't share pending filesystem promises between views: Herdr cancels the
    // owner on close. Another view may take over an abandoned job's lease.
    while (this.job && !this.job.task.is_done()) await host.sleep(15);
    const job = {};
    this.job = job;
    job.task = host.spawn(async task => {
      try { job.path = await this.store(task, bytes, hash, ext); }
      catch (error) { job.error = error; }
      finally { if (this.job === job) this.job = null; job.done = true; }
    });
    while (!job.done && !job.task.is_done()) await host.sleep(15);
    if (!job.path) throw job.error ?? new Error('Image cache write did not finish');
    return job.path;
  }

  async store(host, bytes, hash, ext) {
    const entries = (await host.listRasterCache()).flatMap(name => {
      const m = cacheName.exec(name);
      return m ? [{ name, order: Number(m[1]), size: Number(m[2]), hash: m[3], ext: m[4] }] : [];
    }).sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
    const order = Math.max(host.now(), (entries.at(-1)?.order ?? 0) + 1);
    let hit = entries.find(x => x.hash === hash && x.ext === ext && x.size === bytes.length);
    if (hit) {
      // A previous process might have been stopped during a write. Only reuse
      // an exact copy, and give an incomplete copy a fresh path when replacing.
      if (!equalBytes(await host.readRasterCache(hit.name).catch(() => null), bytes)) {
        await host.removeRasterCache(hit.name);
        entries.splice(entries.indexOf(hit), 1);
        hit = null;
      }
    }
    let total = entries.reduce((n, e) => n + e.size, 0), count = entries.length;
    for (const old of entries) {
      if (count + Number(!hit) <= CACHE_COUNT && total + (hit ? 0 : bytes.length) <= CACHE_BYTES) break;
      await host.removeRasterCache(old.name);
      total -= old.size;
      count--;
      if (old === hit) hit = null;
    }
    if (hit) return `${rasterCacheDir}/${hit.name}`;
    const name = `${order}-${bytes.length}-${hash}.${ext}`;
    try { await host.writeRasterCache(name, bytes); }
    catch (error) {
      await host.removeRasterCache(name).catch(() => {});
      throw error;
    }
    return `${rasterCacheDir}/${name}`;
  }
}

export async function readImageBytes(host, path, on, size, maxBytes = size, root) {
  if (size === 0) return new Uint8Array(0);
  // Scoped reads recheck filesystem containment on each chunk.
  if (!root && !on && size <= maxBytes) {
    const local = await host.readLocalRaster(path).catch(() => null);
    if (local) return local;
  }
  // A 5 MiB remote transfer base64-encodes to <7 MiB. Local files outside
  // the fs sandbox can be 10 MiB, so split those below exec's 8 MiB cap.
  const step = (on ? 5 : 3) * MiB, count = Math.min(maxBytes, size);
  const bytes = new Uint8Array(count);
  for (let offset = 0; offset < count; offset += step) {
    const expected = Math.min(step, count - offset);
    const chunk = await host.readRasterChunk(path, on, offset, Math.ceil(expected / MiB), root);
    if (chunk.length !== expected) throw new Error('Image changed while reading');
    bytes.set(chunk, offset);
  }
  return bytes;
}

const prepareRaster = (bytes, path) => ({ metadata: rasterMetadata(bytes, path), data: bytes });

export async function loadRaster(host, cache, path, on, previous, prepare = prepareRaster, root) {
  if (host.checking()) return null;
  const limit = (on ? 5 : 10) * MiB;
  const oversized = size => ({ error: `Image is too large · ${formatBytes(size)} (limit ${formatBytes(limit)})` });
  let stat;
  try { stat = await host.rasterStat(path, on, root); }
  catch { return { error: 'Cannot read this image' }; }
  if (!stat) return { error: 'This image is missing or no longer available' };
  if (stat.error) return { error: stat.error, blocked: stat.blocked };
  const { size, stamp } = stat;
  if (size > limit) return oversized(size);
  const sameStamp = previous?.image?.size === size && previous.image.stamp === stamp;
  // Other previews share this bounded cache and can evict a still-referenced file.
  if (sameStamp && await cache.has(host, previous.image.path)) return previous;
  let bytes;
  try { bytes = await readImageBytes(host, path, on, size, size, root); }
  catch { return { error: `Cannot read this image · ${formatBytes(size)}` }; }
  if (bytes.length > limit) return oversized(bytes.length);
  if (bytes.length !== size) return { error: `Image changed while reading · ${formatBytes(bytes.length)}` };
  let hash;
  try { hash = host.hashRaster(bytes); }
  catch { return { error: `Cannot prepare image preview · ${formatBytes(size)}` }; }
  if (!sameStamp && previous?.image?.hash === hash && await cache.has(host, previous.image.path)) {
    return { image: { ...previous.image, stamp } };
  }
  let prepared;
  try { prepared = prepare(bytes, path, host); }
  catch (error) { return { error: `${error instanceof RangeError ? 'Corrupted or unsupported image' : error.message} · ${formatBytes(size)}` }; }
  try {
    const { data, metadata } = prepared;
    // A normalized SVG can have different bytes (and size). Keep its cache
    // content-addressed but retain the original hash/stat for reload checks.
    const path = await cache.publish(host, data, data === bytes ? hash : host.hashRaster(data), metadata.extension);
    return { image: { ...metadata, size, hash, path, stamp } };
  } catch { return { error: `Image cache unavailable · ${formatBytes(size)}` }; }
}

export function loadImagePreview(host, cache, location, path, previous, workspaceOnly = false) {
  return loadRaster(host, cache, under(location.cwd, path), location.on, previous,
    isSvg(path) ? svgPreviewAsset : undefined, workspaceOnly ? location.cwd : undefined);
}

export async function loadSvgSource(host, path, on, previous) {
  if (host.checking()) return null;
  try {
    const stat = await host.rasterStat(path, on);
    if (!stat) return { error: 'This file is no longer available', text: null };
    if (previous?.sourceStat?.size === stat.size && previous.sourceStat.stamp === stat.stamp) return previous;
    // A 1 MiB prefix still lets Source View inspect files too large for the
    // graphic preview. The usual 400,000-character editor cap also applies.
    const limit = 1024 ** 2, bytes = await readImageBytes(host, path, on, stat.size, limit);
    const content = fileContent(path, decodeSvg(bytes.subarray(0, limit), host.decodeUtf8));
    return { ...content, sourceStat: stat, prefix: stat.size > limit || bytes.length > limit };
  } catch { return { error: 'Cannot read SVG source', text: null }; }
}