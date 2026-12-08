import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as turn } from 'node:timers/promises';
import { FileSession } from '../mods/file-enhance-md/core/session.js';
import { LightboxSession } from '../mods/file-enhance-md/core/lightbox.js';
import { DiagramAssets } from '../mods/file-enhance-md/core/diagrams.js';
import { renderMermaidSVG } from '../mods/file-enhance-md/beautiful-mermaid.js';

const result = (stdout = '', code = 0) => ({ code, stdout, stderr: '' });
const dir = (...entries) => result(entries.map(([kind, name]) => `${kind}\0${name}\0`).join(''));
const zero = paths => paths.map(p => p + '\0').join('');
const dark = { background: '#15181c', foreground: '#f3f4f5', accent: '#78b4fd', raised: '#262c36' };
const light = { background: '#ffffff', foreground: '#18212e', accent: '#254a7a', raised: '#e8eff6' };
const flow = 'flowchart LR\n  A[English 英文] --> B[Review 审阅]';
const fence = source => '```mermaid\n' + source + '\n```';

function fake({ location = { cwd: '/work', on: null, space: 'local' }, git = true, watching = false } = {}) {
  const pending = new Set(), exceptions = [], commands = [], reads = [], writes = [], actions = [], file = new Map(), cache = new Map();
  let time = 1000, palette = dark, active = true, checking = false, terminal = 't9', watch, changeCount = 0;
  const fixtures = { folders: new Map(), paths: [], marks: '', writer: null, list: null };
  const h = {
    scans: new Map(), now: () => time, checking: () => checking, theme: () => palette, dark: () => palette === dark,
    active: () => active, location: () => location, nativeWindows: () => false, changed: () => changeCount++,
    sleep: () => turn(),
    spawn(fn) {
      const task = { done: false, is_done() { return this.done; } };
      pending.add(task);
      Promise.resolve().then(() => fn(h)).catch(e => exceptions.push(e)).finally(() => { task.done = true; pending.delete(task); });
      return task;
    },
    exec: async (command, args, opts) => {
      commands.push({ command, args, opts });
      if (command === 'sh') return fixtures.folders.get(args.at(-1)) ?? dir();
      if (command === 'git' && args.includes('rev-parse')) return git ? result('/work\n') : result('', 128);
      if (command === 'git' && args.includes('status')) return result(fixtures.marks);
      if (command === 'git' && args.includes('ls-files')) return !git ? result('', 128) : fixtures.list ? fixtures.list() : result(zero(fixtures.paths));
      if (command === 'find') return result(zero(fixtures.paths.map(p => './' + p)));
      throw new Error('Unexpected command: ' + command);
    },
    read: async (path, opts) => {
      reads.push({ path, opts });
      const text = file.get(path);
      if (text instanceof Error) throw text;
      return text ?? null;
    },
    readCache: async path => cache.get(path) ?? null,
    writeCache: async (path, text, old) => {
      writes.push({ path, text, old });
      if (fixtures.writer) await fixtures.writer();
      cache.set(path, text);
    },
    activeTerminal: () => terminal,
    clipboard: text => actions.push(['clipboard', text]),
    paste: () => actions.push(['terminal.paste']),
    notify: ({ title, body }) => actions.push(['toast', title, body]),
  };
  if (watching) h.watch = path => {
    let resolve;
    const promise = new Promise(r => { resolve = r; });
    watch = { path, resolve, cancelled: false };
    const entry = watch;
    return Object.assign(promise, { cancel: () => { entry.cancelled = true; resolve([]); } });
  };
  return { h, commands, reads, writes, file, cache, fixtures, actions, get watch() { return watch; }, get changes() { return changeCount; },
    advance: ms => { time += ms; }, move: loc => { location = loc; }, palette: p => { palette = p; },
    active: value => { active = value; }, checking: value => { checking = value; }, terminal: value => { terminal = value; },
    async idle() {
      await turn(); // Let a resolved watch enqueue its refresh before testing quiescence.
      for (let i = 0; i < 200 && pending.size > Number(Boolean(watch && !watch.cancelled)); i++) await turn();
      assert.ok(pending.size <= Number(Boolean(watch && !watch.cancelled)), 'headless tasks should quiesce');
      assert.deepEqual(exceptions, []);
    } };
}

async function setup(text, path = 'notes.md', options) {
  const env = fake(options), s = new FileSession();
  if (text !== undefined) env.file.set('/work/' + path, text);
  s.tick(env.h);
  s.open(path, env.h);
  await env.idle();
  return { s, ...env };
}
const blocks = s => s.file.content.document.blocks;

