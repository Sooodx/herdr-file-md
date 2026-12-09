export const PREVIEW_ZOOM = { min: 75, max: 200, step: 15 };
export const LIGHTBOX_ZOOM = { min: 25, max: 500, step: 25 };
const clamp = (value, { min, max }) => Math.min(max, Math.max(min, value));

export function previewZoomValue(saved) {
  const value = Number(saved);
  return saved == null || saved === '' || !Number.isFinite(value) ? 100 : clamp(value, PREVIEW_ZOOM);
}

export function formatZoomPercent(value) {
  return value < 1 ? Number(value.toPrecision(2)) : Math.round(value);
}

export function changeZoom(current, limits, action, amount) {
  if (action === 'reset') return 100;
  if (action === 'in' || action === 'out') {
    const direction = action === 'in' ? 1 : -1;
    // Make +/- undo each other, including at clamped endpoints and after gestures.
    const steps = (current - 100) / limits.step;
    const next = direction > 0 ? Math.floor(steps + 1e-7) + 1 : Math.ceil(steps - 1e-7) - 1;
    return clamp(100 + next * limits.step, limits);
  }
  if (action === 'scale' && Number.isFinite(amount) && amount > 0) return clamp(current * amount, limits);
  return current;
}

export function fitZoom(asset, viewport, padding = 12) {
  if (!asset?.width || !asset?.height) return 100;
  const width = Math.max(1, viewport.width - 2 * padding), height = Math.max(1, viewport.height - 2 * padding);
  const percent = 100 * Math.min(width / asset.width, height / asset.height);
  // Fit must show the whole asset even if the manual 25% minimum would crop it.
  return Math.min(LIGHTBOX_ZOOM.max, percent >= 1 ? Math.floor(percent) : percent);
}

// Unified Fit-with-overview-easing, manual 25–500% zoom, and 2D pan state
// shared by standalone image Preview and Lightbox.
export class ViewportZoom {
  constructor({ capAtActual = false } = {}) {
    this.capAtActual = capAtActual;
    this.manual = null; // Fit, recomputed whenever the viewport changes.
    this.fitFactor = 1;
    this.offset = { x: 0, y: 0 };
    this.drag = null;
  }

  get isFit() { return this.manual === null && this.fitFactor === 1; }
  get dragging() { return Boolean(this.drag); }

  fit(asset, viewport, padding = 12) {
    const fit = fitZoom(asset, viewport, padding);
    return this.capAtActual ? Math.min(fit, 100) : fit;
  }

  percent(asset, viewport, padding = 12) {
    if (this.manual !== null) return this.manual;
    const fit = this.fit(asset, viewport, padding);
    return fit < LIGHTBOX_ZOOM.min ? Math.min(fit * this.fitFactor, LIGHTBOX_ZOOM.min) : fit;
  }

  percentLabel(asset, viewport, padding = 12) {
    return formatZoomPercent(this.percent(asset, viewport, padding));
  }

  transform(asset, viewport, padding = 12) {
    const scale = this.percent(asset, viewport, padding) / 100;
    const width = asset.width * scale, height = asset.height * scale;
    return {
      width,
      height,
      x: (viewport.width - width) / 2 + this.offset.x,
      y: (viewport.height - height) / 2 + this.offset.y,
    };
  }

  change(action, asset, viewport, amount, anchor) {
    if (action === 'fit' || action === 'reset') {
      const target = action === 'fit' ? null : 100;
      const changed = this.manual !== target || this.fitFactor !== 1 ||
        this.offset.x !== 0 || this.offset.y !== 0 || this.dragging;
      this.manual = target;
      this.fitFactor = 1;
      this.offset = { x: 0, y: 0 };
      this.drag = null;
      return changed;
    }
    if (!asset?.width || !asset?.height) return false;
    const fit = this.fit(asset, viewport), current = this.percent(asset, viewport);
    // For huge assets, step up from the fitted overview instead of jumping
    // straight to 25%. A resize can land at 25% without leaving the overview;
    // zoom-out must still be able to return toward Fit in that case.
    let next;
    if (this.manual === null && fit < LIGHTBOX_ZOOM.min) {
      if (action === 'in' && current < LIGHTBOX_ZOOM.min) next = Math.min(LIGHTBOX_ZOOM.min, current * 1.25);
      else if (action === 'out') next = Math.max(fit, current / 1.25);
      else next = changeZoom(current, { ...LIGHTBOX_ZOOM, min: fit }, action, amount);
    } else next = changeZoom(current, LIGHTBOX_ZOOM, action, amount);
    if (next === current) return false;
    // Offsets are relative to the center of the viewport. Scale the distance
    // from the screen-space anchor to the asset center, not from the origin.
    const ratio = next / current;
    const x = (anchor?.x ?? viewport.width / 2) - viewport.width / 2;
    const y = (anchor?.y ?? viewport.height / 2) - viewport.height / 2;
    this.offset = {
      x: x + (this.offset.x - x) * ratio,
      y: y + (this.offset.y - y) * ratio,
    };
    this.fitFactor = next < LIGHTBOX_ZOOM.min ? next / fit : 1;
    this.manual = next < LIGHTBOX_ZOOM.min ? null : next;
    return true;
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
}
