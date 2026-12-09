import { createHash } from 'crypto';
import { fileContent } from './document.js';
import { formatBytes, imagePaths, isImage, isRaster, isSvg, rasterMetadata, siblingNavigation } from './raster.js';
import { decodeSvg, svgPreviewAsset } from './svg-preview.js';
import { under } from './workspace.js';

export { formatBytes, imagePaths, isImage, isRaster, isSvg, siblingNavigation };

const MiB = 1024 ** 2;
const CACHE_COUNT = 64, CACHE_BYTES = 100 * MiB;
export const imageCacheDir = 'data/file-enhance-md/images';
const cacheName = /^(\d+)-(\d+)-([0-9a-f]{64})\.(png|jpg|webp|gif|bmp|ico|svg)$/;
/** @param {Uint8Array} bytes */
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

function equalBytes(a, b) {
  if (a?.length !== b.length) return false;
  for (let i = 0; i < b.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

async function readImageBytes(host, path, on, size, maxBytes = size, root) {
  if (size === 0) return new Uint8Array(0);
  // Scoped reads recheck filesystem containment on each chunk.
  if (!root && !on && size <= maxBytes) {
    const local = await host.image.readLocal(path).catch(() => null);
    if (local) return local;
  }
  // A 5 MiB remote transfer base64-encodes to <7 MiB. Local files outside
  // the fs sandbox can be 10 MiB, so split those below exec's 8 MiB cap.
  const step = (on ? 5 : 3) * MiB, count = Math.min(maxBytes, size);
  const bytes = new Uint8Array(count);
  for (let offset = 0; offset < count; offset += step) {
    const expected = Math.min(step, count - offset);
    const chunk = await host.image.readChunk(path, on, offset, Math.ceil(expected / MiB), root);
    if (chunk.length !== expected) throw new Error('Image changed while reading');
    bytes.set(chunk, offset);
  }
  return bytes;
}

const cloneEntry = entry => entry ? { ...entry, ...(entry.image ? { image: { ...entry.image } } : {}) } : null;

class InlineImageCollection {
  #visible = new Map();
  #pending = new Map();
  #paths = new Set();
  #document = null;
  #job = null;
  #assets;

  constructor(assets) {
    this.#assets = assets;
  }

  use(document) {
    if (this.#document === document) return;
    this.#document = document;
    this.#job = null;
    this.#paths = new Set((document?.blocks ?? []).filter(b => b.kind === 'image' && b.path).map(b => b.path));
    // Keep surviving assets, including updates waiting on the same selection.
    this.#visible = new Map([...this.#visible, ...this.#pending].filter(([path]) => this.#paths.has(path)));
    this.#pending.clear();
  }

  pause() { this.#job = null; }

  entry(path) { return cloneEntry(this.#visible.get(path)); }

  asset(path) {
    const image = this.#visible.get(path)?.image;
    return image ? { ...image } : null;
  }

  flush(host) {
    if (!this.#pending.size) return;
    for (const [path, result] of this.#pending) this.#visible.set(path, result);
    this.#pending.clear();
    host.changed();
  }

  refresh(host, location, valid, deferOrApply, force = false) {
    if (host.checking() || !this.#paths.size) return;
    if (this.#job) { this.#job.again ||= force; return; }
    const job = {}, paths = this.#paths;
    this.#job = job;
    host.spawn(async task => {
      const current = () => this.#job === job && valid(task);
      try {
        for (const path of paths) {
          if (!current()) return;
          const previous = this.#pending.get(path) ?? this.#visible.get(path);
          const next = await this.#assets.load(task, location, path, previous, { workspaceOnly: true });
          if (!next || !current()) return;
          if (next === previous || (!next.image && next.error === previous?.error)) continue;
          deferOrApply(() => {
            this.#visible.set(path, next);
            if (next.image?.path !== previous?.image?.path || next.error !== previous?.error) task.changed();
          }, () => this.#pending.set(path, next));
        }
      } finally {
        if (this.#job === job) {
          this.#job = null;
          if (job.again && valid(task)) this.refresh(task, location, valid, deferOrApply);
        }
      }
    });
  }
}

/** @typedef {{ task?: { is_done(): boolean }, done?: boolean, path?: string, error?: unknown }} CacheJob */

// Single external seam for all Image Asset validation, loading, SVG source
// prefix reads, and bounded content-addressed disk caching.
// The cache directory is its own index: names encode creation order and byte
// count, avoiding a metadata file that can go stale after a crash.
export class ImageAssets {
  #lease;

  /** @param {{ job: CacheJob | null }} [lease] */
  constructor(lease = { job: null }) {
    this.#lease = lease;
  }

  async #has(host, path) {
    if (!path?.startsWith(`${imageCacheDir}/`)) return false;
    const name = path.slice(imageCacheDir.length + 1);
    return cacheName.test(name) && await host.image.hasCache(name).catch(() => false);
  }

  async #publish(host, bytes, hash, ext) {
    if (host.checking()) return null;
    // Don't share pending filesystem promises between views: Herdr cancels the
    // owner on close. Another view may take over an abandoned job's lease.
    const lease = this.#lease;
    while (lease.job?.task && !lease.job.task.is_done()) await host.sleep(15);
    /** @type {CacheJob} */
    const job = {};
    const task = host.spawn(async task => {
      try { job.path = await this.#store(task, bytes, hash, ext); }
      catch (error) { job.error = error; }
      finally { if (lease.job === job) lease.job = null; job.done = true; }
    });
    // Publish the lease only once the owner task was successfully started.
    job.task = task;
    lease.job = job;
    while (!job.done && !task.is_done()) await host.sleep(15);
    if (!job.path) throw job.error ?? new Error('Image cache write did not finish');
    return job.path;
  }

  async #store(host, bytes, hash, ext) {
    const entries = (await host.image.listCache()).flatMap(name => {
      const m = cacheName.exec(name);
      return m ? [{ name, order: Number(m[1]), size: Number(m[2]), hash: m[3], ext: m[4] }] : [];
    }).sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
    const order = Math.max(host.now(), (entries.at(-1)?.order ?? 0) + 1);
    let hit = entries.find(x => x.hash === hash && x.ext === ext && x.size === bytes.length);
    if (hit) {
      // A previous process might have been stopped during a write. Only reuse
      // an exact copy, and give an incomplete copy a fresh path when replacing.
      if (!equalBytes(await host.image.readCache(hit.name).catch(() => null), bytes)) {
        await host.image.removeCache(hit.name);
        entries.splice(entries.indexOf(hit), 1);
        hit = null;
      }
    }
    let total = entries.reduce((n, e) => n + e.size, 0), count = entries.length;
    for (const old of entries) {
      if (count + Number(!hit) <= CACHE_COUNT && total + (hit ? 0 : bytes.length) <= CACHE_BYTES) break;
      await host.image.removeCache(old.name);
      total -= old.size;
      count--;
      if (old === hit) hit = null;
    }
    if (hit) return `${imageCacheDir}/${hit.name}`;
    const name = `${order}-${bytes.length}-${hash}.${ext}`;
    try { await host.image.writeCache(name, bytes); }
    catch (error) {
      await host.image.removeCache(name).catch(() => {});
      throw error;
    }
    return `${imageCacheDir}/${name}`;
  }

  async load(host, location, relativePath, previous, { workspaceOnly = false } = {}) {
    if (host.checking()) return null;
    const on = location.on ?? null, fullPath = under(location.cwd, relativePath);
    const root = workspaceOnly ? location.cwd : undefined;
    const limit = (on ? 5 : 10) * MiB;
    const oversized = size => ({ error: `Image is too large · ${formatBytes(size)} (limit ${formatBytes(limit)})` });
    let stat;
    try { stat = await host.image.stat(fullPath, on, root); }
    catch { return { error: 'Cannot read this image' }; }
    if (!stat) return { error: 'This image is missing or no longer available' };
    if (stat.error) return { error: stat.error, blocked: stat.blocked };
    const { size, stamp } = stat;
    if (size > limit) return oversized(size);
    const sameStamp = previous?.image?.size === size && previous.image.stamp === stamp;
    // Other previews share this bounded cache and can evict a still-referenced file.
    if (sameStamp && await this.#has(host, previous.image.path)) return previous;
    let bytes;
    try { bytes = await readImageBytes(host, fullPath, on, size, size, root); }
    catch { return { error: `Cannot read this image · ${formatBytes(size)}` }; }
    if (bytes.length > limit) return oversized(bytes.length);
    if (bytes.length !== size) return { error: `Image changed while reading · ${formatBytes(bytes.length)}` };
    let hash;
    try { hash = sha256(bytes); }
    catch { return { error: `Cannot prepare image preview · ${formatBytes(size)}` }; }
    if (!sameStamp && previous?.image?.hash === hash && await this.#has(host, previous.image.path)) {
      return { image: { ...previous.image, stamp } };
    }
    let prepared;
    try {
      prepared = isSvg(relativePath)
        ? svgPreviewAsset(bytes)
        : { metadata: rasterMetadata(bytes, fullPath), data: bytes };
    } catch (error) {
      return { error: `${error instanceof RangeError ? 'Corrupted or unsupported image' : error.message} · ${formatBytes(size)}` };
    }
    try {
      const { data, metadata } = prepared;
      // A normalized SVG can have different bytes (and size). Keep its cache
      // content-addressed but retain the original hash/stat for reload checks.
      const path = await this.#publish(host, data, data === bytes ? hash : sha256(data), metadata.extension);
      return { image: { ...metadata, size, hash, path, stamp } };
    } catch { return { error: `Image cache unavailable · ${formatBytes(size)}` }; }
  }

  async loadSvgSource(host, location, relativePath, previous) {
    if (host.checking()) return null;
    const on = location.on ?? null, fullPath = under(location.cwd, relativePath);
    try {
      const stat = await host.image.stat(fullPath, on);
      if (!stat) return { error: 'This file is no longer available', text: null };
      if (previous?.sourceStat?.size === stat.size && previous.sourceStat.stamp === stat.stamp) return previous;
      // A 1 MiB prefix still lets Source View inspect files too large for the
      // graphic preview. The usual 400,000-character editor cap also applies.
      const limit = MiB, bytes = await readImageBytes(host, fullPath, on, stat.size, limit);
      const content = fileContent(relativePath, decodeSvg(bytes.subarray(0, limit)));
      return { ...content, sourceStat: stat, prefix: stat.size > limit || bytes.length > limit };
    } catch { return { error: 'Cannot read SVG source', text: null }; }
  }

  inlineCollection() { return new InlineImageCollection(this); }
}
