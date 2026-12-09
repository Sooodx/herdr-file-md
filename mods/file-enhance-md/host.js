import { appHome, checking, closeOverlay, exec, focused, notify, openOverlay, panes, readTextFile,
  run, settings, setShared, shared, spaces, terminals, theme, watchFolder, window, writeTextFile } from 'herdr';
import { DiagramAssets } from './core/diagrams.js';
import { ImageAssets } from './core/image-assets.js';
import { imageBackdropPreference } from './core/image-backdrop.js';
import { storedPreference } from './core/preferences.js';
import { locationKey } from './core/workspace.js';
import { imageHost } from './image-host.js';

const MOD = 'file-enhance-md';
const PREVIEW_ZOOM_KEY = 'preview.zoom.percent';
const WINDOW_SIZE_KEY = 'file-enhance-md.diagram-window.size';
const VIEWER_SELECTION_KEY = 'file-enhance-md.image.viewer-selection';
const assetsKey = Symbol.for('file-enhance-md.diagramAssets.v2');
const imageCacheLeaseKey = Symbol.for('file-enhance-md.imageCacheLease.v1');
let imageAssets;

/** @type {Parameters<typeof storedPreference>[0]} */
const preferenceStorage = {
  checking, shared, setShared,
  readLocal: key => localStorage.getItem(key), writeLocal: (key, value) => localStorage.setItem(key, value),
};
export const imageBackdrop = imageBackdropPreference(preferenceStorage);
// localStorage is scoped by props. The shared copy lets the next Lightbox
// inherit dimensions even when its content props are different.
const lightboxSize = storedPreference(preferenceStorage, WINDOW_SIZE_KEY, {
  acceptShared: Boolean, decode: JSON.parse, encode: JSON.stringify,
});
const previewZoom = storedPreference(preferenceStorage, PREVIEW_ZOOM_KEY, { encode: String });
export const { get: loadLightboxWindowSize, set: saveLightboxWindowSize } = lightboxSize;
export const { get: loadPreviewZoom, set: savePreviewZoom } = previewZoom;

export function sharedDiagramAssets() {
  return checking() ? undefined : (globalThis[assetsKey] ??= new DiagramAssets());
}

export function sharedImageAssets() {
  if (checking()) return undefined;
  // A reload gets new methods, but must still wait for the previous cache writer.
  const lease = globalThis[imageCacheLeaseKey] ??= { job: null };
  return imageAssets ??= new ImageAssets(lease);
}

export function appViewport(zoom) {
  const viewport = globalThis.window?.viewport_size?.();
  return viewport?.width && viewport.height ? { width: viewport.width / zoom, height: viewport.height / zoom }
    : { width: 1000, height: 760 };
}

function location() {
  const space = spaces().find(s => s.active), f = focused();
  const pane = f?.pane ? panes().find(p => p.pane === f.pane) : null;
  const address = f?.shown || f?.terminal;
  const on = f?.pane === null && address ? (address.includes('/') ? address.split('/')[0] : null) : space?.machine ?? null;
  return { cwd: pane?.cwd || f?.cwd || space?.folder, on, space: space?.id };
}

const nativeWindows = () => window()?.platform === 'windows' && !settings().wsl;
const image = imageHost({ appHome, checking, exec, nativeWindows });

export function hostScope(cx, sourceSelection) {
  const scans = checking() ? new Map() : (globalThis[Symbol.for('herdr.repoStatus.v2')] ??= new Map());
  return {
    image,
    scans, checking, location, theme, dark: () => settings().dark !== false, now: Date.now,
    nativeWindows,
    viewerSelection: () => checking() ? null : shared(VIEWER_SELECTION_KEY),
    setViewerSelection: selection => {
      if (!checking() && selection.key === locationKey(location())) setShared(VIEWER_SELECTION_KEY, selection);
    },
    active: () => window()?.active !== false && window()?.visible !== false,
    sourceSelection,
    changed: () => cx.notify(),
    // Async work receives a new scope around the task context, never the caller's cx.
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