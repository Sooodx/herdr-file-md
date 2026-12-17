import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_SIDEBAR_WIDTH,
  DEFAULT_SPACE_COLOR,
  buildAgentModel,
  buildHelperTrees,
  buildSpaceFilterOptions,
  cleanTitle,
  formatAge,
  labelsFor,
  mostUrgent,
  pruneHelperChoices,
  resolveSidebarSnap,
  resolveSpaceColor,
  resolveSpaceFilter,
  toggleSpaceFilter,
  trackAgentChanges,
} from '../mods/agents-enhance/core/agents.js';

function makeAgent(overrides = {}) {
  return {
    address: 't1',
    pane: 'p1',
    space: 'sp1',
    space_name: 'herdr-file-md',
    tab: 'tab1',
    tab_index: 1,
    tab_name: '1',
    status: 'working',
    since: null,
    app: 'claude-code',
    program: { key: 'claude', name: 'Claude Code', icon: 'icons/claude.svg', tint: false, agent: true },
    title: 'Fix login bug',
    pane_name: null,
    seq: 1,
    pinned: false,
    focused: false,
    ...overrides,
  };
}

function makeSpace(id, name, tabs = [{ id: 'tab1', name: '1', named: false }]) {
  return { id, name, tabs };
}

test('cleanTitle strips agent spinners and Codex status prefixes while preserving bracketed titles', () => {
  assert.equal(cleanTitle('✦  Working on tests'), 'Working on tests');
  assert.equal(cleanTitle('⠋ - Thinking'), 'Thinking');
  assert.equal(cleanTitle('[ ! ] Need confirmation'), 'Need confirmation');
  assert.equal(cleanTitle('[ . ] Running'), 'Running');
  assert.equal(cleanTitle('[web] login flow'), '[web] login flow');
  assert.equal(cleanTitle(''), '');
});

test('formatAge formats relative durations safely', () => {
  assert.equal(formatAge(-500), '<1m');
  assert.equal(formatAge(0), '<1m');
  assert.equal(formatAge(59_000), '<1m');
  assert.equal(formatAge(60_000), '1m');
  assert.equal(formatAge(59 * 60_000), '59m');
  assert.equal(formatAge(60 * 60_000), '1h');
  assert.equal(formatAge(25 * 3600_000), '1d');
});

test('trackAgentChanges preserves age across done->idle transitions, uses reported since, and prunes stale entries', () => {
  const now = 100 * 86400000;
  const first = trackAgentChanges({}, [
    makeAgent({ address: 't1', status: 'done', since: now - 300_000 }),
    makeAgent({ address: 't2', status: 'working', since: null }),
  ], now);
  assert.equal(first.dirty, true);
  assert.deepEqual(first.changed.t1, { s: 'idle', at: now - 300_000 });
  assert.deepEqual(first.changed.t2, { s: 'working', at: now });

  // Looking at a done agent turns it idle without changing its tracked timestamp.
  const second = trackAgentChanges(first.changed, [
    makeAgent({ address: 't1', status: 'idle', since: now - 300_000 }),
    makeAgent({ address: 't2', status: 'working', since: null }),
  ], now + 60_000);
  assert.equal(second.dirty, false);
  assert.equal(second.changed.t1.at, now - 300_000);

  // Stale agent older than 30 days is pruned on the next dirty update.
  const third = trackAgentChanges(
    { ...second.changed, old: { s: 'idle', at: now - 31 * 86400000 } },
    [makeAgent({ address: 't2', status: 'blocked', since: now + 120_000 })],
    now + 120_000,
  );
  assert.equal(third.dirty, true);
  assert.equal('old' in third.changed, false);
});

test('future remote agent.since timestamps are clamped to now so clock skew cannot distort sorting', () => {
  const now = 5_000_000;
  const remoteAhead = makeAgent({ address: 'vps/t7', status: 'working', since: now + 600_000, seq: 1 });
  const localRecent = makeAgent({ address: 't2', pane: 'p2', status: 'working', since: now, seq: 2 });

  const tracked = trackAgentChanges({}, [remoteAhead, localRecent], now);
  assert.equal(tracked.changed['vps/t7'].at, now);

  // A subsequent local update at now + 5000 must sort ahead of the skewed remote agent.
  const later = now + 5_000;
  const localNewer = makeAgent({ address: 't3', pane: 'p3', status: 'working', since: later, seq: 3 });
  const tracked2 = trackAgentChanges(tracked.changed, [remoteAhead, localNewer], later);
  const model = buildAgentModel({
    agents: [remoteAhead, localNewer],
    changed: tracked2.changed,
    now: later,
  });
  assert.deepEqual(model.orderedAddresses, ['t3', 'vps/t7']);
});

