import { fileContent, fileType } from './document.js';
import { DiagramAssets, diagramPalette, previewAssetProps } from './diagrams.js';
import { fileReference, diagramReference, dispatchReference } from './reference.js';
import { changeZoom, PREVIEW_ZOOM, previewZoomValue, ViewportZoom } from './zoom.js';
import { imagePaths, imagePreview, isImage, isRaster, isSvg, siblingNavigation } from './raster.js';
import { loadImagePreview, loadSvgSource, RasterCache } from './raster-cache.js';
import { InlineImages } from './inline-assets.js';
import { inlineViewerProps } from './inline-images.js';
import { PER_FOLDER, TOTAL, POLL_MS, under, relativeFile, parentFolder, locationKey, listDirectory, folderEntries,
  searchIndex, matches, repoStatus, statusMarks, markAt } from './workspace.js';

// The single application seam for the Files panel: all operations accept a short-lived host scope.
// No host callback or GPUI context is retained by the session between operations.
export class FileSession {
  constructor(savedZoom, assets = new DiagramAssets(), rasterCache = new RasterCache()) {
    this.previewZoom = previewZoomValue(savedZoom);
    this.saved = new Map();
    this.context = null;
    this.file = null;
    this.assets = assets;
    this.rasterCache = rasterCache;
  }

  zoomPreview(action, amount) {
    return this.previewZoom = changeZoom(this.previewZoom, PREVIEW_ZOOM, action, amount);
  }

  syncLocation(host) {
    if (host.checking() || this.closed) return false;
    const location = host.location(), key = locationKey(location);
    if (this.context?.key === key) return false;
    this.visit(location, key, host);
    if (this.context?.cwd) {
      this.context.active = host.active();
      this.refreshTree(host, true);
    }
    return true;
  }

  deferFilterReset(readInput, defer, resetInput) {
    const context = this.context, previous = readInput();
    if (!previous) return;
    // visit() already cleared the query. The retained native field belongs to
    // a host callback, not this render. Ignore resets overtaken by typing or a
    // second space change.
    defer(task => {
      if (!this.closed && this.context === context && !context?.query && readInput() === previous) resetInput(task);
    });
  }

  poll(host, sourceRange) {
    if (host.checking() || this.closed) return;
    const c = this.context;
    if (!c?.cwd) return;
    if (sourceRange) this.selectSource(sourceRange, host);
    const active = host.active(), refocused = active && c.active === false;
    c.active = active;
    if (!active) return;
    const now = host.now();
    if (refocused) {
      c.catchUp = true;
      this.refreshFile(host, true);
    }
    if (c.catchUp || now >= c.pollAt || (c.dirty && now >= c.watchAt)) this.refreshTree(host, false);
    if (this.file && now >= this.file.pollAt) this.refreshFile(host);
  }

  tick(host, sourceRange) {
    const visiting = this.syncLocation(host);
    if (!visiting) this.poll(host, sourceRange);
    else if (sourceRange && this.context?.cwd) this.selectSource(sourceRange, host);
  }

  visit(location, key, host) {
    const old = this.context;
    if (old) {
      this.saved.set(old.key, { folders: [...old.folders], path: this.file?.path, mode: this.file?.mode });
      old.watching?.cancel();
    }
    const saved = this.saved.get(key);
    const c = this.context = { ...location, key, on: location.on ?? null, folders: new Set(saved?.folders),
      entries: new Map(), listing: new Map(), truncatedFolders: new Set(), pending: new Set(), marks: new Map(),
      query: '', pollAt: 0, watchAt: 0, dirty: 0 };
    this.back();
    if (!c.cwd) return;
    if (saved?.path) this.open(saved.path, host, saved.mode);
    if (host.watch && !c.on) host.spawn(async task => {
      try {
        while (this.current(c, task)) {
          c.watching = task.watch(c.cwd);
          if (!(await c.watching).length || !this.current(c, task)) return;
          c.dirty = task.now() + 1;
          if (task.active()) {
            this.refreshFile(task, true);
            this.refreshTreeIfDirty(task);
          }
        }
      } catch { /* Native watch unavailable: active-window polling still applies. */ }
      finally { c.watching = null; }
    });
  }

  close() {
    this.closed = true;
    this.context?.watching?.cancel();
  }

