import { DiagramAssets, diagramPalette, matchingPreview } from './diagrams.js';
import { ImageAssets, imagePaths, siblingNavigation } from './image-assets.js';
import { listDirectory, locationKey, parentFolder, POLL_MS, under } from './workspace.js';
import { ViewportZoom } from './zoom.js';

export const LIGHTBOX_HEADER = 43;
export const arrowDirection = key => key === 'left' ? -1 : key === 'right' ? 1 : 0;

function floatingSize(viewport, preferred) {
  const axis = (available, value, fallback, minimum) => {
    const max = Math.max(1, Math.floor(available * 0.92));
    return Math.min(max, Math.max(minimum, Number.isFinite(value) ? Math.round(value) : fallback));
  };
  return {
    width: axis(viewport.width, preferred?.width, 680, 340),
    height: axis(viewport.height, preferred?.height, 500, 240),
  };
}

// Unified Lightbox module for all three floating modes:
// - 'diagram': Mermaid Diagram with instant preview reuse + hi-res upgrade
// - 'inline-image': Isolated Markdown inline image (no sibling navigation)
// - 'standalone-image': Panel-linked image with sibling watch, poll, and stepping
export class LightboxSession {
  constructor(options = {}, { assets = new DiagramAssets(), images = new ImageAssets(), savedSize = null,
      viewport = { width: 1000, height: 760 } } = {}) {
    this.options = options ?? {};
    this.assets = assets;
    this.images = images;
    this.mode = this.options.imageAsset
      ? (this.options.imageNavigation ? 'standalone-image' : 'inline-image')
      : 'diagram';
    this.isImage = this.mode !== 'diagram';
    this.content = this.isImage ? { image: this.options.imageAsset } : null;
    this.viewport = new ViewportZoom({ capAtActual: this.isImage });
    this.windowSize = null;
    this.canvasViewport = { width: 680, height: 500 - LIGHTBOX_HEADER };
    this.resize = null;
    this.closed = false;

    // Diagram state
    this.diagramState = null;

    // Standalone image navigation & reload state
    if (this.mode === 'standalone-image') {
      const link = this.options.imageNavigation;
      this.link = link;
      this.parent = parentFolder(link.path);
      this.path = link.path;
      this.paths = [...(link.paths ?? [])];
      this.target = null;
      this.pollAt = 0;
      this.refreshing = false;
      this.refreshAgain = false;
      this.watching = null;
    }

    this.sizeWindow(viewport, savedSize);
  }

  get hasPolling() { return this.mode === 'standalone-image'; }

  validLocation(host) {
    return this.mode === 'standalone-image' && !this.closed && !host.checking() &&
      locationKey(host.location()) === this.link.key;
  }

  start(host) {
    if (this.mode === 'inline-image') {
      this.#startInlineImage(host);
      return;
    }
    if (!this.validLocation(host)) return;
    this.refresh(host);
    const location = host.location();
    if (!host.watch || location.on) return;
    host.spawn(async task => {
      try {
        while (this.validLocation(task)) {
          this.watching = task.watch(this.parent ? under(location.cwd, this.parent) : location.cwd);
          if (!(await this.watching).length || !this.validLocation(task)) return;
          if (task.active()) this.refresh(task);
          else this.pollAt = 0;
        }
      } catch { /* Polling also covers unsupported or ignored watches. */ }
      finally { this.watching = null; }
    });
  }