for (const eol of ['\n', '\r\n', '\r']) test(`frontmatter, fence segmentation and exact ranges (${JSON.stringify(eol)})`, async () => {
  const raw = ['\uFEFF---', 'title: Release', 'owners:', '  - core', 'notes: >-', '  two words', '...', '',
    '# Release', '<USER_REQUEST>Literal</USER_REQUEST>', '', '````markdown', '```mermaid', 'gantt', '```', '````',
    '', ' ~~~Mermaid', 'flowchart LR', 'A --> B', '   ~~~~~', '', 'Detail', '', '```mermaid', 'sequenceDiagram', 'A->>B: done', '```'].join(eol);
  const { s } = await setup(raw, 'RELEASE.MARKDOWN');
  assert.equal(s.file.mode, 'preview');
  assert.deepEqual(s.file.content.document.frontmatter, { start: 0, end: raw.indexOf(eol + '# Release'),
    startLine: 1, endLine: 7, fields: [{ key: 'title', value: 'Release' }, { key: 'owners', value: '- core' }, { key: 'notes', value: 'two words' }] });
  assert.deepEqual(blocks(s).map(b => [b.kind, b.startLine, b.endLine]), [
    ['prose', 8, 17], ['diagram', 18, 21], ['prose', 22, 24], ['diagram', 25, 28],
  ]);
  assert.equal(blocks(s)[0].text, raw.slice(blocks(s)[0].start, blocks(s)[0].end));
  assert.match(blocks(s)[0].text, /<USER_REQUEST>Literal<\/USER_REQUEST>/);
  assert.equal(blocks(s)[1].source, ['flowchart LR', 'A --> B'].join(eol));
  assert.equal(raw.slice(blocks(s)[3].start, blocks(s)[3].end), ['```mermaid', 'sequenceDiagram', 'A->>B: done', '```'].join(eol));
});

test('no frontmatter unless it is leading and closed; ordinary fences mask nested examples', async () => {
  const raw = ['---', 'not a closed frontmatter block', '> ```mermaid', '> fake', '> ```', '~~~text', '```mermaid', 'still text', '```', '~~~', '```mermaid', 'graph TD', 'A --> B', ''].join('\n');
  const { s } = await setup(raw);
  assert.equal(s.file.content.document.frontmatter, null);
  assert.deepEqual(blocks(s).map(b => [b.kind, b.startLine, b.endLine]), [['prose', 1, 10], ['diagram', 11, 13]]);
});