test('pruneHelperChoices removes all orphaned keys absent from active agents and changed history', () => {
  const active = [makeAgent({ address: 't1' })];
  const changed = { t1: { s: 'working', at: 1000 }, t2: { s: 'idle', at: 1000 } };
  const result = pruneHelperChoices({ t1: true, t2: false, orphanA: true, orphanB: false }, active, changed);
  assert.equal(result.pruned, true);
  assert.deepEqual(result.choices, { t1: true, t2: false });

  const clean = pruneHelperChoices({ t1: true, t2: false }, active, changed);
  assert.equal(clean.pruned, false);
});

test('mostUrgent returns the highest-priority status or null', () => {
  assert.equal(mostUrgent([]), null);
  assert.equal(mostUrgent(['idle', 'working', 'done']), 'done');
  assert.equal(mostUrgent(['working', 'blocked', 'done']), 'blocked');
});

test('buildAgentModel exposes exact local and remote agent IDs and builds priority sections', () => {
  const now = 1_000_000;
  const agents = [
    makeAgent({ address: 't3', pane: 'p3', status: 'working', seq: 2, title: 'Implement mod' }),
    makeAgent({ address: 'vps/t7', pane: 'vps/p7', space: 'vps/sp2', space_name: 'backend', tab: 'vps/tab1', status: 'blocked', seq: 1, title: 'Waiting for approval' }),
    makeAgent({ address: 't9', pane: 'p9', status: 'idle', seq: 3, title: 'Done work' }),
    makeAgent({ address: 't2', pane: 'p2', status: 'idle', pinned: true, seq: 4, title: 'Pinned agent' }),
  ];
  const spaces = [
    makeSpace('sp1', 'herdr-file-md', [{ id: 'tab1', name: '1', named: false }]),
    makeSpace('vps/sp2', 'backend', [{ id: 'vps/tab1', name: '1', named: false }]),
  ];
  const panes = agents.map(a => ({ pane: a.pane, terminal: a.address, tab: a.tab, title: a.title, program: a.program, focused: a.focused }));
  const { changed } = trackAgentChanges({}, agents, now - 120_000);

  const model = buildAgentModel({
    agents,
    terminals: [],
    panes,
    spaces,
    groupedBySpace: false,
    changed,
    idleOpen: false,
    now,
  });

  // Pinned first, then blocked (vps/t7), working (t3), idle (t9).
  assert.deepEqual(model.orderedAddresses, ['t2', 'vps/t7', 't3', 't9']);
  assert.equal(model.totalCount, 4);
  assert.equal(model.blockedCount, 0); // only reported in grouped-by-space heading

  assert.deepEqual(model.sections.map(s => [s.id, s.label, s.open, s.count]), [
    ['pinned', 'Pinned', true, 1],
    ['status-blocked', 'Needs you', true, 1],
    ['status-working', 'Working', true, 1],
    ['status-idle', 'Idle', false, 1],
  ]);

  const blockedItem = model.sections[1].items[0];
  assert.equal(blockedItem.id, 'vps/t7');
  assert.equal(blockedItem.title, 'backend');
  assert.equal(blockedItem.detail, 'Waiting for approval');
  assert.equal(blockedItem.subtitle, 'Waiting for approval');
  assert.equal(blockedItem.duration, '2m');
  assert.equal(blockedItem.tooltip, 'vps/t7 · backend · Waiting for approval');

  const workingItem = model.sections[2].items[0];
  assert.equal(workingItem.id, 't3');
  assert.equal(workingItem.tooltip, 't3 · herdr-file-md · Implement mod');

  // Idle section is folded so its items array is empty until opened.
  assert.equal(model.sections[3].items.length, 0);
});