  current(c, host) { return !this.closed && this.context === c && locationKey(host.location()) === c.key; }

  refreshTreeIfDirty(host) {
    if (this.context.dirty && host.now() >= this.context.watchAt) this.refreshTree(host);
  }

  refreshTree(host, visiting = false) {
    const c = this.context;
    if (!c?.cwd || c.loading) return;
    const now = host.now(), dirty = c.dirty;
    const request = { after: visiting ? now + 1 : dirty || (c.lastStatus ?? -1) + 1, visiting, urgent: visiting || c.catchUp };
    c.catchUp = false;
    c.loading = true;
    c.pollAt = c.watchAt = now + POLL_MS;
    c.limited = false;
    if (c.query.trim()) this.loadIndex(host, true);
    else c.index = null;
    host.spawn(async task => {
      try {
        for (const path of new Set(['', ...c.folders, c.imageDirectory?.parent ?? ''])) {
          if (!this.current(c, task)) return;
          try { await this.loadFolder(c, path, task); }
          catch (error) { if (!path) throw error; }
        }
        const top = await task.exec('git', ['rev-parse', '--show-toplevel'], { cwd: c.cwd, on: c.on }).catch(() => null);
        if (!this.current(c, task)) return;
        let covered = dirty;
        if (top?.code === 0) {
          const root = top.stdout.replace(/\r?\n$/, '');
          const scan = await repoStatus(task, root, c.on, request, () => this.current(c, task));
          if (!this.current(c, task)) return;
          if (scan) {
            c.lastStatus = scan.started;
            c.pollAt = scan.pollAt;
            c.watchAt = scan.watchAt;
            c.marks = statusMarks(root, scan);
            covered = Math.min(dirty, scan.started);
          }
        } else {
          c.marks = new Map();
          c.watchAt = task.now();
        }
        if (c.dirty <= covered) c.dirty = 0;
        c.error = null;
      } catch (error) { if (this.current(c, task)) c.error = String(error.message ?? error); }
      finally {
        c.loading = false;
        if (this.current(c, task)) task.changed();
      }
    });
  }

  async loadFolder(c, path, host) {
    if (path && !c.folders.has(path) && c.imageDirectory?.parent !== path) return;
    if (c.listing.has(path)) return c.listing.get(path);
    const load = async () => {
      try {
        const all = c.imageDirectory?.parent === path;
        let entries = await listDirectory(host, c, path, all);
        if (!this.current(c, host)) return;
        // An image may have opened while the capped tree listing was in flight.
        if (!all && entries.length > PER_FOLDER && c.imageDirectory?.parent === path) {
          entries = await listDirectory(host, c, path, true);
          if (!this.current(c, host)) return;
        }
        if (c.imageDirectory?.parent === path) c.imageDirectory.paths = imagePaths(path, entries);
        // Loading a Filter hit's directory must not expand it or consume any
        // of the tree's entry budget. Only keep the active hidden sibling list.
        if (path && !c.folders.has(path)) return;
        let used = 0;
        for (const [folder, list] of c.entries) if (folder !== path) used += list.length;
        const visible = folderEntries(entries, TOTAL - used);
        c.entries.set(path, visible);
        if (visible.length < entries.length) {
          c.truncatedFolders.add(path);
          c.limited = true;
        } else c.truncatedFolders.delete(path);
      } catch (error) {
        if (!this.current(c, host)) return;
        if (c.imageDirectory?.parent === path) c.imageDirectory.paths = [];
        if (path) {
          c.entries.delete(path);
          c.truncatedFolders.delete(path);
        }
        throw error;
      } finally { c.listing.delete(path); }
    };
    const listing = load();
    c.listing.set(path, listing);
    return listing;
  }

  toggleFolder(path, host) {
    const c = this.context;
    if (!c || c.query.trim()) return;
    if (c.folders.has(path)) {
      for (const folder of c.folders) if (folder === path || folder.startsWith(path + '/')) {
        c.folders.delete(folder);
        c.entries.delete(folder);
        c.truncatedFolders.delete(folder);
      }
    } else {
      c.folders.add(path);
      if (!c.pending.has(path) && !c.entries.has(path)) {
        c.pending.add(path);
        host.spawn(async task => {
          try { await this.loadFolder(c, path, task); }
          catch (error) { if (this.current(c, task)) c.error = String(error.message ?? error); }
          finally { c.pending.delete(path); if (this.current(c, task)) task.changed(); }
        });
      }
    }
  }

