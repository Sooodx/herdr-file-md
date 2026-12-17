export const RANK = { blocked: 4, done: 3, working: 2, idle: 1 };
export const SECTIONS = { blocked: 'Needs you', done: 'Done', working: 'Working', idle: 'Idle' };
export const DEFAULT_SPACE_COLOR = 'ansi6';
const STALE_MS = 30 * 86400000;

export function resolveSpaceColor(theme, token) {
  if (typeof token === 'string' && /^#[0-9a-f]{6}$/i.test(token)) return token;
  return theme?.[token ?? DEFAULT_SPACE_COLOR] ?? theme?.[DEFAULT_SPACE_COLOR] ?? theme?.accent ?? null;
}

export const urgency = status => RANK[status] ?? 0;

export function mostUrgent(statuses) {
  let best = null;
  for (const status of statuses) {
    if (urgency(status) > urgency(best)) best = status;
  }
  return best;
}

function normalizePaneName(name) {
  if (typeof name !== 'string') return null;
  const trimmed = name.trim();
  return trimmed || null;
}

// Drops what an agent puts before its title: a status glyph or spinner and the separator
// after it ("✦  Working", "⠋ - Thinking"), and Codex's blinking "[ ! ] " / "[ . ] " mark.
export function cleanTitle(text) {
  return (text ?? '')
    .replace(/^(?:\[ [!.] \] |[✋⏳]\uFE0F?(?=\s)|(?!(?:\p{Emoji}\uFE0F|[#*]\u20E3))[^\p{L}\p{N}\p{Ps}\p{Pi}\p{Emoji_Presentation}])+/u, '')
    .trim();
}

export function formatAge(ms) {
  if (!Number.isFinite(ms) || ms < 0) return '<1m';
  const minutes = Math.floor(ms / 60000);
  if (minutes < 1) return '<1m';
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours}h` : `${Math.floor(hours / 24)}d`;
}

function clampTimestamp(value, now) {
  return typeof value === 'number' && Number.isFinite(value) ? Math.min(value, now) : null;
}

export function labelsFor(list, allPanes, allSpaces) {
  const leads = new Map();
  for (const pane of allPanes) {
    if (!pane.terminal) continue;
    const lead = leads.get(pane.tab);
    if (!lead || (!lead.program?.agent && (pane.program?.agent || (!lead.focused && pane.focused)))) {
      leads.set(pane.tab, pane);
    }
  }
  const tabs = new Map(allSpaces.flatMap(space => space.tabs ?? []).map(tab => [tab.id, tab]));
  const counts = new Map();
  for (const agent of list) counts.set(agent.tab, (counts.get(agent.tab) ?? 0) + 1);
  const labels = new Map();
  const seen = new Map();
  for (const agent of list) {
    const tab = tabs.get(agent.tab);
    const many = counts.get(agent.tab) > 1;
    const lead = many ? agent : leads.get(agent.tab);
    const program = lead?.program?.name;
    const live = cleanTitle(lead?.title);
    const path = /^[~/]|^[A-Za-z]:\\/.test((lead?.title ?? '').replace(/^[^\p{L}\p{N}~/]+/u, ''));
    const telling = Boolean(
      live &&
      live !== (lead?.terminal ?? lead?.address) &&
      live !== program &&
      !path &&
      !live.includes('@') &&
      live.toLowerCase() !== lead?.program?.key,
    );
    const label = tab
      ? ((tab.name === program || !tab.named || many) && telling ? live : tab.name)
      : agent.title || agent.program?.name || '';
    const detail = /^\d+$/.test(label) ? null : label;
    const key = JSON.stringify([agent.space_name, detail]);
    seen.set(key, (seen.get(key) ?? 0) + 1);
    labels.set(agent.address, { label, detail, key });
  }
  for (const entry of labels.values()) {
    if (entry.detail === null && seen.get(entry.key) > 1) entry.detail = entry.label;
  }
  return labels;
}

export function trackAgentChanges(previousChanged, list, now) {
  const changed = previousChanged && typeof previousChanged === 'object' && !Array.isArray(previousChanged)
    ? { ...previousChanged }
    : {};
  let dirty = false;
  for (const agent of list) {
    const status = agent.status === 'done' ? 'idle' : agent.status;
    const prev = changed[agent.address];
    if ((prev?.s ?? prev?.status) === status) continue;
    const reported = clampTimestamp(agent.since, now);
    const at = prev ? (reported !== null && reported >= (prev.at ?? 0) ? reported : now) : (reported ?? now);
    changed[agent.address] = { s: status, at };
    dirty = true;
  }
  if (dirty) {
    const active = new Set(list.map(agent => agent.address));
    for (const [address, entry] of Object.entries(changed)) {
      if (!active.has(address) && now - entry.at > STALE_MS) delete changed[address];
    }
  }
  return { changed, dirty };
}

export function pruneHelperChoices(choices, list, changed) {
  const active = new Set(list.map(agent => agent.address));
  let pruned = false;
  const next = {};
  for (const [address, value] of Object.entries(choices ?? {})) {
    if (active.has(address) || address in changed) next[address] = value;
    else pruned = true;
  }
  return { choices: pruned ? next : choices, pruned };
}

export function buildHelperTrees(list, allTerminals, shownAddress = null, allPanes = [], metadataAgents = list) {
  const listed = new Map(metadataAgents.map(agent => [agent.address, agent]));
  const panesByTerminal = new Map();
  for (const pane of allPanes) {
    if (pane?.terminal && pane.pane) panesByTerminal.set(pane.terminal, pane);
  }
  const families = new Map();
  for (const terminal of allTerminals) {
    if (!terminal.parent || terminal.state !== 'live') continue;
    if (!families.has(terminal.parent)) families.set(terminal.parent, []);
    families.get(terminal.parent).push(terminal);
  }
  const walk = (parent, lead = [], visited = new Set([parent])) => {
    const members = families.get(parent) ?? [];
    return members.flatMap((terminal, index) => {
      if (visited.has(terminal.address)) return [];
      const nextVisited = new Set(visited);
      nextVisited.add(terminal.address);
      const last = index === members.length - 1;
      const listedAgent = listed.get(terminal.address);
      const matchedPane = panesByTerminal.get(terminal.address);
      const pane = listedAgent?.pane ?? matchedPane?.pane ?? null;
      const customName = normalizePaneName(listedAgent?.pane_name ?? matchedPane?.name);
      const status = listedAgent?.status ?? (
        terminal.status === 'error' ? 'blocked' : terminal.status === 'done' ? 'idle' : terminal.status
      );
      const rawLabel = customName || terminal.name || terminal.template || terminal.program?.name || '';
      const label = customName || (rawLabel && rawLabel !== terminal.address ? rawLabel : '');
      return [
        {
          terminal,
          id: terminal.address,
          pane,
          label,
          status,
          hasPane: Boolean(pane) || listed.has(terminal.address),
          shown: terminal.address === shownAddress,
          lines: [...lead, last ? '└' : '├'],
          tooltip: [terminal.address, label].filter(Boolean).join(' · '),
        },
        ...walk(terminal.address, [...lead, last ? '' : '│'], nextVisited),
      ];
    });
  };
  const helpers = new Map(list.map(agent => [agent.address, walk(agent.address)]));
  const nested = new Set([...helpers.values()].flatMap(kids => kids.map(kid => kid.id)));
  return { helpers, nested };
}

export function applyPendingPins(list, pendingPins) {
  const settled = [];
  const next = list.map(agent => {
    const request = pendingPins?.get(agent.address);
    if (!request?.visible) return agent;
    if (request.accepted && agent.pinned === request.pinned) {
      settled.push(agent.address);
      return agent;
    }
    return { ...agent, pinned: request.pinned };
  });
  return { list: next, settled };
}

export const EXPANDED_MIN_WIDTH = 160;
export const DEFAULT_SIDEBAR_WIDTH = 268;
export const RAIL_EXPAND_PULL = 32;

export function resolveSidebarSnap({
  width,
  railPx,
  startedNarrow = false,
  rememberedWidth = DEFAULT_SIDEBAR_WIDTH,
  expandedMin = EXPANDED_MIN_WIDTH,
  expandPull = RAIL_EXPAND_PULL,
} = {}) {
  if (typeof width !== 'number' || !Number.isFinite(width)) return null;
  if (width >= expandedMin) return null;
  if (Math.abs(width - railPx) <= 1) return null;
  if (width < railPx) return { action: 'rail', px: railPx };
  if (startedNarrow && width >= railPx + expandPull) {
    const px =
      typeof rememberedWidth === 'number' && Number.isFinite(rememberedWidth) && rememberedWidth >= expandedMin
        ? rememberedWidth
        : DEFAULT_SIDEBAR_WIDTH;
    return { action: 'expand', px };
  }
  return { action: 'rail', px: railPx };
}

export function resolveSpaceFilter(rawFilter, spaces = [], agents = []) {
  if (!Array.isArray(rawFilter) || rawFilter.length === 0) {
    return { ids: [], set: new Set(), active: false };
  }
  const valid = new Set();
  for (const space of spaces) {
    if (typeof space?.id === 'string' && space.id) valid.add(space.id);
  }
  for (const agent of agents) {
    if (typeof agent?.space === 'string' && agent.space) valid.add(agent.space);
  }
  const seen = new Set();
  const ids = [];
  for (const id of rawFilter) {
    if (typeof id !== 'string' || !id || seen.has(id)) continue;
    if (valid.size > 0 && !valid.has(id)) continue;
    seen.add(id);
    ids.push(id);
  }
  return { ids, set: seen, active: ids.length > 0 };
}

export function toggleSpaceFilter(currentIds, spaceId) {
  if (typeof spaceId !== 'string' || !spaceId) return Array.isArray(currentIds) ? [...currentIds] : [];
  const next = Array.isArray(currentIds) ? currentIds.filter(id => typeof id === 'string' && id) : [];
  return next.includes(spaceId) ? next.filter(id => id !== spaceId) : [...next, spaceId];
}

export function buildSpaceFilterOptions({ spaces = [], agents = [], spaceColors = {}, spaceFilter = [] } = {}) {
  const filter = resolveSpaceFilter(spaceFilter, spaces, agents);
  const counts = new Map();
  for (const agent of agents) {
    if (!agent?.space) continue;
    counts.set(agent.space, (counts.get(agent.space) ?? 0) + 1);
  }

  const options = [];
  const seen = new Set();
  let activeSpaceId = null;
  for (const space of spaces) {
    if (!space?.id || seen.has(space.id)) continue;
    seen.add(space.id);
    if (space.active) activeSpaceId = space.id;
    options.push({
      id: space.id,
      name: space.name || space.id,
      count: counts.get(space.id) ?? 0,
      active: Boolean(space.active),
      selected: filter.set.has(space.id),
      colorToken: spaceColors[space.id] ?? DEFAULT_SPACE_COLOR,
    });
  }
  for (const agent of agents) {
    if (!agent?.space || seen.has(agent.space)) continue;
    seen.add(agent.space);
    options.push({
      id: agent.space,
      name: agent.space_name || agent.space,
      count: counts.get(agent.space) ?? 0,
      active: false,
      selected: filter.set.has(agent.space),
      colorToken: spaceColors[agent.space] ?? DEFAULT_SPACE_COLOR,
    });
  }

  const selectedNames = options.filter(option => option.selected).map(option => option.name);
  return {
    filterActive: filter.active,
    selectedIds: filter.ids,
    selectedNames,
    activeSpaceId,
    options,
  };
}

export function buildAgentModel({
  agents = [],
  terminals = [],
  panes = [],
  spaces = [],
  spaceColors = {},
  spaceFilter = [],
  focused = null,
  groupedBySpace = false,
  changed = {},
  pendingPins = null,
  foldedSections = new Set(),
  idleOpen = false,
  helperChoices = {},
  defaultHelpersFolded = false,
  rail = false,
  now = Date.now(),
} = {}) {
  const { list: allList, settled } = applyPendingPins(agents, pendingPins);
  const filter = resolveSpaceFilter(spaceFilter, spaces, allList);
  const list = filter.active ? allList.filter(agent => filter.set.has(agent.space)) : allList;
  const shownAddress = focused?.agent ?? null;
  const { helpers, nested } = buildHelperTrees(list, terminals, shownAddress, panes, allList);

  const effectiveStatus = agent => mostUrgent([
    agent.status,
    ...(helpers.get(agent.address) ?? []).map(kid => (kid.status === 'done' ? 'idle' : kid.status)),
  ]);

  const top = list
    .filter(agent => rail || agent.pinned || !nested.has(agent.address))
    .map(agent => ({ agent, state: effectiveStatus(agent) }));

  const byPriority = !groupedBySpace;
  if (byPriority) {
    top.sort((a, b) =>
      urgency(b.state) - urgency(a.state) ||
      (changed[b.agent.address]?.at ?? 0) - (changed[a.agent.address]?.at ?? 0) ||
      b.agent.seq - a.agent.seq,
    );
  }

  const pinned = top.filter(item => item.agent.pinned);
  const rest = top.filter(item => !item.agent.pinned);
  const ordered = [...pinned, ...rest];
  const orderedAddresses = ordered.map(({ agent }) => agent.address);
  const totalCount = allList.length;
  const visibleCount = list.length;
  const blockedCount = groupedBySpace ? list.filter(agent => agent.status === 'blocked').length : 0;

  if (rail) {
    return {
      settledPins: settled,
      orderedAddresses,
      totalCount,
      visibleCount,
      filterActive: filter.active,
      selectedSpaceIds: filter.ids,
      blockedCount,
      byPriority,
      railItems: ordered.map(({ agent, state }, index) => {
        const customName = normalizePaneName(agent.pane_name);
        return {
          agent,
          id: agent.address,
          index,
          idle: !agent.pinned && (state ?? 'idle') === 'idle',
          tooltip: [agent.address, agent.space_name, customName ?? agent.tab_name].filter(Boolean).join(' · '),
        };
      }),
      sections: [],
    };
  }

  const titles = labelsFor(ordered.map(({ agent }) => agent), panes, spaces);
  const groups = pinned.length ? [{ id: 'pinned', label: 'Pinned', members: pinned, state: null, spaceId: null }] : [];
  for (const item of rest) {
    const { agent, state } = item;
    const section = state ?? 'idle';
    const id = byPriority ? `status-${section}` : `space-${agent.space}`;
    if (groups.at(-1)?.id === id) groups.at(-1).members.push(item);
    else {
      groups.push({
        id,
        label: byPriority ? SECTIONS[section] : agent.space_name,
        members: [item],
        state: byPriority ? section : null,
        spaceId: byPriority ? null : agent.space,
      });
    }
  }

  const sections = groups.map(({ id, label, members, state, spaceId }) => {
    const idle = state === 'idle';
    const open = idle ? Boolean(idleOpen) : !foldedSections.has(id);
    const topStatus = mostUrgent(members.map(({ agent }) => agent.status));
    const items = open
      ? members.map(({ agent }) => {
          const entry = titles.get(agent.address) ?? { label: '', detail: null };
          const kids = helpers.get(agent.address) ?? [];
          const helpersForced = kids.some(kid => kid.status === 'blocked');
          const helpersFolded = (helperChoices[agent.address] ?? defaultHelpersFolded) && !helpersForced;
          const helpersTopStatus = mostUrgent(kids.map(kid => kid.status));
          const customName = normalizePaneName(agent.pane_name);
          const showSpaceTitle = byPriority || agent.pinned;
          const title = showSpaceTitle
            ? agent.space_name || entry.label
            : customName ?? entry.detail ?? (/^\d+$/.test(entry.label) ? agent.program?.name || entry.label : entry.label);
          const programName = agent.program?.name || null;
          const effectiveDetail = customName ?? entry.detail;
          const subtitle = showSpaceTitle
            ? (customName
                ?? (entry.detail && entry.detail !== title
                  ? entry.detail
                  : programName && programName !== title
                    ? programName
                    : null))
            : null;
          const changedAt = changed[agent.address]?.at ?? clampTimestamp(agent.since, now) ?? now;
          return {
            agent,
            id: agent.address,
            title,
            detail: effectiveDetail,
            subtitle,
            spaceColorToken: spaceColors[agent.space] ?? DEFAULT_SPACE_COLOR,
            showSpaceTitle,
            idle: agent.status === 'idle' && !agent.focused,
            duration: formatAge(now - changedAt),
            tooltip: [agent.address, agent.space_name, effectiveDetail].filter(Boolean).join(' · '),
            helpers: kids,
            helpersFolded,
            helpersForced,
            helpersTopStatus,
          };
        })
      : [];
    return {
      id,
      label,
      state,
      spaceId,
      spaceColorToken: spaceId ? (spaceColors[spaceId] ?? DEFAULT_SPACE_COLOR) : null,
      idle,
      open,
      count: members.length,
      topStatus,
      items,
    };
  });

  return {
    settledPins: settled,
    orderedAddresses,
    totalCount,
    visibleCount,
    filterActive: filter.active,
    selectedSpaceIds: filter.ids,
    blockedCount,
    byPriority,
    railItems: [],
    sections,
  };
}