test('buildAgentModel includes helper IDs, avoids duplicating bare address labels, and forces unfold on blocked helper', () => {
  const now = 2_000_000;
  const parent = makeAgent({ address: 't1', status: 'working', title: 'Main agent' });
  const keptHelper = makeAgent({ address: 't5', pane: 'p5', status: 'blocked', title: 'Sub task' });
  const terminals = [
    { address: 't4', parent: 't1', state: 'live', status: 'working', name: 'researcher', program: { name: 'Claude Code' } },
    { address: 't5', parent: 't1', state: 'live', status: 'blocked', name: '', template: '', program: null },
    { address: 't6', parent: 't4', state: 'live', status: 'done', name: 't6', program: null },
    { address: 't99', parent: 't1', state: 'exited', status: 'idle', name: 'dead' },
  ];

  const model = buildAgentModel({
    agents: [parent, keptHelper],
    terminals,
    panes: [],
    spaces: [makeSpace('sp1', 'herdr-file-md')],
    focused: { agent: 't4' },
    groupedBySpace: false,
    changed: { t1: { s: 'working', at: now }, t5: { s: 'blocked', at: now } },
    helperChoices: { t1: true },
    defaultHelpersFolded: true,
    now,
  });

  // Kept helper t5 is nested under t1 (not duplicated at top level) and elevates t1 to blocked!
  assert.deepEqual(model.orderedAddresses, ['t1']);
  assert.equal(model.sections[0].id, 'status-blocked');

  const item = model.sections[0].items[0];
  assert.equal(item.id, 't1');
  assert.equal(item.helpersForced, true);
  assert.equal(item.helpersFolded, false);
  assert.deepEqual(
    item.helpers.map(h => ({ id: h.id, label: h.label, status: h.status, hasPane: h.hasPane, shown: h.shown, lines: h.lines })),
    [
      { id: 't4', label: 'researcher', status: 'working', hasPane: false, shown: true, lines: ['├'] },
      { id: 't6', label: '', status: 'idle', hasPane: false, shown: false, lines: ['│', '└'] },
      { id: 't5', label: '', status: 'blocked', hasPane: true, shown: false, lines: ['└'] },
    ],
  );
});

test('buildHelperTrees guards against cyclic parent links', () => {
  const { helpers } = buildHelperTrees(
    [makeAgent({ address: 't1' })],
    [
      { address: 't2', parent: 't1', state: 'live', status: 'working' },
      { address: 't1', parent: 't2', state: 'live', status: 'working' },
    ],
  );
  assert.deepEqual(helpers.get('t1').map(h => h.id), ['t2']);
});

test('buildAgentModel handles grouped-by-space mode, rail tooltips with IDs, and optimistic pins', () => {
  const now = 3_000_000;
  const a1 = makeAgent({ address: 't1', space: 'sp1', space_name: 'alpha', status: 'blocked', tab_name: '1' });
  const a2 = makeAgent({ address: 't2', pane: 'p2', space: 'sp2', space_name: 'beta', status: 'working', tab: 'tab2', tab_name: 'tests', title: 'Run suite' });
  const spaces = [
    makeSpace('sp1', 'alpha', [{ id: 'tab1', name: '1', named: false }]),
    makeSpace('sp2', 'beta', [{ id: 'tab2', name: 'tests', named: true }]),
  ];

  const pendingPins = new Map([['t2', { pinned: true, accepted: false, visible: true }]]);
  const grouped = buildAgentModel({
    agents: [a1, a2],
    terminals: [],
    panes: [],
    spaces,
    groupedBySpace: true,
    pendingPins,
    changed: { t1: { s: 'blocked', at: now }, t2: { s: 'working', at: now } },
    now,
  });

  assert.equal(grouped.blockedCount, 1);
  assert.deepEqual(grouped.sections.map(s => s.id), ['pinned', 'space-sp1']);
  assert.equal(grouped.sections[0].items[0].id, 't2');
  assert.equal(grouped.sections[1].items[0].id, 't1');

  const rail = buildAgentModel({
    agents: [a1, a2],
    terminals: [],
    panes: [],
    spaces,
    groupedBySpace: true,
    rail: true,
    now,
  });
  assert.deepEqual(rail.railItems.map(r => r.tooltip), [
    't1 · alpha · 1',
    't2 · beta · tests',
  ]);
});

