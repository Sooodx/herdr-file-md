import { layout, run, setShared, shared } from 'herdr';

export const SIDEBAR = { id: 'sidebar' };
export const DEFAULT_SIDEBAR_WIDTH = 268;
export const expanded = width => typeof width === 'number' && width >= 160;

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

function rememberWidth(root, sidebar) {
  const key = sidebarWidthKey();
  if (expanded(shared(key))) return;
  const source = root?.cloned_from?.name;
  const inherited = [
    sidebar.size?.px,
    source ? shared(sidebarWidthKey(source)) : null,
    shared('sidebar.width'),
  ].find(expanded);
  if (inherited !== undefined) setShared(key, inherited);
}

export function expandSidebar() {
  const root = layout();
  const sidebar = findNode(root, SIDEBAR.id);
  if (!sidebar) return;
  const width = sidebar.size?.px ?? DEFAULT_SIDEBAR_WIDTH;
  if (!sidebar.hidden && expanded(width)) return;
  rememberWidth(root, sidebar);
  const remembered = shared(sidebarWidthKey());
  run('layout.resize', {
    ...SIDEBAR,
    px: expanded(width) ? width : expanded(remembered) ? remembered : DEFAULT_SIDEBAR_WIDTH,
  });
  if (sidebar.hidden) {
    run('layout.show', SIDEBAR);
    run('layout.hide', MARGIN);
  }
}
