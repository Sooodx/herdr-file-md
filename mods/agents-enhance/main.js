import { View } from 'gpui-kit';
import {
  agents,
  checking,
  closeOverlay,
  focused,
  hc,
  layout,
  layoutOptions,
  openOverlay,
  panes,
  props,
  run,
  setAgentOrder,
  setShared,
  settings,
  shared,
  spaces,
  terminals,
  theme,
  window,
} from 'herdr';
import {
  buildAgentModel,
  buildSpaceFilterOptions,
  pruneHelperChoices,
  toggleSpaceFilter,
  trackAgentChanges,
} from './core/agents.js';
import {
  DEFAULT_SIDEBAR_WIDTH,
  SIDEBAR,
  applySidebarSnap,
  expandSidebar,
  expanded,
  findNode,
  railWidth,
  spacesPanelState,
  toggleSpacesPanel,
} from './sidebar.js';
import { renderAgentsPanel, renderSpaceFilterMenu } from './ui.js';

const SPACE_FILTER_KEY = 'agents.spaceFilter';

const STORAGE_KEYS = {
  changed: 'agents.changed',
  helpersFolded: 'helpers.folded',
  idleOpen: 'idle.open',
};

function readJsonObject(key) {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? '{}');
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  } catch {
    return {};
  }
}

function saveHelperChoices(choices) {
  localStorage.setItem(STORAGE_KEYS.helpersFolded, JSON.stringify(choices));
}

export default class AgentsEnhance extends View {
  init(_props, cx) {
    this.isFilterMenu = Boolean(props()?.filterMenu);
    if (this.isFilterMenu) {
      this.focus = cx.focus_handle();
      this.focus.focus();
      return;
    }

    this.persist = !checking();
    this.idleOpen = localStorage.getItem(STORAGE_KEYS.idleOpen) === 'true';
    this.folded = new Set();
    this.hovered = null;
    this.pendingPins = new Map();
    this.writingPins = new Set();
    this.changed = readJsonObject(STORAGE_KEYS.changed);
    this.timer = null;
    this.dragging = false;
    this.wasRail = false;
    this.lastExpandedWidth = null;
    this.lastWidth = null;
    this.snapTimer = null;

    if (this.persist && window()?.visible !== false) this.startTimer(cx);
  }

  close() {
    this.stopTimer();
    this.cancelSnap();
  }

  startTimer(cx) {
    if (this.timer && !this.timer.is_done()) return;
    this.timer = cx.timer.every(30000, cx => {
      if (window()?.visible === false) {
        this.stopTimer();
        return;
      }
      if (agents().length) cx.notify();
    });
  }

  stopTimer() {
    this.timer?.cancel();
    this.timer = null;
  }

  cancelSnap() {
    this.snapTimer?.cancel();
    this.snapTimer = null;
  }

  scheduleSnap(cx, delayMs = 150) {
    if (!this.persist) return;
    this.cancelSnap();
    this.snapTimer = cx.timer.after(delayMs, cx => {
      this.snapTimer = null;
      if (this.dragging) return;
      if (applySidebarSnap({ startedNarrow: this.wasRail, lastExpandedWidth: this.lastExpandedWidth })) {
        cx.notify();
      }
    });
  }

  finishPointerDrag(cx) {
    if (!this.dragging) return;
    this.dragging = false;
    const sidebar = findNode(layout(), SIDEBAR.id);
    if (!sidebar || sidebar.hidden) return;
    const width = sidebar.size?.px;
    if (expanded(width)) {
      this.lastExpandedWidth = width;
      this.wasRail = false;
      this.cancelSnap();
      return;
    }
    if (typeof width === 'number' && Math.abs(width - railWidth()) > 1) {
      this.scheduleSnap(cx, 16);
    }
  }

  togglePin(agent, cx) {
    const request = this.pendingPins.get(agent.address);
    this.writePin(agent.address, !(request?.visible ? request.pinned : agent.pinned), cx);
  }

  writePin(address, pinned, cx) {
    const request = { pinned, accepted: false, visible: true };
    this.pendingPins.set(address, request);
    this.hovered = null;
    cx.notify();
    cx.timer.after(4000, cx => {
      if (this.pendingPins.get(address) !== request) return;
      request.visible = false;
      if (request.accepted) this.pendingPins.delete(address);
      cx.notify();
    });

    if (this.writingPins.has(address)) return;
    this.writingPins.add(address);
    cx.spawn(async cx => {
      try {
        for (let next = this.pendingPins.get(address); next; next = this.pendingPins.get(address)) {
          let accepted = false;
          try {
            const result = await hc(['label', address, `herdr.pinned=${next.pinned ? '1' : ''}`]);
            accepted = result.code === 0;
          } catch {}
          if (this.pendingPins.get(address) !== next) continue;
          if (accepted && next.visible) next.accepted = true;
          else this.pendingPins.delete(address);
          cx.notify();
          break;
        }
      } finally {
        this.writingPins.delete(address);
      }
    });
  }