test('labelsFor disambiguates multiple unnamed tabs in the same space', () => {
  const agents = [
    makeAgent({ address: 't1', tab: 'tab1', tab_name: '1', title: 'Claude Code' }),
    makeAgent({ address: 't2', pane: 'p2', tab: 'tab2', tab_name: '2', title: 'Claude Code' }),
  ];
  const spaces = [
    makeSpace('sp1', 'herdr-file-md', [
      { id: 'tab1', name: '1', named: false },
      { id: 'tab2', name: '2', named: false },
    ]),
  ];
  const map = labelsFor(agents, [], spaces);
  assert.equal(map.get('t1').detail, '1');
  assert.equal(map.get('t2').detail, '2');
});

test('resolveSidebarSnap snaps dead-zone widths cleanly to rail or remembered expanded width', () => {
  // Expanded widths and exact rail width never snap.
  assert.equal(resolveSidebarSnap({ width: 160, railPx: 44 }), null);
  assert.equal(resolveSidebarSnap({ width: 220, railPx: 44 }), null);
  assert.equal(resolveSidebarSnap({ width: 44, railPx: 44 }), null);
  assert.equal(resolveSidebarSnap({ width: 44.5, railPx: 44 }), null);

  // Dragging inward below 160px snaps straight to rail.
  assert.deepEqual(
    resolveSidebarSnap({ width: 145, railPx: 44, startedNarrow: false, rememberedWidth: 210 }),
    { action: 'rail', px: 44 },
  );

  // Small outward nudge from rail bounces back to rail.
  assert.deepEqual(
    resolveSidebarSnap({ width: 64, railPx: 44, startedNarrow: true, rememberedWidth: 210 }),
    { action: 'rail', px: 44 },
  );

  // Deliberate outward pull from rail expands back to remembered width (or default if invalid).
  assert.deepEqual(
    resolveSidebarSnap({ width: 80, railPx: 44, startedNarrow: true, rememberedWidth: 210 }),
    { action: 'expand', px: 210 },
  );
  assert.deepEqual(
    resolveSidebarSnap({ width: 112, railPx: 76, startedNarrow: true, rememberedWidth: 120 }),
    { action: 'expand', px: DEFAULT_SIDEBAR_WIDTH },
  );
});

test('buildAgentModel resolves two-line subtitle with program fallback and avoids duplicates', () => {
  const now = 5_000_000;
  const unnamedTab = makeAgent({ address: 't1', space_name: 'herdr-file-md', title: 'Claude Code', status: 'working' });
  const sameAsSpace = makeAgent({
    address: 't2',
    pane: 'p2',
    space: 'sp2',
    space_name: 'Claude Code',
    tab: 'tab2',
    title: 'Claude Code',
    status: 'working',
  });
  const spaces = [
    makeSpace('sp1', 'herdr-file-md', [{ id: 'tab1', name: '1', named: false }]),
    makeSpace('sp2', 'Claude Code', [{ id: 'tab2', name: 'Claude Code', named: true }]),
  ];

  const priorityModel = buildAgentModel({
    agents: [unnamedTab, sameAsSpace],
    spaces,
    groupedBySpace: false,
    now,
  });
  const byId = new Map(priorityModel.sections[0].items.map(item => [item.id, item]));
  assert.equal(byId.get('t1').detail, null);
  assert.equal(byId.get('t1').subtitle, 'Claude Code');
  assert.equal(byId.get('t2').subtitle, null);

  const groupedModel = buildAgentModel({
    agents: [unnamedTab],
    spaces,
    groupedBySpace: true,
    now,
  });
  assert.equal(groupedModel.sections[0].items[0].subtitle, null);
});

test('resolveSpaceColor resolves theme tokens, hex overrides, and defaults cleanly', () => {
  const theme = { ansi6: '#56b6c2', ansi3: '#e5c07b', accent: '#61afef' };
  assert.equal(resolveSpaceColor(theme, 'ansi3'), '#e5c07b');
  assert.equal(resolveSpaceColor(theme, '#ff8800'), '#ff8800');
  assert.equal(resolveSpaceColor(theme, undefined), '#56b6c2');
  assert.equal(resolveSpaceColor(theme, 'unknown'), '#56b6c2');
  assert.equal(resolveSpaceColor({ accent: '#61afef' }, 'ansi3'), '#61afef');
});

