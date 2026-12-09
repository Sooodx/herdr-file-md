import { loadImagePreview } from './raster-cache.js';

export class InlineImages {
  constructor(cache) {
    this.cache = cache;
    this.visible = new Map();
    this.pending = new Map();
    this.paths = new Set();
  }

  use(document) {
    if (this.document === document) return;
    this.document = document;
    this.job = null;
    this.paths = new Set((document?.blocks ?? []).filter(b => b.kind === 'image' && b.path).map(b => b.path));
    // Keep surviving assets, including updates waiting on the same selection.
    this.visible = new Map([...this.visible, ...this.pending].filter(([path]) => this.paths.has(path)));
    this.pending.clear();
  }

  pause() { this.job = null; }

  flush(host) {
    if (!this.pending.size) return;
    for (const [path, result] of this.pending) this.visible.set(path, result);
    this.pending.clear();
    host.changed();
  }

  refresh(host, location, valid, held, force = false) {
    if (host.checking() || !this.paths.size) return;
    if (this.job) { this.job.again ||= force; return; }
    const job = this.job = {}, paths = this.paths;
    host.spawn(async task => {
      const current = () => this.job === job && valid(task);
      try {
        for (const path of paths) {
          if (!current()) return;
          const previous = this.pending.get(path) ?? this.visible.get(path);
          const next = await loadImagePreview(task, this.cache, location, path, previous, true);
          if (!next || !current()) return;
          if (next === previous || (!next.image && next.error === previous?.error)) continue;
          if (held()) this.pending.set(path, next);
          else {
            this.visible.set(path, next);
            if (next.image?.path !== previous?.image?.path || next.error !== previous?.error) task.changed();
          }
        }
      } finally {
        if (this.job === job) {
          this.job = null;
          if (job.again && valid(task)) this.refresh(task, location, valid, held);
        }
      }
    });
  }
}
