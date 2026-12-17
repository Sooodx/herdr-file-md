import { layout, run, setShared, shared, window } from 'herdr';
import { DEFAULT_SIDEBAR_WIDTH, EXPANDED_MIN_WIDTH, resolveSidebarSnap } from './core/agents.js';

export const SIDEBAR = { id: 'sidebar' };
export const SPACES = { id: 'spaces' };
export { DEFAULT_SIDEBAR_WIDTH };
export const expanded = width => typeof width === 'number' && width >= EXPANDED_MIN_WIDTH;
export const railWidth = () => (window()?.platform === 'macos' ? 76 : 44);

const MARGIN = { id: 'sheet-left-margin' };
const sidebarWidthKey = (name = shared('layout')) => JSON.stringify(['sidebar.width', name]);

export function findNode(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = findNode(child, id);
    if (found) return found;
  }
  return null;
}

function readRememberedWidth(root, sidebar) {
  const key = sidebarWidthKey();
  const current = shared(key);
  if (expanded(current)) return current;
  const source = root?.cloned_from?.name;
  const inherited = [
    sidebar?.size?.px,
    source ? shared(sidebarWidthKey(source)) : null,
    shared('sidebar.width'),
  ].find(expanded);
  if (inherited !== undefined) {
    setShared(key, inherited);
    return inherited;
  }
  return DEFAULT_SIDEBAR_WIDTH;
}

export function expandSidebar() {
  const root = layout();
  const sidebar = findNode(root, SIDEBAR.id);
  if (!sidebar) return;
  const width = sidebar.size?.px ?? DEFAULT_SIDEBAR_WIDTH;
  if (!sidebar.hidden && expanded(width)) return;
  const target = expanded(width) ? width : readRememberedWidth(root, sidebar);
  run('layout.resize', { ...SIDEBAR, px: target });
  if (sidebar.hidden) {
    run('layout.show', SIDEBAR);
    run('layout.hide', MARGIN);
  }
}

export function spacesPanelState(root) {
  const node = findNode(root, SPACES.id);
  return { exists: Boolean(node), hidden: Boolean(node?.hidden) };
}

export function toggleSpacesPanel() {
  const root = layout();
  if (!findNode(root, SPACES.id)) return;
  run('layout.toggle', SPACES);
}

export function applySidebarSnap({ startedNarrow = false, lastExpandedWidth = null } = {}) {
  const root = layout();
  const sidebar = findNode(root, SIDEBAR.id);
  if (!sidebar || sidebar.hidden) return false;
  const width = sidebar.size?.px;
  const rememberedWidth = expanded(lastExpandedWidth) ? lastExpandedWidth : readRememberedWidth(root, sidebar);
  const snap = resolveSidebarSnap({
    width,
    railPx: railWidth(),
    startedNarrow,
    rememberedWidth,
  });
  if (!snap) return false;
  if (snap.action === 'rail' && expanded(lastExpandedWidth)) {
    setShared(sidebarWidthKey(), lastExpandedWidth);
  }
  run('layout.resize', { ...SIDEBAR, px: snap.px });
  return true;
}