  setFilter(query, host) {
    const c = this.context;
    if (!c?.cwd || query === c.query) return;
    c.query = query;
    if (query.trim() && !c.index) this.loadIndex(host);
  }

  loadIndex(host, refresh = false) {
    const c = this.context;
    if (c.indexLoading || (!refresh && c.index)) return;
    c.indexLoading = true;
    c.indexError = null;
    host.spawn(async task => {
      try {
        const index = await searchIndex(task, c);
        if (this.current(c, task)) c.index = index;
      } catch (error) { if (this.current(c, task)) c.indexError = String(error.message ?? error); }
      finally { c.indexLoading = false; if (this.current(c, task)) task.changed(); }
    });
  }

  browser() {
    const c = this.context, rows = [];
    if (!c) return { rows, message: 'No folder' };
    if (c.query.trim()) return { rows: matches(c.index ?? [], c.query).map(path => ({ path, name: path, mark: markAt(c, path) })),
      message: c.indexError || (c.indexLoading ? 'Searching workspace…' : 'No matching files') };
    function walk(prefix, depth) {
      if (depth > 40) return;
      for (const entry of c.entries.get(prefix) ?? []) {
        const path = prefix ? `${prefix}/${entry.name}` : entry.name, open = c.folders.has(path);
        rows.push({ ...entry, path, depth, open, mark: markAt(c, path) });
        if (entry.dir && open) walk(path, depth + 1);
      }
    }
    walk('', 0);
    return { rows, limited: c.limited, error: c.error, message: c.loading ? 'Loading files…' : c.cwd ? 'No files' : 'No folder' };
  }

  open(path, host, mode, content = null) {
    if (!this.context?.cwd || !relativeFile(path) || host.checking()) return;
    const { markdown } = fileType(path);
    const raster = isRaster(path), svg = isSvg(path);
    this.viewerLink = null;
    this.file = { path, markdown, svg, mode: raster ? 'raster' : mode ?? (svg ? 'image' : markdown ? 'preview' : 'source'), content,
      svgViews: svg ? new Map(content ? [['image', content]] : []) : null, viewEpoch: 0, rasterZoom: raster || svg ? new ViewportZoom({ capAtActual: true }) : null,
      selection: null, held: false, pollAt: content ? host.now() + POLL_MS : 0, diagramMode: new Set(), graphics: new Map(),
      inline: markdown ? new InlineImages(this.rasterCache) : null };
    this.ensureImageDirectory(host);
    if (!content) this.refreshFile(host);
  }

  back() {
    this.file = this.viewerLink = null;
    if (this.context) this.context.imageDirectory = null;
  }

  ensureImageDirectory(host) {
    const c = this.context, f = this.file;
    if (!imagePreview(f)) { c.imageDirectory = null; return; }
    const parent = parentFolder(f.path);
    if (c.imageDirectory?.parent === parent) return;
    const cached = c.entries.get(parent);
    const paths = cached ? imagePaths(parent, cached) : [];
    c.imageDirectory = { parent, paths };
    if (!paths.includes(f.path) || c.truncatedFolders.has(parent)) host.spawn(async task => {
      if (!this.current(c, task)) return;
      try { await this.loadFolder(c, parent, task); }
      catch { /* Directory removed or unreadable: keep Preview usable. */ }
      if (this.current(c, task)) task.changed();
    });
  }

  imageNavigation() {
    if (imagePreview(this.file)) return siblingNavigation(this.context.imageDirectory?.paths ?? [], this.file.path);
    return null;
  }

  stepImage(direction, host) {
    if (host.checking() || !this.context || !this.current(this.context, host)) return false;
    const nav = this.imageNavigation(), path = direction === -1 ? nav?.previous : direction === 1 ? nav?.next : null;
    if (!path) return false;
    this.open(path, host);
    return true;
  }

  linkImageViewer(token, file, host) {
    const c = this.context;
    if (!c || host.checking() || !this.current(c, host) || file !== this.file || !imagePreview(file) || !file.content?.image) return null;
    const link = { token, key: c.key, path: file.path, paths: c.imageDirectory?.paths ?? [] };
    this.viewerLink = { link, file };
    return link;
  }