test('buildAgentModel attaches space color tokens to priority items and grouped space sections', () => {
  const now = 6_000_000;
  const a1 = makeAgent({ address: 't1', space: 'sp1', space_name: 'herdr-file-md', status: 'working' });
  const a2 = makeAgent({ address: 't2', pane: 'p2', space: 'sp2', space_name: 'backend', status: 'working', tab: 'tab2' });
  const spaces = [
    makeSpace('sp1', 'herdr-file-md'),
    makeSpace('sp2', 'backend', [{ id: 'tab2', name: '1', named: false }]),
  ];
  const spaceColors = { sp1: 'ansi3' };

  const priority = buildAgentModel({ agents: [a1, a2], spaces, spaceColors, groupedBySpace: false, now });
  const items = new Map(priority.sections[0].items.map(item => [item.id, item]));
  assert.equal(items.get('t1').spaceColorToken, 'ansi3');
  assert.equal(items.get('t2').spaceColorToken, DEFAULT_SPACE_COLOR);
  assert.equal(priority.sections[0].spaceId, null);
  assert.equal(priority.sections[0].spaceColorToken, null);

  const grouped = buildAgentModel({ agents: [a1, a2], spaces, spaceColors, groupedBySpace: true, now });
  assert.deepEqual(
    grouped.sections.map(s => [s.spaceId, s.spaceColorToken]),
    [
      ['sp1', 'ansi3'],
      ['sp2', DEFAULT_SPACE_COLOR],
    ],
  );
});

test('buildAgentModel marks active vs idle railItems for rail divider placement', () => {
  const now = 4_000_000;
  const agents = [
    makeAgent({ address: 't1', status: 'working', seq: 1 }),
    makeAgent({ address: 't2', pane: 'p2', status: 'idle', pinned: true, seq: 2 }),
    makeAgent({ address: 't3', pane: 'p3', status: 'idle', seq: 3 }),
  ];
  const model = buildAgentModel({ agents, rail: true, groupedBySpace: false, now });
  assert.deepEqual(
    model.railItems.map(r => [r.id, r.idle]),
    [
      ['t2', false], // pinned stays active side
      ['t1', false],
      ['t3', true],
    ],
  );
});

test('buildAgentModel prefers pane_name in priority subtitle, grouped title/detail, and tooltips', () => {
  const now = 7_000_000;
  const renamed = makeAgent({
    address: 't1',
    space: 'sp1',
    space_name: 'herdr-file-md',
    tab: 'tab1',
    tab_name: '1',
    title: 'Auto terminal title',
    pane_name: '  Fix auth bug  ',
    status: 'working',
  });
  const pinnedRenamed = makeAgent({
    address: 't2',
    pane: 'p2',
    space: 'sp1',
    space_name: 'herdr-file-md',
    tab: 'tab2',
    tab_name: 'tests',
    title: 'Run suite',
    pane_name: 'Release check',
    pinned: true,
    status: 'working',
  });
  const blankPaneName = makeAgent({
    address: 't3',
    pane: 'p3',
    space: 'sp1',
    space_name: 'herdr-file-md',
    tab: 'tab3',
    tab_name: '1',
    title: 'Claude Code',
    pane_name: '   ',
    status: 'working',
  });
  const spaces = [
    makeSpace('sp1', 'herdr-file-md', [
      { id: 'tab1', name: '1', named: false },
      { id: 'tab2', name: 'tests', named: true },
      { id: 'tab3', name: '3', named: false },
    ]),
  ];
  const panes = [
    { pane: 'p1', terminal: 't1', tab: 'tab1', title: 'Auto terminal title', program: renamed.program, focused: false },
    { pane: 'p2', terminal: 't2', tab: 'tab2', title: 'Run suite', program: pinnedRenamed.program, focused: false },
    { pane: 'p3', terminal: 't3', tab: 'tab3', title: 'Claude Code', program: blankPaneName.program, focused: false },
  ];

  const priority = buildAgentModel({
    agents: [renamed, pinnedRenamed, blankPaneName],
    panes,
    spaces,
    groupedBySpace: false,
    now,
  });
  const priorityItems = new Map(priority.sections.flatMap(s => s.items).map(item => [item.id, item]));
  assert.equal(priorityItems.get('t1').subtitle, 'Fix auth bug');
  assert.equal(priorityItems.get('t1').tooltip, 't1 · herdr-file-md · Fix auth bug');
  assert.equal(priorityItems.get('t2').subtitle, 'Release check');
  assert.equal(priorityItems.get('t3').subtitle, 'Claude Code');

  const grouped = buildAgentModel({
    agents: [renamed, pinnedRenamed, blankPaneName],
    panes,
    spaces,
    groupedBySpace: true,
    now,
  });
  const groupedItems = new Map(grouped.sections.flatMap(s => s.items).map(item => [item.id, item]));
  assert.equal(groupedItems.get('t1').title, 'Fix auth bug');
  assert.equal(groupedItems.get('t1').tooltip, 't1 · herdr-file-md · Fix auth bug');
  assert.equal(groupedItems.get('t2').title, 'herdr-file-md');
  assert.equal(groupedItems.get('t2').detail, 'Release check');
  assert.equal(groupedItems.get('t3').title, 'Claude Code');

  const rail = buildAgentModel({
    agents: [renamed, blankPaneName],
    panes,
    spaces,
    rail: true,
    now,
  });
  assert.deepEqual(rail.railItems.map(r => r.tooltip), [
    't1 · herdr-file-md · Fix auth bug',
    't3 · herdr-file-md · 1',
  ]);
});