test('publish three production diagrams and three additional supported types as static, theme-keyed SVGs', async () => {
  const { s, h, palette, writes } = await setup();
  const sources = [flow, '%% comment\nsequenceDiagram\nDev->>Review: 中文 message\nReview-->>Dev: Done',
    'stateDiagram-v2\n[*] --> Review\nReview --> [*]', 'classDiagram\nclass A\nclass B\nA <|-- B',
    'erDiagram\nA ||--o{ B : has', 'xychart-beta\nx-axis [Jan, Feb]\ny-axis 0 --> 10\nbar [5, 8]'];
  const render = () => Promise.all(sources.map(source => s.graphic({ source }, h)));
  const first = await render();
  assert.equal(writes.length, 6);
  palette(light);
  const second = await render();
  assert.equal(writes.length, 12);
  for (const [i, lightAsset] of second.entries()) {
    for (const [asset, p] of [[first[i], dark], [lightAsset, light]]) {
      assert.equal(asset.status, 'graphic', asset.notice);
      assert.ok(asset.width > 0 && asset.height > 0);
      assert.match(asset.path, /^data\/file-enhance-md\/[a-f0-9]{16}\.svg$/);
      assert.match(asset.svg, /^<svg[^>]+>\n<rect [^>]+ fill="#[0-9a-f]{6}"\/>/);
      assert.ok(asset.svg.includes(`fill="${p.background}"`));
      assert.match(asset.svg, /Noto Sans CJK SC[^}]+sans-serif/);
      assert.doesNotMatch(asset.svg, /@import|var\(|color-mix\(/);
    }
    assert.notEqual(lightAsset.path, first[i].path);
  }
  assert.match(first[1].svg, /中文 message/);
  assert.match(first[0].svg, /Review 审阅/);
  palette(dark);
  assert.deepEqual((await render()).map(a => a.path), first.map(a => a.path));
  assert.equal(writes.length, 12);
  assert.equal((await new FileSession().graphic({ source: flow }, h)).path, first[0].path);
  assert.equal(writes.length, 12, 'new instance also finds the published data file');
  assert.notEqual((await s.graphic({ source: flow + '\n%% new comment' }, h)).path, first[0].path,
    'source changes are included even if they do not change the pixels');
});

test('graphic not exposed before awaited cache write; unsupported syntax, failed writes, and check mode are safe', async () => {
  const env = fake(), { h, fixtures, writes } = env, s = new FileSession();
  env.file.set('/work/notes.md', fence(flow));
  s.tick(h);
  s.open('notes.md', h);
  await env.idle();
  let release;
  fixtures.writer = () => new Promise(resolve => { release = resolve; });
  s.prepareGraphics(h);
  while (!release) await turn();
  assert.equal(s.file.graphics.size, 0);
  release();
  await env.idle();
  fixtures.writer = null;
  assert.equal(s.file.graphics.get(blocks(s)[0].id).status, 'graphic');
  assert.match((await s.graphic({ source: 'pie\n"Yes": 4' }, h)).notice, /Unsupported diagram type/);
  assert.match((await s.graphic({ source: 'flowchart SIDEWAYS\nA --> B' }, h)).notice, /Invalid mermaid header/);
  assert.equal((await s.graphic({ source: 'sequenceDiagram\n!!!' }, h)).status, 'fallback');
  assert.match((await s.graphic({ source: 'flowchart LR\nA --> B[unclosed' }, h)).notice, /Syntax error/);
  assert.match((await s.graphic({ source: 'xychart\nbar [broken, 2]' }, h)).notice, /Syntax error/);
  const chart = await s.graphic({ source: 'xychart-beta\nx-axis [Jan, Feb]\ny-axis 0 --> 10\nbar "Sales" [5, 8]\nline "Trend" [1, 2]' }, h);
  assert.equal(chart.status, 'graphic');
  assert.equal((chart.svg.match(/<path\b[^>]*class="xychart-bar\s/g) ?? []).length, 2, 'both data bars, not the legend');
  assert.match(chart.svg, /<path\b[^>]*class="xychart-line\s/);
  assert.equal((await s.graphic({ source: 'flowchart LR\nA -->|1) Go| B %% (inline note\nB --> C' }, h)).status, 'graphic',
    'edge-label parens and inline comments must not trigger bracket false positives');
  assert.equal((await s.graphic({ source: flow, incomplete: true }, h)).status, 'fallback');
  fixtures.writer = () => { throw new Error('EROFS'); };
  assert.match((await s.graphic({ source: flow.replace('Review', 'Wait') }, h)).notice, /cache unavailable/);
  env.checking(true);
  const before = writes.length;
  const checked = await new FileSession().graphic({ source: flow }, h);
  assert.equal(checked.status, 'graphic');
  assert.equal(writes.length, before);
});

test('named XY chart series keep their original titles in Diagram References', async () => {
  const source = 'xychart-beta\nx-axis [Jan, Feb]\ny-axis 0 --> 10\nbar "Sales" [5, 8]\nline "Trend" [1, 2]';
  const { s, h, idle } = await setup(fence(source));
  s.prepareGraphics(h);
  await idle();
  const block = blocks(s)[0];
  assert.equal(s.file.graphics.get(block.id).status, 'graphic');
  assert.equal(s.reference(block).text, `@notes.md:1-7\n\n${fence(source)}`);
});

test('literal %% in quoted labels is not an inline Mermaid comment', async () => {
  const { s, h } = await setup();
  const asset = await s.graphic({ source: 'flowchart LR\nA["Growth %% forecast"] --> B %% (comment' }, h);
  assert.equal(asset.status, 'graphic', asset.notice);
  assert.match(asset.svg, /<text[^>]*>Growth %% forecast<\/text>/);
});

test('CSS-like diagram labels and their metadata survive static normalization and raster reuse', async () => {
  const { s, h, idle } = await setup(fence('flowchart LR\nA["var(--port)"] --> B["color-mix(in srgb, red, blue)"]'));
  s.prepareGraphics(h);
  await idle();
  const block = blocks(s)[0], preview = s.file.graphics.get(block.id);
  assert.equal(preview.status, 'graphic', preview.notice);
  assert.match(preview.svg, /<text[^>]*fill="#[0-9a-f]{6}"[^>]*>var\(--port\)<\/text>/);
  assert.match(preview.svg, /<text[^>]*>color-mix\(in srgb, red, blue\)<\/text>/);
  assert.match(preview.svg, /data-label="var\(--port\)"/);
  // A new overlay can retrieve the static seed even if its raw LRU has evicted
  // the layout. The CSS check must not mistake the literal text for live CSS.
  const lb = new LightboxSession(new DiagramAssets(() => assert.fail('already-laid-out seed should be reused')));
  const seed = s.lightboxSeed(block);
  assert.deepEqual(lb.prepare(block, seed, h), seed);
  await idle();
  const upgraded = lb.prepare(block, seed, h);
  assert.notEqual(upgraded.path, seed.path);
  assert.match(upgraded.svg, /<text[^>]*>var\(--port\)<\/text>/);
});

test('separate copies reuse Mermaid layout for another raster density', async () => {
  const { h } = fake();
  let layouts = 0;
  const shared = new DiagramAssets((...args) => { layouts++; return renderMermaidSVG(...args); });
  const preview = await new FileSession(null, shared).graphic({ source: flow }, h);
  const lightbox = await new FileSession(null, shared).graphic({ source: flow }, h, 2.5);
  const rasterSize = svg => {
    const [, width, height] = /^<svg\b[^>]*\bwidth="(\d+)" height="(\d+)"/.exec(svg);
    return { width: Number(width), height: Number(height) };
  };
  assert.equal(layouts, 1, 'flowchart ELK runs once across both copies');
  assert.notEqual(preview.path, lightbox.path);
  assert.equal(preview.width, lightbox.width);
  assert.equal(preview.height, lightbox.height);
  const unscale = svg => svg.replace(/^<svg\b[^>]*>/, tag => tag.replace(/\b(?:width|height)="\d+"/g, ''));
  assert.equal(unscale(preview.svg), unscale(lightbox.svg));
  const large = rasterSize(lightbox.svg);
  assert.ok(large.width > rasterSize(preview.svg).width);
  assert.ok(Math.max(large.width, large.height) <= 2400 && large.width * large.height <= 3_000_000);
});

test('Lightbox first paint is the Preview asset and a delayed higher-density write does not hide it', async () => {
  const env = fake(), { h, fixtures, file } = env;
  const shared = new DiagramAssets(), panel = new FileSession(null, shared), overlay = new LightboxSession(shared);
  file.set('/work/notes.md', fence(flow));
  panel.tick(h);
  panel.open('notes.md', h);
  await env.idle();
  panel.prepareGraphics(h);
  await env.idle();
  const block = blocks(panel)[0];
  const seed = JSON.parse(JSON.stringify(panel.lightboxSeed(block)));
  assert.equal(seed.path, panel.file.graphics.get(block.id).path);
  let finishWrite;
  fixtures.writer = () => new Promise(resolve => { finishWrite = resolve; });
  assert.deepEqual(overlay.prepare(block, seed, h), seed, 'synchronous first frame');
  while (!finishWrite) await turn();
  assert.deepEqual(overlay.prepare(block, seed, h), seed, 'still visible while writing');
  finishWrite();
  await env.idle();
  const upgraded = overlay.prepare(block, seed, h);
  assert.notEqual(upgraded.path, seed.path);
  assert.ok(env.cache.has(upgraded.path), 'upgrade is visible only after publish');
  fixtures.writer = null;
  env.palette(light);
  assert.equal(overlay.prepare(block, seed, h), null, 'never paint a stale palette');
  await env.idle();
  assert.notEqual(overlay.prepare(block, seed, h).palette, seed.palette);
});

test('Preview zoom restores its saved percentage, adjusts, clamps to 75–200% and resets to 100%', () => {
  const s = new FileSession();
  assert.equal(s.previewZoom, 100);
  assert.equal(s.zoomPreview('in'), 115);
  assert.equal(s.zoomPreview('out'), 100);
  assert.equal(s.zoomPreview('scale', 1.5), 150);
  assert.equal(s.zoomPreview('in'), 160);
  assert.equal(new FileSession(String(s.previewZoom)).previewZoom, 160);
  assert.equal(s.zoomPreview('scale', 20), 200);
  assert.equal(s.zoomPreview('scale', 0.01), 75);
  assert.equal(s.zoomPreview('out'), 75);
  assert.equal(s.zoomPreview('scale', NaN), 75);
  assert.equal(s.zoomPreview('reset'), 100);
  assert.equal(new FileSession('not a percentage').previewZoom, 100);
  assert.equal(new FileSession('300').previewZoom, 200);
});

test('Lightbox Fit adapts to the viewport; manual zoom has independent 25–500% limits and a 100% reset', () => {
  const panel = new FileSession('130'), lb = new LightboxSession();
  const diagram = { width: 400, height: 200 };
  const wide = { width: 824, height: 600 }, narrow = { width: 424, height: 230 };
  assert.equal(lb.percent(diagram, wide), 200);
  assert.equal(lb.percent(diagram, narrow), 100);
  assert.equal(lb.setZoom('in', diagram, wide), 225);
  assert.equal(lb.percent(diagram, narrow), 225, 'manual zoom survives resize');
  assert.equal(lb.setZoom('scale', diagram, narrow, 3), 500);
  assert.equal(lb.setZoom('out', diagram, narrow), 475);
  assert.equal(lb.setZoom('scale', diagram, narrow, 0.05), 25);
  assert.equal(lb.setZoom('reset', diagram, wide), 100);
  assert.equal(lb.percent(diagram, wide), 100);
  assert.equal(lb.setZoom('fit', diagram, wide), null);
  assert.equal(lb.percent(diagram, wide), 200);
  assert.equal(panel.previewZoom, 130);
});

test('very wide diagrams fit uncropped and ease into the manual zoom range', () => {
  const lb = new LightboxSession(), asset = { width: 7125, height: 78 }, viewport = { width: 680, height: 457 };
  const fit = lb.percent(asset, viewport), geometry = lb.transform(asset, viewport);
  assert.ok(fit > 0 && fit < 25);
  assert.ok(geometry.x >= 12 && geometry.x + geometry.width <= viewport.width - 12);
  lb.setZoom('out', asset, viewport);
  assert.equal(lb.percent(asset, viewport), fit, 'zoom out at a small Fit must not snap up to 25%');
  const anchor = { x: 250, y: 200 };
  const sourceX = (anchor.x - geometry.x) / geometry.width;
  lb.setZoom('scale', asset, viewport, 1.1, anchor);
  const scaled = lb.transform(asset, viewport);
  assert.ok(Math.abs((anchor.x - scaled.x) / scaled.width - sourceX) < 1e-12);
  assert.ok(lb.percent(asset, viewport) < 25 && lb.percent(asset, viewport) > fit);
  lb.setZoom('out', asset, viewport);
  assert.equal(lb.percent(asset, viewport), fit);
  lb.setZoom('in', asset, viewport);
  assert.ok(lb.percent(asset, viewport) > fit && lb.percent(asset, viewport) < 25);
  for (let i = 0; i < 5; i++) lb.setZoom('in', asset, viewport);
  assert.ok(lb.percent(asset, viewport) >= 25);
  lb.setZoom('scale', asset, viewport, 0.01);
  assert.equal(lb.percent(asset, viewport), 25, 'manual zoom is clamped at 25%');
  lb.setZoom('fit', asset, viewport);
  assert.deepEqual(lb.transform(asset, viewport), geometry);
});

test('floating diagram window starts at a comfortable size and clamps a saved size to the viewport', () => {
  const lb = new LightboxSession();
  const desktop = { width: 1200, height: 900 };
  lb.sizeWindow(desktop);
  assert.deepEqual(lb.windowSize, { width: 680, height: 500 });
  lb.sizeWindow(desktop, { width: 5000, height: 30 });
  assert.deepEqual(lb.windowSize, { width: 1104, height: 240 });
  lb.sizeWindow({ width: 300, height: 200 });
  assert.deepEqual(lb.windowSize, { width: 276, height: 184 }, 'small viewports take precedence over the nominal minimum');
  lb.sizeWindow(desktop, { width: NaN, height: 'invalid' });
  assert.deepEqual(lb.windowSize, { width: 680, height: 500 });
});

test('corner and edge drags resize only the intended axes and stay within window bounds', () => {
  const lb = new LightboxSession(), desktop = { width: 1000, height: 800 };
  lb.sizeWindow(desktop);
  const from = { x: 640, y: 450 };
  lb.startResize('right', from);
  lb.moveResize({ x: 1050, y: 850 }, desktop);
  assert.deepEqual(lb.finishResize(), { width: 920, height: 500 });
  lb.startResize('bottom', from);
  lb.moveResize({ x: 1, y: 1 }, desktop);
  assert.deepEqual(lb.finishResize(), { width: 920, height: 240 });
  lb.startResize('corner', from);
  lb.moveResize({ x: 20, y: 1200 }, desktop);
  assert.deepEqual(lb.finishResize(), { width: 340, height: 736 });
  assert.equal(lb.moveResize(from, desktop), false, 'mouse-up ends resizing');
  lb.startResize('corner', from);
  assert.equal(lb.finishResize(), null, 'clicking a grip does not persist a size');
});

test('Fit adapts and stays centered when the window is resized', () => {
  const lb = new LightboxSession(), desktop = { width: 1400, height: 1000 }, asset = { width: 500, height: 300 };
  lb.sizeWindow(desktop);
  const canvas = () => ({ width: lb.windowSize.width, height: lb.windowSize.height - 43 });
  assert.equal(lb.percent(asset, canvas()), 131);
  lb.startResize('corner', { x: 650, y: 470 });
  lb.moveResize({ x: 850, y: 590 }, desktop);
  assert.equal(lb.percent(asset, canvas()), 171);
  const after = lb.transform(asset, canvas());
  assert.equal(after.x + after.width / 2, canvas().width / 2);
  assert.equal(after.y + after.height / 2, canvas().height / 2);
  lb.setZoom('reset', asset, canvas());
  lb.moveResize({ x: 930, y: 665 }, desktop);
  assert.equal(lb.percent(asset, canvas()), 100, 'a manual zoom does not switch back to Fit');
});

test('Lightbox drag moves both axes, pointer zoom preserves the point, and Fit/100% recenter', () => {
  const lb = new LightboxSession(), asset = { width: 400, height: 200 }, viewport = { width: 824, height: 624 };
  const transform = () => lb.transform(asset, viewport);
  assert.deepEqual(transform(), { x: 12, y: 112, width: 800, height: 400 });
  lb.startDrag({ x: 100, y: 250 });
  assert.equal(lb.moveDrag({ x: 167, y: 213 }, true), true);
  assert.deepEqual(transform(), { x: 79, y: 75, width: 800, height: 400 });
  assert.equal(lb.moveDrag({ x: 200, y: 190 }, false), true, 'a lost release ends drag');
  assert.equal(lb.moveDrag({ x: 205, y: 195 }, true), false);
  assert.deepEqual(transform(), { x: 79, y: 75, width: 800, height: 400 });
  const anchor = { x: 480, y: 330 };
  const underCursor = () => {
    const r = transform();
    return [(anchor.x - r.x) / r.width, (anchor.y - r.y) / r.height];
  };
  const before = underCursor();
  for (const multiplier of [1.5, 10, 0.6, 0.01]) {
    lb.setZoom('scale', asset, viewport, multiplier, anchor);
    underCursor().forEach((coordinate, i) => assert.ok(Math.abs(coordinate - before[i]) < 1e-10));
  }
  lb.setZoom('reset', asset, viewport);
  assert.deepEqual(transform(), { x: 212, y: 212, width: 400, height: 200 });
  lb.setZoom('fit', asset, viewport);
  assert.deepEqual(transform(), { x: 12, y: 112, width: 800, height: 400 });
});

test('syncLocation handles reactive space/cwd switches without poll querying location', async () => {
  const env = fake(), s = new FileSession();
  let locationReads = 0;
  const counted = { ...env.h, location: () => { locationReads++; return env.h.location(); } };
  assert.equal(s.syncLocation(counted), true);
  assert.equal(locationReads, 1);
  await env.idle();
  const afterSync = locationReads;
  s.poll(counted);
  assert.equal(locationReads, afterSync, 'poll must not poll live location');
  assert.equal(s.syncLocation(counted), false);
  env.move({ cwd: '/other', on: null, space: 'local' });
  assert.equal(s.syncLocation(counted), true);
  await env.idle();
});

test('space switches clear the Filter query immediately but reset the retained field only after render', async () => {
  const env = fake(), s = new FileSession(), { h } = env;
  let input = 'old query';
  const queued = [], events = [];
  const reset = task => { events.push([task, 'reset', 'blur', 'notify']); input = ''; };
  s.syncLocation(h);
  s.setFilter(input, h);
  env.move({ cwd: '/other', on: null, space: 'local' });
  assert.equal(s.syncLocation(h), true);
  s.deferFilterReset(() => input, callback => queued.push(callback), reset);
  assert.equal(s.context.query, '', 'the next render already shows the tree');
  assert.equal(input, 'old query', 'no retained-field mutation in render');
  assert.deepEqual(events, []);
  queued.shift()('task');
  assert.equal(input, '');
  assert.deepEqual(events, [['task', 'reset', 'blur', 'notify']]);

  input = 'old again';
  s.setFilter(input, h);
  env.move({ cwd: '/work', on: null, space: 'another' });
  s.syncLocation(h);
  s.deferFilterReset(() => input, callback => queued.push(callback), reset);
  input = 'fresh search';
  s.setFilter(input, h);
  queued.shift()('later task');
  assert.equal(input, 'fresh search', 'do not overwrite input typed before the deferred cleanup');
  assert.equal(s.context.query, 'fresh search');
  assert.equal(events.length, 1);
  await env.idle();
});

test('an open Preview changes palettes immediately and never reuses a different theme’s visible graphic', async () => {
  const { s, h, palette, idle, writes } = await setup(fence(flow));
  const id = blocks(s)[0].id;
  s.prepareGraphics(h); await idle();
  const darkPath = s.file.graphics.get(id).path;
  palette(light);
  s.prepareGraphics(h);
  assert.equal(s.file.graphics.has(id), false, 'old palette is no longer mounted');
  await idle();
  assert.notEqual(s.file.graphics.get(id).path, darkPath);
  palette(dark);
  s.prepareGraphics(h); await idle();
  assert.equal(s.file.graphics.get(id).path, darkPath);
  assert.equal(writes.length, 2);
});

test('Preview References preserve original Markdown and anchor the popup; plain text fallback is useful', async () => {
  const raw = `---\r\ntitle: A\r\n---\r\n# Head\r\n😀 Here is **strong** and [a link](https://example.org).\r\n- A list item\r\n\r\n${fence(flow)}\r\n\r\nTrailing text`;
  const { s, h, actions } = await setup(raw, 'docs/guide.md');
  const [p, diagram, tail] = blocks(s);
  const start = p.text.indexOf('**'), end = p.text.indexOf(' item') + ' item'.length;
  const position = { x: 120, y: 62 };
  const popup = s.selectPreview(s.file, p, { text: 'strong and a link.\nA list item', range: { start, end }, position }, h);
  assert.deepEqual(popup.position, position);
  assert.equal(popup.reference.text, '@docs/guide.md:5-6\n\n> **strong** and [a link](https://example.org).\n> - A list item');
  assert.equal(s.reference().text, popup.reference.text);
  s.dispatch(h, 'insert');
  assert.deepEqual(actions, [['clipboard', popup.reference.text], ['terminal.paste']]);
  s.selectPreview(s.file, tail, { text: 'Trailing text' }, h);
  assert.equal(s.reference().text, '@docs/guide.md:13\n\n> Trailing text');
  s.selectPreview(s.file, p, { text: 'a link. A list item' }, h);
  assert.equal(s.reference().text, '@docs/guide.md:4-7\n\n> a link. A list item');
  assert.equal(s.reference(diagram).text, `@docs/guide.md:8-11\n\n${fence(flow)}`);
  s.selectPreview(s.file, p, null, h);
  assert.equal(s.reference().text, '@docs/guide.md');
});

test('Source View UTF-16 ranges map to original CRLF and trailing line boundaries, and use safe fences', async () => {
  const { s, h } = await setup('zero\r\n😀 let x = `hi`;\r\n```in selection\r\nlast\r\n', 'src/demo.ts');
  assert.equal(s.file.mode, 'source');
  const value = s.file.content.editorText;
  const start = value.indexOf('😀') + 3, end = value.indexOf('last');
  s.selectSource({ start: end, end: start }, h);
  assert.equal(s.reference().text, '@src/demo.ts:2-3\n\n````ts\nlet x = `hi`;\r\n```in selection\r\n````');
  s.selectSource({ start, end: start }, h);
  assert.equal(s.reference().text, '@src/demo.ts');
});

test('long passages remain intact; copies, no-terminal fallback, and failed paste toast without sending Enter', async () => {
  const text = Array.from({ length: 205 }, (_, i) => `line ${i + 1}`).join('\n');
  const { s, h, actions, terminal } = await setup(text, 'long.txt');
  s.selectSource({ start: 0, end: text.length }, h);
  const expected = '@long.txt:1-205\n\n```txt\n' + text + '\n```';
  s.dispatch(h, 'insert');
  assert.deepEqual(actions.splice(0), [['clipboard', expected], ['terminal.paste'], ['toast', 'Long Reference', '205 lines · full Reference preserved']]);
  s.dispatch(h, 'copy');
  assert.deepEqual(actions.splice(0), [['clipboard', expected], ['toast', 'Reference copied', '205 lines · full Reference preserved']]);
  terminal(null);
  s.dispatch(h, 'insert');
  assert.deepEqual(actions.splice(0), [['clipboard', expected], ['toast', 'Reference copied', 'No active terminal. 205 lines · full Reference preserved']]);
  terminal('t9');
  h.paste = () => { throw new Error('pane closed'); };
  s.dispatch(h, 'insert');
  assert.deepEqual(actions.splice(0), [['clipboard', expected], ['toast', 'Reference copied', 'Could not paste into the terminal. 205 lines · full Reference preserved']]);
});

test('Filter searches the whole workspace, sorts and caps matches, shares Git marks, and restores the tree', async () => {
  const env = fake(), { h, fixtures, commands } = env, s = new FileSession();
  fixtures.folders.set('/work', dir(['d', 'docs'], ['d', 'src'], ['f', 'README.md']));
  fixtures.folders.set('/work/docs', dir(['d', 'nested'], ['f', 'overview.md']));
  fixtures.folders.set('/work/docs/nested', dir(['f', 'some.md']));
  fixtures.paths = ['.git/review doc.md', 'README.md', ...Array.from({ length: 130 }, (_, i) => `docs/deeper/review-${129 - i}.md`), 'docs/deeper/review-1.md'];
  fixtures.marks = zero(['?? docs/deeper/review-0.md', ' M docs/deeper/review-1.md', ' D docs/deeper/review-2.md', 'AA docs/deeper/review-3.md']);
  s.tick(h); await env.idle();
  assert.equal(commands.filter(c => c.command === 'sh').length, 1);
  s.toggleFolder('docs', h); await env.idle();
  s.toggleFolder('docs/nested', h); await env.idle();
  const tree = s.browser().rows;
  s.setFilter('REV  dOcS', h); await env.idle();
  const rows = s.browser().rows;
  assert.equal(rows.length, 100);
  assert.deepEqual(rows.slice(0, 5).map(({ path, mark }) => [path, mark]), [
    ['docs/deeper/review-0.md', 'A'], ['docs/deeper/review-1.md', 'M'], ['docs/deeper/review-2.md', 'D'],
    ['docs/deeper/review-3.md', 'U'], ['docs/deeper/review-4.md', undefined],
  ]);
  const { args, opts } = commands.find(c => c.args.includes('ls-files'));
  assert.ok(args.includes('--exclude-standard') && args.includes('--cached') && args.includes('--others') && args.includes('-z'));
  assert.deepEqual(opts, { cwd: '/work', on: null });
  s.setFilter('deeper 129', h);
  assert.deepEqual(s.browser().rows.map(r => r.path), ['docs/deeper/review-129.md']);
  s.setFilter('', h);
  assert.deepEqual(s.browser().rows, tree);
  assert.equal(commands.filter(c => c.args.includes('ls-files')).length, 1);
});

test('Remote fallback runs pruned find and file reads on the active machine without a local watch', async () => {
  const env = fake({ git: false, watching: true, location: { cwd: '/work', on: 'ssh-box', space: 'ssh-box/one' } });
  const { h, commands, reads, fixtures, file } = env, s = new FileSession();
  fixtures.paths = ['deep/Notes.md', 'index.txt', 'more/FILE with space.md'];
  file.set('/work/deep/Notes.md', '# Remote');
  s.tick(h);
  s.setFilter('NOTES deep', h);
  await env.idle();
  assert.deepEqual(s.browser().rows.map(r => r.path), ['deep/Notes.md']);
  const find = commands.find(c => c.command === 'find');
  assert.deepEqual(find.opts, { cwd: '/work', on: 'ssh-box' });
  for (const flag of ['-prune', '-print0', '.git', 'node_modules', 'build']) assert.ok(find.args.includes(flag));
  assert.ok(commands.every(c => c.opts.on === 'ssh-box'));
  assert.equal(env.watch, undefined);
  s.open('deep/Notes.md', h);
  await env.idle();
  assert.deepEqual(reads, [{ path: '/work/deep/Notes.md', opts: { on: 'ssh-box' } }]);
  assert.equal(s.file.content.text, '# Remote');
});

test('a pending index response cannot leak across locations; expanded folders and last file are keyed by space and cwd', async () => {
  const env = fake(), { h, fixtures, file } = env, s = new FileSession();
  fixtures.folders.set('/work', dir(['d', 'docs']));
  fixtures.folders.set('/work/docs', dir(['f', 'notes.md']));
  file.set('/work/docs/notes.md', '# Local');
  s.tick(h); await env.idle();
  s.toggleFolder('docs', h); await env.idle();
  s.open('docs/notes.md', h); await env.idle();
  let release;
  fixtures.list = () => new Promise(resolve => { release = resolve; });
  s.setFilter('stale', h);
  while (!release) await turn();
  env.move({ cwd: '/work', on: null, space: 'other' });
  s.tick(h);
  release(result('stale.md\0'));
  await env.idle();
  assert.equal(s.file, null);
  assert.equal(s.browser().rows[0].open, false);
  env.move({ cwd: '/different', on: null, space: 'local' });
  s.tick(h); await env.idle();
  assert.equal(s.file, null);
  env.move({ cwd: '/work', on: null, space: 'local' });
  s.tick(h); await env.idle();
  assert.equal(s.file.content.text, '# Local');
  assert.deepEqual(s.browser().rows.map(row => row.path), ['docs', 'docs/notes.md']);
});

test('tree remains bounded, and the shared repoStatus.v2 cache deduplicates concurrent scans', async () => {
  const env = fake(), { h, fixtures, commands } = env, s = new FileSession(), another = new FileSession();
  fixtures.folders.set('/work', dir(...Array.from({ length: 14 }, (_, i) => ['d', `d${i}`])));
  for (let i = 0; i < 14; i++) fixtures.folders.set(`/work/d${i}`, dir(...Array.from({ length: 501 }, (_, j) => ['f', `f${j}`])));
  s.tick(h); another.tick(h); await env.idle();
  assert.equal(commands.filter(c => c.args.includes('status')).length, 1);
  s.toggleFolder('d0', h); await env.idle();
  assert.equal(s.browser().rows.filter(r => r.depth === 1).length, 500);
  for (let i = 1; i < 14; i++) s.toggleFolder(`d${i}`, h);
  await env.idle();
  assert.equal(s.browser().rows.length, 5000);
  assert.equal(s.browser().limited, true);
});

test('folder watch reloads an idle Preview and regenerates only changed Diagram graphics', async () => {
  const env = fake({ watching: true }), { h, file, writes } = env, s = new FileSession();
  const stay = fence('sequenceDiagram\nA->>B: Hello');
  file.set('/work/n.md', `# Initial\n\n${fence(flow)}\n\n${stay}`);
  s.tick(h); s.open('n.md', h); await env.idle();
  s.prepareGraphics(h); await env.idle();
  const diagrams = () => blocks(s).filter(b => b.kind === 'diagram');
  const original = diagrams().map(b => s.file.graphics.get(b.id).path);
  assert.equal(writes.length, 2);
  file.set('/work/n.md', `# Changed\n\n${fence(flow.replace('English', 'New'))}\n\n${stay}`);
  env.watch.resolve(['/work/n.md']);
  await env.idle();
  assert.match(blocks(s)[0].text, /Changed/);
  s.prepareGraphics(h); await env.idle();
  const next = diagrams().map(b => s.file.graphics.get(b.id).path);
  assert.notEqual(next[0], original[0]);
  assert.equal(next[1], original[1]);
  assert.equal(writes.length, 3);
  s.close();
  assert.equal(env.watch.cancelled, true);
});

test('source/preview defer the latest disk snapshot while selected and flush immediately after clear', async () => {
  const { s, h, file, advance, idle, active } = await setup('Original **word**');
  const original = s.file.content;
  const block = blocks(s)[0];
  s.holdSelection(true, h);
  file.set('/work/notes.md', 'Interim');
  advance(10_001); s.tick(h); await idle();
  assert.equal(s.file.content, original, 'in-progress drag is protected');
  s.selectPreview(s.file, block, { text: 'word', range: { start: 9, end: 17 } }, h);
  s.holdSelection(false, h);
  assert.equal(s.file.content, original, 'settled selection is protected');
  file.set('/work/notes.md', 'Latest');
  advance(10_001); s.tick(h); await idle();
  assert.equal(s.file.content, original);
  s.selectPreview(s.file, block, null, h);
  assert.equal(s.file.content.text, 'Latest');
  s.toggleView(h);
  s.selectSource({ start: 0, end: 6 }, h);
  active(false);
  file.set('/work/notes.md', 'Changed while inactive');
  advance(15_000); s.tick(h); await idle();
  assert.equal(s.file.content.text, 'Latest');
  active(true); s.tick(h); await idle();
  assert.equal(s.file.content.text, 'Latest');
  assert.match(s.reference().text, /Latest/);
  s.selectSource({ start: 0, end: 0 }, h);
  assert.equal(s.file.content.text, 'Changed while inactive');
});

test('watch publication samples a Source View keyboard selection even before the next poll', async () => {
  const env = fake({ watching: true }), { h, file } = env, s = new FileSession();
  file.set('/work/src.ts', 'const original = true;');
  s.tick(h); s.open('src.ts', h); await env.idle();
  h.sourceSelection = () => ({ start: 6, end: 14 });
  file.set('/work/src.ts', 'const changed = true;');
  env.watch.resolve(['/work/src.ts']);
  await env.idle();
  assert.equal(s.file.content.text, 'const original = true;');
  assert.equal(s.reference().text, '@src.ts:1\n\n```ts\noriginal\n```');
  s.tick(h, { start: 14, end: 14 });
  assert.equal(s.file.content.text, 'const changed = true;');
  s.close();
});

test('read-only failure states, truncation, and file removal/reappearance are safe', async () => {
  const { s, h, file, advance, idle, writes } = await setup();
  assert.match(s.file.content.error, /no longer available/);
  file.set('/work/notes.md', 'binary\0data');
  advance(10_001); s.tick(h); await idle();
  assert.match(s.file.content.error, /Binary file/);
  file.set('/work/notes.md', new Error('read limit'));
  advance(10_001); s.tick(h); await idle();
  assert.match(s.file.content.error, /too large/);
  file.set('/work/notes.md', 'A'.repeat(399_999) + '😀e');
  advance(10_001); s.tick(h); await idle();
  assert.equal(s.file.content.truncated, true);
  assert.equal(s.file.content.text.length, 399_999);
  assert.equal(writes.length, 0);
});