  syncImageViewer(host) {
    const c = this.context, bound = this.viewerLink, f = this.file;
    if (host.checking() || !bound || f !== bound.file || !imagePreview(f) || !this.current(c, host)) return false;
    const update = host.viewerSelection();
    const { token, key, path } = bound.link;
    if (update?.token !== token || update.key !== key || key !== c.key || f.path === update.path ||
        !relativeFile(update.path) || !isImage(update.path) || parentFolder(update.path) !== parentFolder(path) || !update.content) return false;
    this.open(update.path, host, undefined, update.content);
    this.viewerLink = { link: bound.link, file: this.file };
    return true;
  }

  toggleView(host) {
    const f = this.file;
    if (!f?.markdown && !f?.svg) return;
    f.held = false;
    f.selection = null;
    this.flush(host);
    f.mode = f.mode === 'source' ? (f.svg ? 'image' : 'preview') : 'source';
    if (f.svg) {
      this.viewerLink = null;
      f.viewEpoch++;
      f.content = f.svgViews.get(f.mode) ?? null;
      this.ensureImageDirectory(host);
      this.refreshFile(host, true);
    } else if (f.mode === 'preview') this.refreshInlineImages(host);
    else f.inline?.pause();
  }

  refreshInlineImages(host, force = false) {
    const f = this.file, c = this.context;
    if (f?.mode !== 'preview' || !f.inline) return;
    f.inline.refresh(host, c, task => this.file === f && f.mode === 'preview' && this.current(c, task),
      () => f.held || f.selection, force);
  }

  refreshFile(host, force = false) {
    const f = this.file, c = this.context;
    if (!f) return;
    if (f.reading) { f.readAgain ||= force; return; }
    f.reading = true;
    f.pollAt = host.now() + POLL_MS;
    const mode = f.mode, epoch = f.viewEpoch, path = under(c.cwd, f.path);
    const previous = f.pending ?? f.content;
    host.spawn(async task => {
      const valid = () => this.file === f && f.viewEpoch === epoch && this.current(c, task);
      try {
        if (mode === 'raster' || mode === 'image') {
          const next = await loadImagePreview(task, this.rasterCache, c, f.path, previous);
          if (next && valid() && next !== f.content && (next.image || next.error !== f.content?.error)) this.applyContent(f, next, task);
          return;
        }
        if (f.svg) {
          const next = await loadSvgSource(task, path, c.on, previous);
          if (!next || !valid()) return;
          this.sampleSourceSelection(f, task);
          if (next === f.content || (f.content && next.text === f.content.text && next.error === f.content.error &&
              next.truncated === f.content.truncated && next.prefix === f.content.prefix)) {
            f.content.sourceStat = next.sourceStat;
            f.pending = null;
          } else if (f.held || f.selection) f.pending = next;
          else this.applyContent(f, next, task);
          return;
        }
        let text = null, error = null;
        try { text = await task.read(path, { on: c.on }); }
        catch { error = 'Cannot preview this file (binary, too large, or unreadable)'; }
        if (!valid()) return;
        this.sampleSourceSelection(f, task);
        if (f.content && f.diskText === text && f.diskError === error) {
          const content = f.content;
          this.flush(task);
          if (f.content === content) this.refreshInlineImages(task, force);
          return;
        }
        f.diskText = text;
        f.diskError = error;
        const next = fileContent(f.path, text, error);
        if (f.content && f.content.text === next.text && f.content.error === next.error && f.content.truncated === next.truncated) {
          f.pending = null; // Disk may have reverted to the currently displayed text.
          this.refreshInlineImages(task, force);
        } else if (f.held || f.selection) {
          f.pending = next;
          this.refreshInlineImages(task, force);
        } else this.applyContent(f, next, task);
      } finally {
        f.reading = false;
        if (f.readAgain && this.file === f && this.current(c, task)) {
          f.readAgain = false;
          this.refreshFile(task);
        }
      }
    });
  }

  sampleSourceSelection(f, host) {
    // Editor has no selection-change callback. Sample again at publication to
    // catch selections made after the last pointer callback or poll.
    if (f.mode !== 'source' || !host.sourceSelection) return;
    const range = host.sourceSelection();
    f.selection = range && range.start !== range.end ? { kind: 'source', range } : null;
  }