  render(cx) {
    const t = theme();
    if (this.isFilterMenu) {
      const filterState = buildSpaceFilterOptions({
        spaces: spaces(),
        agents: agents(),
        spaceColors: shared('space.colors') ?? {},
        spaceFilter: shared(SPACE_FILTER_KEY),
      });
      return renderSpaceFilterMenu(
        t,
        filterState,
        {
          onToggle: spaceId => setShared(SPACE_FILTER_KEY, toggleSpaceFilter(filterState.selectedIds, spaceId)),
          onSelectOnly: spaceId => setShared(SPACE_FILTER_KEY, [spaceId]),
          onClear: () => setShared(SPACE_FILTER_KEY, []),
          onClose: () => closeOverlay(props().overlay),
        },
        this.focus,
      );
    }

    if (this.persist && window()?.visible !== false && (!this.timer || this.timer.is_done())) {
      this.startTimer(cx);
    }

    const root = layout();
    const sidebar = findNode(root, SIDEBAR.id);
    const width = sidebar?.size?.px ?? DEFAULT_SIDEBAR_WIDTH;
    const hidden = Boolean(sidebar?.hidden);
    const narrow = !expanded(width);

    if (this.persist && !hidden) {
      const railPx = railWidth();
      if (!narrow) {
        if (!this.dragging) this.lastExpandedWidth = width;
        this.wasRail = false;
        this.cancelSnap();
      } else if (Math.abs(width - railPx) <= 1) {
        this.wasRail = true;
        this.cancelSnap();
      } else if (!this.dragging && (this.lastWidth !== width || !this.snapTimer)) {
        this.scheduleSnap(cx, 150);
      }
    }
    this.lastWidth = width;

    const grouped = shared('agents.sort') === 'grouped';
    const spaceColors = shared('space.colors') ?? {};
    const spacesPanel = spacesPanelState(root);
    const currentSpaces = spaces();
    const currentAgents = agents();
    const filterState = buildSpaceFilterOptions({
      spaces: currentSpaces,
      agents: currentAgents,
      spaceColors,
      spaceFilter: shared(SPACE_FILTER_KEY),
    });
    const now = Date.now();

    const tracked = trackAgentChanges(this.changed, currentAgents, now);
    this.changed = tracked.changed;
    let helperChoices = readJsonObject(STORAGE_KEYS.helpersFolded);
    if (tracked.dirty && this.persist) {
      localStorage.setItem(STORAGE_KEYS.changed, JSON.stringify(this.changed));
      const cleaned = pruneHelperChoices(helperChoices, currentAgents, this.changed);
      if (cleaned.pruned) {
        helperChoices = cleaned.choices;
        saveHelperChoices(helperChoices);
      }
    }

    const model = buildAgentModel({
      agents: currentAgents,
      terminals: terminals(),
      panes: panes(),
      spaces: currentSpaces,
      spaceColors,
      spaceFilter: filterState.selectedIds,
      focused: focused(),
      groupedBySpace: grouped,
      changed: this.changed,
      pendingPins: this.pendingPins,
      foldedSections: this.folded,
      idleOpen: this.idleOpen,
      helperChoices,
      defaultHelpersFolded: layoutOptions().helpers === 'folded',
      rail: narrow,
      now,
    });

    for (const address of model.settledPins) this.pendingPins.delete(address);
    setAgentOrder(model.orderedAddresses);

    const cfg = settings();
    const monoFont = cfg.font_family || cfg.font || 'JetBrains Mono';

    return renderAgentsPanel(
      t,
      model,
      { narrow, grouped, monoFont, hovered: this.hovered, spacesPanel, filterState },
      {
        onWindowMouseMove: (event, cx) => {
          if (event.pressed_button === 'left') {
            this.dragging = true;
            this.cancelSnap();
          } else {
            this.finishPointerDrag(cx);
          }
        },
        onWindowMouseUp: (_event, cx) => this.finishPointerDrag(cx),
        onOpenFilter: () => {
          const height = Math.min(340, Math.max(96, 48 + Math.max(1, filterState.options.length) * 30));
          openOverlay({
            mod: 'agents-enhance',
            kind: 'popup',
            width: 256,
            height,
            props: { filterMenu: true },
          });
        },
        onClearFilter: () => setShared(SPACE_FILTER_KEY, []),
        onToggleSpaces: toggleSpacesPanel,
        onOpenSort: () =>
          openOverlay({
            mod: 'agents',
            kind: 'popup',
            width: 200,
            height: 140,
            props: { sortMenu: true },
          }),
        onToggleSection: (section, cx) => {
          if (section.idle) {
            this.idleOpen = !section.open;
            if (this.persist) localStorage.setItem(STORAGE_KEYS.idleOpen, String(this.idleOpen));
          } else if (section.open) {
            this.folded.add(section.id);
          } else {
            this.folded.delete(section.id);
          }
          cx.notify();
        },
        onHover: (id, over, cx) => {
          if (over) this.hovered = id;
          else if (this.hovered === id) this.hovered = null;
          cx.notify();
        },
        onFocus: agent => run('pane.focus', { pane: agent.pane }),
        onToggleHelpers: (id, folded, cx) => {
          if (this.persist) saveHelperChoices({ ...readJsonObject(STORAGE_KEYS.helpersFolded), [id]: folded });
          cx.notify();
        },
        onTogglePin: (agent, cx) => this.togglePin(agent, cx),
        onRename: (pane, cx) => {
          if (!pane) return;
          this.hovered = null;
          cx.notify();
          run('pane.rename', { pane });
        },
        onOpenHelper: helper => run(helper.hasPane ? 'pane.focus' : 'terminal.peek', { terminal: helper.id }),
        onExpandSidebar: expandSidebar,
      },
    );
  }
}