test('buildHelperTrees exposes helper pane IDs and prefers pane_name for helper labels', () => {
  const parent = makeAgent({ address: 't1', pane: 'p1', status: 'working' });
  const listedHelper = makeAgent({ address: 't2', pane: 'p2', pane_name: '  UI polish  ', status: 'working' });
  const terminals = [
    { address: 't2', parent: 't1', state: 'live', status: 'working', name: 'old-name' },
    { address: 't3', parent: 't1', state: 'live', status: 'idle', name: 'pane-only-helper' },
    { address: 't4', parent: 't1', state: 'live', status: 'idle', name: 'bg-helper' },
  ];
  const panes = [
    { pane: 'p3', terminal: 't3', tab: 'tab1', title: 'bash', name: 'Custom shell' },
  ];

  const { helpers } = buildHelperTrees([parent, listedHelper], terminals, null, panes);
  const kids = helpers.get('t1');
  assert.deepEqual(
    kids.map(k => ({ id: k.id, pane: k.pane, hasPane: k.hasPane, label: k.label, tooltip: k.tooltip })),
    [
      { id: 't2', pane: 'p2', hasPane: true, label: 'UI polish', tooltip: 't2 · UI polish' },
      { id: 't3', pane: 'p3', hasPane: true, label: 'Custom shell', tooltip: 't3 · Custom shell' },
      { id: 't4', pane: null, hasPane: false, label: 'bg-helper', tooltip: 't4 · bg-helper' },
    ],
  );
});

test('resolveSpaceFilter, toggleSpaceFilter, and buildSpaceFilterOptions handle multi-select and closed spaces', () => {
  const spaces = [
    { ...makeSpace('sp1', 'herdr-file-md'), active: true },
    { ...makeSpace('sp2', 'grid-fs'), active: false },
    { ...makeSpace('sp3', 'empty-space'), active: false },
  ];
  const agents = [
    makeAgent({ address: 't1', space: 'sp1', space_name: 'herdr-file-md' }),
    makeAgent({ address: 't2', pane: 'p2', space: 'sp2', space_name: 'grid-fs' }),
    makeAgent({ address: 't3', pane: 'p3', space: 'sp2', space_name: 'grid-fs' }),
  ];

  // Prunes closed spaces and falls back to unfiltered when nothing valid remains.
  assert.deepEqual(resolveSpaceFilter(['closed-sp'], spaces, agents), {
    ids: [],
    set: new Set(),
    active: false,
  });
  assert.deepEqual(resolveSpaceFilter(['sp2', 'closed-sp', 'sp2'], spaces, agents).ids, ['sp2']);

  // Multi-select toggling adds/removes cleanly.
  assert.deepEqual(toggleSpaceFilter([], 'sp1'), ['sp1']);
  assert.deepEqual(toggleSpaceFilter(['sp1'], 'sp2'), ['sp1', 'sp2']);
  assert.deepEqual(toggleSpaceFilter(['sp1', 'sp2'], 'sp1'), ['sp2']);
  assert.deepEqual(toggleSpaceFilter(['sp2'], 'sp2'), []);

  const state = buildSpaceFilterOptions({
    spaces,
    agents,
    spaceColors: { sp1: 'ansi3', sp2: 'ansi4' },
    spaceFilter: ['sp2', 'sp3', 'closed-sp'],
  });
  assert.equal(state.filterActive, true);
  assert.deepEqual(state.selectedIds, ['sp2', 'sp3']);
  assert.deepEqual(state.selectedNames, ['grid-fs', 'empty-space']);
  assert.equal(state.activeSpaceId, 'sp1');
  assert.deepEqual(
    state.options.map(o => ({ id: o.id, count: o.count, selected: o.selected, colorToken: o.colorToken })),
    [
      { id: 'sp1', count: 1, selected: false, colorToken: 'ansi3' },
      { id: 'sp2', count: 2, selected: true, colorToken: 'ansi4' },
      { id: 'sp3', count: 0, selected: true, colorToken: DEFAULT_SPACE_COLOR },
    ],
  );
});

