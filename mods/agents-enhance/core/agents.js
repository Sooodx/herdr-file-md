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

export function buildHelperTrees(list, allTerminals, shownAddress = null) {
  const listed = new Map(list.map(agent => [agent.address, agent.status]));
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
      const status = listed.get(terminal.address) ?? (
        terminal.status === 'error' ? 'blocked' : terminal.status === 'done' ? 'idle' : terminal.status
      );
      const rawLabel = terminal.name || terminal.template || terminal.program?.name || '';
      const label = rawLabel && rawLabel !== terminal.address ? rawLabel : '';
      return [
        {
          terminal,
          id: terminal.address,
          label,
          status,
          hasPane: listed.has(terminal.address),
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

export function buildAgentModel({
  agents = [],
  terminals = [],
  panes = [],
  spaces = [],
  spaceColors = {},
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
  const { list, settled } = applyPendingPins(agents, pendingPins);
  const shownAddress = focused?.agent ?? null;
  const { helpers, nested } = buildHelperTrees(list, terminals, shownAddress);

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
  const totalCount = list.length;
  const blockedCount = groupedBySpace ? list.filter(agent => agent.status === 'blocked').length : 0;

  if (rail) {
    return {
      settledPins: settled,
      orderedAddresses,
      totalCount,
      blockedCount,
      byPriority,
      railItems: ordered.map(({ agent, state }, index) => ({
        agent,
        id: agent.address,
        index,
        idle: !agent.pinned && (state ?? 'idle') === 'idle',
        tooltip: [agent.address, agent.space_name, agent.tab_name].filter(Boolean).join(' · '),
      })),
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
          const showSpaceTitle = byPriority || agent.pinned;
          const title = showSpaceTitle
            ? agent.space_name || entry.label
            : entry.detail ?? (/^\d+$/.test(entry.label) ? agent.program?.name || entry.label : entry.label);
          const programName = agent.program?.name || null;
          const subtitle = showSpaceTitle
            ? (entry.detail && entry.detail !== title
                ? entry.detail
                : programName && programName !== title
                  ? programName
                  : null)
            : null;
          const changedAt = changed[agent.address]?.at ?? clampTimestamp(agent.since, now) ?? now;
          return {
            agent,
            id: agent.address,
            title,
            detail: entry.detail,
            subtitle,
            spaceColorToken: spaceColors[agent.space] ?? DEFAULT_SPACE_COLOR,
            showSpaceTitle,
            idle: agent.status === 'idle' && !agent.focused,
            duration: formatAge(now - changedAt),
            tooltip: [agent.address, agent.space_name, entry.detail].filter(Boolean).join(' · '),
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
    blockedCount,
    byPriority,
    railItems: [],
    sections,
  };
}