  applyContent(f, next, host) {
    const old = f.content?.document?.blocks ?? [];
    const kept = new Set(old.filter(b => f.diagramMode.has(b.id)).map(b => JSON.stringify([b.id, b.source])));
    f.content = next;
    f.svgViews?.set(f.mode, next);
    f.diagramMode = new Set((next.document?.blocks ?? []).filter(b => kept.has(JSON.stringify([b.id, b.source]))).map(b => b.id));
    f.pending = null;
    f.inline?.use(next.document);
    this.refreshInlineImages(host);
    host.changed();
  }

  holdSelection(held, host) {
    if (!this.file) return;
    this.file.held = held;
    this.flush(host);
  }

  selectPreview(file, block, s, host) {
    const f = this.file;
    if (f !== file || f?.mode !== 'preview' || !f.content?.document?.blocks.includes(block)) return null;
    if (s?.text?.trim()) f.selection = { kind: 'preview', block, text: s.text, range: s.range };
    else if (f.selection?.block === block) f.selection = null;
    this.flush(host);
    return s?.position && s.text?.trim() ? { reference: fileReference(f, f.selection), position: s.position } : null;
  }

  selectSource(range, host) {
    const f = this.file;
    if (f?.mode !== 'source') return;
    f.selection = range && range.start !== range.end ? { kind: 'source', range } : null;
    this.flush(host);
  }

  flush(host) {
    const f = this.file;
    if (!f || f.selection || f.held) return;
    if (f.pending) this.applyContent(f, f.pending, host);
    f.inline?.flush(host);
  }

  reference(block) {
    const f = this.file;
    if (!f) return null;
    if (block?.kind === 'image') {
      const result = this.inlineBlock(f, block) && f.inline.visible.get(block.path);
      return result && !result.blocked ? { text: `@${block.path}`, lines: 0 } : null;
    }
    return block ? diagramReference(f.path, block) : fileReference(f, f.selection);
  }

  dispatch(host, action, reference = this.reference()) { dispatchReference(host, reference, action); }

  toggleDiagram(id) {
    const set = this.file.diagramMode;
    if (set.has(id)) set.delete(id);
    else set.add(id);
  }

  graphic(block, host, density) { return this.assets.get(block, diagramPalette(host.theme(), host.dark()), host, density); }

  inlineBlock(file, block) {
    return file === this.file && file?.mode === 'preview' && block?.kind === 'image' && file.content?.document?.blocks.includes(block);
  }

  inlineViewer(file, block, host) {
    if (host.checking() || !this.inlineBlock(file, block) || !this.current(this.context, host)) return null;
    const asset = file.inline.visible.get(block.path)?.image;
    return asset ? inlineViewerProps(block, asset) : null;
  }

  lightboxSeed(block) {
    const asset = this.file?.graphics.get(block.id);
    return asset?.source === block.source ? previewAssetProps(asset) : null;
  }

  prepareGraphics(host) {
    const f = this.file;
    if (host.checking() || f?.mode !== 'preview' || !f.content?.document) return;
    const palette = diagramPalette(host.theme(), host.dark()), key = JSON.stringify(palette);
    if (f.graphicsKey === key && f.graphicsDocument === f.content.document) return;
    const document = f.graphicsDocument = f.content.document;
    f.graphicsKey = key;
    // Unchanged diagrams stay mounted on a file reload. Do not display an SVG
    // from another palette, even while the new one is being published.
    const graphics = new Map();
    if (f.graphicsPalette === key) for (const b of document.blocks) {
      const previous = f.graphics.get(b.id);
      if (previous?.source === b.source && previous?.incomplete === b.incomplete) graphics.set(b.id, previous);
    }
    f.graphics = graphics;
    f.graphicsPalette = key;
    const missing = document.blocks.filter(b => b.kind === 'diagram' && !graphics.has(b.id));
    if (!missing.length) return;
    host.spawn(async task => {
      for (const block of missing) {
        await task.sleep(1); // Let GPUI paint between synchronous layouts.
        if (this.file !== f || f.graphics !== graphics) return;
        const asset = await this.assets.get(block, palette, task);
        if (this.file !== f || f.graphics !== graphics) return;
        graphics.set(block.id, { ...asset, source: block.source, incomplete: block.incomplete });
        task.changed();
      }
    });
  }
}