test('buildAgentModel strictly filters agents, rail, order, and handles cross-space helpers', () => {
  const now = 8_000_000;
  const spaces = [
    makeSpace('sp1', 'alpha'),
    makeSpace('sp2', 'beta'),
    makeSpace('sp3', 'empty'),
  ];
  const a1 = makeAgent({ address: 't1', pane: 'p1', space: 'sp1', space_name: 'alpha', status: 'blocked', pinned: true });
  const a2 = makeAgent({ address: 't2', pane: 'p2', space: 'sp2', space_name: 'beta', status: 'working', pane_name: 'Review' });
  const a3 = makeAgent({ address: 't3', pane: 'p3', space: 'sp2', space_name: 'beta', status: 'idle' });
  // Cross-space helper: t2's parent is t1 (in sp1), while t2 itself lives in sp2.
  const terminals = [
    { address: 't2', parent: 't1', state: 'live', status: 'working', name: 'helper' },
  ];

  // Filtering to sp2 excludes pinned/blocked t1 and promotes t2 because its parent is not in sp2.
  const sp2Priority = buildAgentModel({
    agents: [a1, a2, a3],
    terminals,
    spaces,
    spaceFilter: ['sp2'],
    groupedBySpace: false,
    idleOpen: true,
    now,
  });
  assert.equal(sp2Priority.filterActive, true);
  assert.equal(sp2Priority.totalCount, 3);
  assert.equal(sp2Priority.visibleCount, 2);
  assert.deepEqual(sp2Priority.orderedAddresses, ['t2', 't3']);

  // Filtering to sp1 keeps t1 and preserves t2's metadata as a helper under t1.
  const sp1Priority = buildAgentModel({
    agents: [a1, a2, a3],
    terminals,
    spaces,
    spaceFilter: ['sp1'],
    groupedBySpace: false,
    now,
  });
  assert.deepEqual(sp1Priority.orderedAddresses, ['t1']);
  assert.equal(sp1Priority.sections[0].items[0].helpers[0].id, 't2');
  assert.equal(sp1Priority.sections[0].items[0].helpers[0].label, 'Review');

  // Rail syncs with the active filter.
  const sp2Rail = buildAgentModel({
    agents: [a1, a2, a3],
    terminals,
    spaces,
    spaceFilter: ['sp2'],
    rail: true,
    now,
  });
  assert.deepEqual(sp2Rail.railItems.map(r => r.id), ['t2', 't3']);
  assert.deepEqual(sp2Rail.orderedAddresses, ['t2', 't3']);

  // Filtering to an empty workspace shows 0/3 cleanly.
  const emptyFiltered = buildAgentModel({
    agents: [a1, a2, a3],
    spaces,
    spaceFilter: ['sp3'],
    now,
  });
  assert.equal(emptyFiltered.filterActive, true);
  assert.equal(emptyFiltered.totalCount, 3);
  assert.equal(emptyFiltered.visibleCount, 0);
  assert.deepEqual(emptyFiltered.sections, []);
});