  #startInlineImage(host) {
    const { imageLocation: location, path } = this.options;
    if (!location?.cwd) return;
    const key = locationKey(location), previous = this.content;
    const current = task => !this.closed && !task.checking() && locationKey(task.location()) === key;
    if (!current(host)) return;
    // Paint the Preview seed immediately, then check whether its cache file still exists.
    host.spawn(async task => {
      if (!current(task)) return;
      const next = await this.images.load(task, location, path, previous, { workspaceOnly: true });
      if (!current(task) || !next || next === previous) return;
      this.content = next;
      task.changed();
    });
  }

  poll(host) {
    if (this.mode === 'standalone-image' && host.active() && host.now() >= this.pollAt) this.refresh(host);
  }

  close() {
    this.closed = true;
    this.watching?.cancel();
  }

  measureCanvasFromWindow() {
    const { width, height } = this.windowSize;
    // Fit updates in the same frame as a drag, before the canvas reports its layout.
    this.canvasViewport = { width, height: Math.max(1, height - LIGHTBOX_HEADER) };
  }

  sizeWindow(appViewport, preferred = this.windowSize) {
    const next = floatingSize(appViewport, preferred), current = this.windowSize;
    if (current?.width === next.width && current.height === next.height) return false;
    this.windowSize = next;
    this.measureCanvasFromWindow();
    return true;
  }

  setCanvasSize({ width, height }) {
    width = Math.max(1, Math.floor(width));
    height = Math.max(1, Math.floor(height));
    if (width === this.canvasViewport.width && height === this.canvasViewport.height) return false;
    this.canvasViewport = { width, height };
    return true;
  }

  startResize(edge, point) {
    this.resize = { edge, point, size: this.windowSize };
  }

  moveResize(point, pressed, appViewport) {
    const active = this.resize;
    if (!active) return { changed: false, finished: null };
    if (!pressed) return { changed: false, finished: this.finishResize() };
    const { edge, point: start, size } = active;
    const changed = this.sizeWindow(appViewport, {
      width: size.width + (edge !== 'bottom' ? point.x - start.x : 0),
      height: size.height + (edge !== 'right' ? point.y - start.y : 0),
    });
    return { changed, finished: null };
  }

  finishResize() {
    const active = this.resize;
    this.resize = null;
    const size = this.windowSize;
    return active && (active.size.width !== size.width || active.size.height !== size.height) ? size : null;
  }

  activeAsset(target = this.target) {
    if (this.isImage) return target ? null : this.content.image;
    return this.diagramState?.asset ?? null;
  }

  zoom(action, amount, anchor) {
    return this.viewport.change(action, this.activeAsset(), this.canvasViewport, amount, anchor);
  }

  startPan(point) {
    if (!this.isReady(this.activeAsset())) return false;
    this.viewport.startDrag(point);
    return true;
  }

  movePan(point, pressed) {
    return this.viewport.moveDrag(point, pressed);
  }

  endPan() {
    return this.viewport.endDrag();
  }

  isReady(asset) {
    return this.isImage ? Boolean(asset) : asset?.status === 'graphic';
  }

  navigation(host) {
    return this.validLocation(host) ? siblingNavigation(this.paths, this.target?.path ?? this.path) : null;
  }

  refresh(host) {
    if (!this.validLocation(host)) return;
    if (this.refreshing) { this.refreshAgain = true; return; }
    this.refreshing = true;
    this.pollAt = host.now() + POLL_MS;
    const location = host.location(), path = this.path, content = this.content;
    host.spawn(async task => {
      try {
        let entries;
        try { entries = await listDirectory(task, location, this.parent, true); }
        catch { entries = []; }
        if (!this.validLocation(task)) return;
        const paths = imagePaths(this.parent, entries);
        if (paths.length !== this.paths.length || paths.some((p, i) => p !== this.paths[i])) {
          this.paths = paths;
          task.changed();
        }
        if (this.target || this.path !== path || this.content !== content) return;
        const next = await this.images.load(task, location, path, content);
        if (this.validLocation(task) && !this.target && this.path === path && this.content === content && next &&
            next !== content && (next.image || next.error !== content.error)) {
          this.content = next;
          task.changed();
        }
      } finally {
        this.refreshing = false;
        if (this.refreshAgain) {
          this.refreshAgain = false;
          if (task.active()) this.refresh(task);
          else this.pollAt = 0;
        }
      }
    });
  }

  step(direction, host) {
    const nav = this.navigation(host);
    if (!nav || (direction !== -1 && direction !== 1)) return false;
    const path = direction === -1 ? nav.previous : nav.next;
    if (!path) return false;
    const target = { path }, location = host.location();
    this.target = target;
    host.spawn(async task => {
      if (this.target !== target) return;
      const previous = this.path === path ? this.content : null;
      const content = this.validLocation(task) ? await this.images.load(task, location, path, previous) : null;
      if (this.target !== target) return;
      this.target = null;
      if (!content || !this.validLocation(task)) {
        if (!this.closed) task.changed();
        return;
      }
      this.path = path;
      this.content = content;
      this.viewport.change('fit');
      task.setViewerSelection({ token: this.link.token, key: this.link.key, path, content });
      task.changed();
    });
    return true;
  }

  handleKey(event, host) {
    if (event.key === 'escape') return 'close';
    const direction = arrowDirection(event.key), m = event.modifiers ?? {};
    if (!direction || m.control || m.alt || m.shift || m.platform) return null;
    return this.step(direction, host) ? 'stepped' : null;
  }

  prepare(host) {
    if (this.mode !== 'diagram' || this.closed || host.checking()) return;
    const palette = diagramPalette(host.theme(), host.dark()), key = JSON.stringify(palette);
    if (this.diagramState?.palette === key) return;
    const preview = matchingPreview(this.options.previewAsset, key) ? this.options.previewAsset : null;
    const state = { palette: key, asset: preview, preview };
    this.diagramState = state;
    const block = { source: this.options.source };
    host.spawn(async task => {
      if (preview) await task.sleep(60); // Let the already-rasterized inline asset paint first.
      if (this.closed || this.diagramState !== state) return;
      const upgraded = await this.assets.get(block, palette, task, 2.5, preview);
      if (this.closed || this.diagramState !== state || (state.asset && upgraded.status !== 'graphic') ||
          (state.asset && state.asset.path === upgraded.path)) return;
      state.asset = upgraded;
      task.changed();
    });
  }

  view(host) {
    const navigation = this.navigation(host);
    // Only a navigable viewer can show a pending step; otherwise keep the last settled image.
    const target = navigation ? this.target : null;
    const asset = this.activeAsset(target);
    const ready = this.isReady(asset);
    const compact = Boolean(navigation && this.windowSize.width < 460);
    const path = this.mode === 'standalone-image' ? (target?.path ?? this.path) : this.options.path;
    const subtitle = this.isImage ? path : `${path}:${this.options.startLine}–${this.options.endLine}`;
    let notice = null;
    if (target) notice = 'Loading image…';
    else if (!ready) notice = this.isImage ? this.content.error ?? 'Loading image…' : asset?.notice ?? 'Rendering Mermaid…';
    return {
      mode: this.mode,
      windowSize: { ...this.windowSize },
      canvasViewport: { ...this.canvasViewport },
      title: this.isImage ? null : (asset?.title ?? 'Diagram'),
      subtitle,
      compact,
      percent: this.viewport.percentLabel(asset, this.canvasViewport),
      isFit: this.viewport.isFit,
      showBackdrop: this.isImage,
      navigation,
      ready,
      dragging: this.viewport.dragging,
      notice,
      asset: asset ? { ...asset } : asset,
      previewAsset: this.diagramState?.preview ? { ...this.diagramState.preview } : null,
      frame: ready ? this.viewport.transform(asset, this.canvasViewport) : null,
    };
  }
}
