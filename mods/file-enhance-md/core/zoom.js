export const PREVIEW_ZOOM = { min: 75, max: 200, step: 15 };
export const LIGHTBOX_ZOOM = { min: 25, max: 500, step: 25 };
const clamp = (value, { min, max }) => Math.min(max, Math.max(min, value));

export function previewZoomValue(saved) {
  const value = Number(saved);
  return saved == null || saved === '' || !Number.isFinite(value) ? 100 : clamp(value, PREVIEW_ZOOM);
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
