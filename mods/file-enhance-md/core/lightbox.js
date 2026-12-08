import { DiagramAssets, diagramPalette, matchingPreview } from './diagrams.js';
import { changeZoom, fitZoom, LIGHTBOX_ZOOM } from './zoom.js';

function floatingSize(viewport, preferred) {
  const axis = (available, value, fallback, minimum) => {
    const max = Math.max(1, Math.floor(available * 0.92));
    return Math.min(max, Math.max(minimum, Number.isFinite(value) ? Math.round(value) : fallback));
  };
  return { width: axis(viewport.width, preferred?.width, 680, 340),
    height: axis(viewport.height, preferred?.height, 500, 240) };
}

export class LightboxSession {
  constructor(assets = new DiagramAssets()) {
    this.zoom = null; // Fit, recomputed whenever the viewport changes.
    this.fitFactor = 1;
    this.offset = { x: 0, y: 0 };
    this.windowSize = null;
    this.resize = null;
    this.drag = null;
    this.state = null;
    this.assets = assets;
    this.closed = false;
  }

  close() { this.closed = true; }

  sizeWindow(viewport, preferred = this.windowSize) {
    const next = floatingSize(viewport, preferred), current = this.windowSize;
    if (current?.width === next.width && current.height === next.height) return false;
    this.windowSize = next;
    return true;
  }

  startResize(edge, point) {
    this.resize = { edge, point, size: this.windowSize };
  }

  moveResize(point, viewport) {
    const active = this.resize;
    if (!active) return false;
    const { edge, point: start, size } = active;
    return this.sizeWindow(viewport, {
      width: size.width + (edge !== 'bottom' ? point.x - start.x : 0),
      height: size.height + (edge !== 'right' ? point.y - start.y : 0),
    });
  }

  finishResize() {
    const active = this.resize;
    this.resize = null;
    const size = this.windowSize;
    return active && (active.size.width !== size.width || active.size.height !== size.height) ? size : null;
  }

  percent(asset, viewport, padding = 12) {
    if (this.zoom !== null) return this.zoom;
    const fit = fitZoom(asset, viewport, padding);
    return fit < LIGHTBOX_ZOOM.min ? Math.min(fit * this.fitFactor, LIGHTBOX_ZOOM.min) : fit;
  }

  transform(asset, viewport) {
    const scale = this.percent(asset, viewport) / 100;
    const width = asset.width * scale, height = asset.height * scale;
    return { width, height, x: (viewport.width - width) / 2 + this.offset.x,
      y: (viewport.height - height) / 2 + this.offset.y };
  }

  setZoom(action, asset, viewport, amount, anchor) {
    if (action === 'fit' || action === 'reset') {
      this.offset = { x: 0, y: 0 };
      this.fitFactor = 1;
      this.endDrag();
      return this.zoom = action === 'fit' ? null : 100;
    }
    if (!asset?.width || !asset?.height) return this.zoom;
    const fit = fitZoom(asset, viewport), current = this.percent(asset, viewport);
    // For huge diagrams, step up from the fitted overview instead of jumping
    // straight to 25%. Below 25% this stays relative to Fit; once manual zoom
    // begins its normal floor still applies.
    let next;
    if (current < LIGHTBOX_ZOOM.min) {
      if (action === 'in') next = Math.min(LIGHTBOX_ZOOM.min, current * 1.25);
      else if (action === 'out') next = Math.max(fit, current / 1.25);
      else next = changeZoom(current, { ...LIGHTBOX_ZOOM, min: fit }, action, amount);
    } else next = changeZoom(current, LIGHTBOX_ZOOM, action, amount);
    if (next === current) return this.zoom;
    // Offsets are relative to the center of the viewport. Scale the distance
    // from the screen-space anchor to the diagram center, not from the origin.
    const ratio = next / current;
    const x = (anchor?.x ?? viewport.width / 2) - viewport.width / 2;
    const y = (anchor?.y ?? viewport.height / 2) - viewport.height / 2;
    this.offset = { x: x + (this.offset.x - x) * ratio,
      y: y + (this.offset.y - y) * ratio };
    this.fitFactor = next < LIGHTBOX_ZOOM.min ? next / fit : 1;
    return this.zoom = next < LIGHTBOX_ZOOM.min ? null : next;
  }

  startDrag(point) { this.drag = point; }

  moveDrag(point, pressed) {
    const previous = this.drag;
    if (!previous) return false;
    if (!pressed) return this.endDrag();
    this.drag = point;
    const dx = point.x - previous.x, dy = point.y - previous.y;
    if (!dx && !dy) return false;
    this.offset = { x: this.offset.x + dx, y: this.offset.y + dy };
    return true;
  }

  endDrag() {
    const wasDragging = Boolean(this.drag);
    this.drag = null;
    return wasDragging;
  }

  prepare(block, seed, host) {
    const palette = diagramPalette(host.theme(), host.dark()), key = JSON.stringify(palette);
    if (this.state?.palette === key) return this.state.asset;
    const preview = matchingPreview(seed, key) ? seed : null;
    const state = this.state = { palette: key, asset: preview, preview };
    if (host.checking()) return state.asset;
    host.spawn(async task => {
      if (preview) await task.sleep(60); // Let the already-rasterized inline asset paint first.
      if (this.closed || this.state !== state) return;
      const upgraded = await this.assets.get(block, palette, task, 2.5, preview);
      if (this.closed || this.state !== state || (state.asset && upgraded.status !== 'graphic') ||
          (state.asset && state.asset.path === upgraded.path)) return;
      state.asset = upgraded;
      task.changed();
    });
    return state.asset;
  }
}
