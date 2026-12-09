import { appHome, checking, closeOverlay, exec, focused, notify, openOverlay, panes, props, readTextFile,
  run, settings, setShared, shared, spaces, terminals, theme, watchFolder, window, writeTextFile } from 'herdr';
import { DiagramAssets } from './core/diagrams.js';
import { RasterCache } from './core/raster-cache.js';
import { imageBackdropPreference } from './core/image-backdrop.js';
import { locationKey } from './core/workspace.js';
import { rasterHost } from './raster-host.js';

const MOD = 'file-enhance-md';
const PREVIEW_ZOOM_KEY = 'preview.zoom.percent';
const WINDOW_SIZE_KEY = 'file-enhance-md.diagram-window.size';
const VIEWER_SELECTION_KEY = 'file-enhance-md.image.viewer-selection';
const assetsKey = Symbol.for('file-enhance-md.diagramAssets.v2');

export const imageBackdrop = imageBackdropPreference({ checking, shared, setShared,
  readLocal: key => localStorage.getItem(key), writeLocal: (key, value) => localStorage.setItem(key, value) });

export function sharedDiagramAssets() {
  return checking() ? undefined : (globalThis[assetsKey] ??= new DiagramAssets());
}

export function sharedRasterCache() {
  const key = Symbol.for('file-enhance-md.rasterCache.v1');
  return checking() ? undefined : (globalThis[key] ??= new RasterCache());
}

export function appViewport(zoom) {
  const viewport = globalThis.window?.viewport_size?.();
  return viewport?.width && viewport.height ? { width: viewport.width / zoom, height: viewport.height / zoom }
    : { width: 1000, height: 760 };
}

export function loadLightboxWindowSize() {
  if (checking()) return null;
  // localStorage is scoped by props. The shared copy lets the next diagram
  // inherit the window dimensions even though its source props are different.
  const size = shared(WINDOW_SIZE_KEY);
  if (size) return size;
  try { return JSON.parse(localStorage.getItem(WINDOW_SIZE_KEY)); } catch { return null; }
}

export function saveLightboxWindowSize(size) {
  if (checking()) return;
  try { localStorage.setItem(WINDOW_SIZE_KEY, JSON.stringify(size)); } catch { /* The shared copy is independent. */ }
  setShared(WINDOW_SIZE_KEY, size);
}

export function loadPreviewZoom() {
  if (!checking()) try { return localStorage.getItem(PREVIEW_ZOOM_KEY); } catch { /* Use default. */ }
  return null;
}

export function savePreviewZoom(percent) {
  if (!checking()) try { localStorage.setItem(PREVIEW_ZOOM_KEY, String(percent)); } catch { /* Zoom still works in memory. */ }
}

function location() {
  const space = spaces().find(s => s.active), f = focused();
  const pane = f?.pane ? panes().find(p => p.pane === f.pane) : null;
  const address = f?.shown || f?.terminal;
  const on = f?.pane === null && address ? (address.includes('/') ? address.split('/')[0] : null) : space?.machine ?? null;
  return { cwd: pane?.cwd || f?.cwd || space?.folder, on, space: space?.id };
}

export function hostScope(cx, sourceSelection) {
  const scans = checking() ? new Map() : (globalThis[Symbol.for('herdr.repoStatus.v2')] ??= new Map());
  const nativeWindows = () => window()?.platform === 'windows' && !settings().wsl;
  return {
    ...rasterHost({ appHome, checking, exec, nativeWindows }),
    scans, checking, location, theme, dark: () => settings().dark !== false, now: Date.now,
    nativeWindows,
    viewerSelection: () => checking() ? null : shared(VIEWER_SELECTION_KEY),
    setViewerSelection: selection => {
      if (!checking() && selection.key === locationKey(location())) setShared(VIEWER_SELECTION_KEY, selection);
    },
    active: () => window()?.active !== false && window()?.visible !== false,
    sourceSelection,
    changed: () => cx.notify(),
    spawn: fn => cx.spawn(task => fn(hostScope(task, sourceSelection))),
    sleep: ms => cx.sleep(ms),
    exec: (...args) => checking() ? Promise.reject(new Error('Unavailable during check')) : exec(...args),
    watch: path => watchFolder(path),
    read: (path, options) => checking() ? Promise.resolve(null) : readTextFile(path, options),
    readCache: path => checking() ? Promise.resolve(null) : readTextFile(`${appHome()}/${path}`),
    writeCache: (path, text, old) => checking() ? Promise.resolve(null) : writeTextFile(`${appHome()}/${path}`, text, old),
    activeTerminal: () => {
      const f = focused(), address = f?.shown || f?.terminal;
      return address && terminals().some(t => t.address === address && t.state === 'live') ? address : null;
    },
    clipboard: text => { if (!checking()) cx.write_to_clipboard(text); },
    paste: () => { if (!checking()) run('terminal.paste'); },
    notify: message => { if (!checking()) notify(message); },
  };
}

export function showOverlay(kind, overlayProps, at) {
  if (checking()) return null;
  return kind === 'window'
    ? openOverlay({ mod: MOD, kind: 'window', key: 'diagram-lightbox', props: overlayProps })
    : openOverlay({ mod: MOD, kind, props: overlayProps, at, width: 235 });
}

export function dismissOverlay(id) { if (!checking() && id) closeOverlay(id); }