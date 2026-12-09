import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as turn } from 'node:timers/promises';
import { createHash } from 'crypto';
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { tmpdir } from 'node:os';
import * as nodeModule from 'node:module';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { ImageAssets, isImage, isRaster } from '../mods/file-enhance-md/core/image-assets.js';
import { FileSession } from '../mods/file-enhance-md/core/session.js';
import { arrowDirection, LIGHTBOX_HEADER, LightboxSession } from '../mods/file-enhance-md/core/lightbox.js';
import { imageBackdropPreference } from '../mods/file-enhance-md/core/image-backdrop.js';
import { storedPreference } from '../mods/file-enhance-md/core/preferences.js';
import { ViewportZoom } from '../mods/file-enhance-md/core/zoom.js';
import { parseDocument } from '../mods/file-enhance-md/core/document.js';
import { inlineImageLayout } from '../mods/file-enhance-md/core/inline-images.js';
import { imageHost } from '../mods/file-enhance-md/image-host.js';
import { listDirectory, searchIndex } from '../mods/file-enhance-md/core/workspace.js';
import { DiagramAssets, diagramPalette } from '../mods/file-enhance-md/core/diagrams.js';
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
  const { adapter: image, ...imageState } = fakeImageIO();
  const h = {
    image, scans: new Map(), now: () => time, checking: () => checking, theme: () => palette, dark: () => palette === dark,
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
  return { h, ...imageState, commands, reads, writes, file, cache, fixtures, actions, get watch() { return watch; }, get changes() { return changeCount; },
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
const blocks = s => s.activeFile().document.blocks;

for (const eol of ['\n', '\r\n', '\r']) test(`frontmatter, fence segmentation and exact ranges (${JSON.stringify(eol)})`, async () => {
  const raw = ['\uFEFF---', 'title: Release', 'owners:', '  - core', 'notes: >-', '  two words', '...', '',
    '# Release', '<USER_REQUEST>Literal</USER_REQUEST>', '', '````markdown', '```mermaid', 'gantt', '```', '````',
    '', ' ~~~Mermaid', 'flowchart LR', 'A --> B', '   ~~~~~', '', 'Detail', '', '```mermaid', 'sequenceDiagram', 'A->>B: done', '```'].join(eol);
  const { s } = await setup(raw, 'RELEASE.MARKDOWN');
  assert.equal(s.activeFile().mode, 'preview');
  assert.deepEqual(s.activeFile().document.frontmatter, { start: 0, end: raw.indexOf(eol + '# Release'),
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
  assert.equal(s.activeFile().document.frontmatter, null);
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
  assert.equal(s.diagramCard(blocks(s)[0]).asset, null);
  release();
  await env.idle();
  fixtures.writer = null;
  assert.equal(s.diagramCard(blocks(s)[0]).asset.status, 'graphic');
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
  assert.equal(s.diagramCard(block).asset.status, 'graphic');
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
  const block = blocks(s)[0], preview = s.diagramCard(block).asset;
  assert.equal(preview.status, 'graphic', preview.notice);
  assert.match(preview.svg, /<text[^>]*fill="#[0-9a-f]{6}"[^>]*>var\(--port\)<\/text>/);
  assert.match(preview.svg, /<text[^>]*>color-mix\(in srgb, red, blue\)<\/text>/);
  assert.match(preview.svg, /data-label="var\(--port\)"/);
  // A new Lightbox can retrieve the static seed even if its raw LRU has evicted
  // the layout. The CSS check must not mistake the literal text for live CSS.
  const seed = s.diagramViewer(block).previewAsset;
  const lb = new LightboxSession({ source: block.source, path: 'diagram.md', startLine: block.startLine,
    endLine: block.endLine, previewAsset: seed },
    { assets: new DiagramAssets(() => assert.fail('already-laid-out seed should be reused')) });
  lb.prepare(h);
  assert.deepEqual(lb.view(h).asset, seed);
  await idle();
  const upgraded = lb.view(h).asset;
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
  const shared = new DiagramAssets(), panel = new FileSession(null, shared);
  file.set('/work/notes.md', fence(flow));
  panel.tick(h);
  panel.open('notes.md', h);
  await env.idle();
  panel.prepareGraphics(h);
  await env.idle();
  const block = blocks(panel)[0];
  const options = JSON.parse(JSON.stringify(panel.diagramViewer(block)));
  const seed = options.previewAsset;
  assert.equal(seed.path, panel.diagramCard(block).asset.path);
  const overlay = new LightboxSession(options, { assets: shared });
  let finishWrite;
  fixtures.writer = () => new Promise(resolve => { finishWrite = resolve; });
  overlay.prepare(h);
  const first = overlay.view(h);
  assert.deepEqual(first.asset, seed, 'synchronous first frame');
  assert.equal(first.title, 'Flowchart');
  assert.equal(first.subtitle, `notes.md:${block.startLine}–${block.endLine}`);
  assert.equal(first.showBackdrop, false);
  assert.equal(first.navigation, null);
  while (!finishWrite) await turn();
  assert.deepEqual(overlay.view(h).asset, seed, 'still visible while writing');
  finishWrite();
  await env.idle();
  const upgraded = overlay.view(h);
  assert.notEqual(upgraded.asset.path, seed.path);
  assert.deepEqual(upgraded.previewAsset, seed);
  assert.ok(env.cache.has(upgraded.asset.path), 'upgrade is visible only after publish');
  fixtures.writer = null;
  env.palette(light);
  overlay.prepare(h);
  assert.equal(overlay.view(h).ready, false, 'never paint a stale palette');
  await env.idle();
  assert.notEqual(overlay.view(h).asset.palette, seed.palette);
});

const seededDiagram = h => new LightboxSession({ source: flow, path: 'diagram.md', startLine: 1, endLine: 4,
  previewAsset: { status: 'graphic', path: 'data/file-enhance-md/0123456789abcdef.svg', width: 500, height: 300,
    palette: JSON.stringify(diagramPalette(h.theme(), h.dark())) } });

test('view never prepares a Diagram and its snapshot is detached from the session', async () => {
  const { h, idle, palette, checking } = fake(), lb = seededDiagram(h);
  const spawn = h.spawn;
  h.spawn = () => assert.fail('view and check-mode prepare must not schedule work');
  assert.equal(lb.view(h).ready, false);
  checking(true);
  lb.prepare(h);
  assert.equal(lb.view(h).ready, false);
  checking(false);
  h.spawn = spawn;
  lb.prepare(h);
  const snapshot = lb.view(h), expected = structuredClone(snapshot);
  assert.equal(expected.ready, true);
  snapshot.windowSize.width = 1;
  snapshot.canvasViewport.height = 1;
  snapshot.frame.x = -1000;
  snapshot.asset.width = 1;
  snapshot.previewAsset.path = 'missing.svg';
  assert.deepEqual(lb.view(h), expected);
  await idle();
  palette(light);
  h.spawn = () => assert.fail('view must not schedule a palette update');
  assert.deepEqual(lb.view(h), expected, 'only prepare reconciles a palette change');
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

test('ViewportZoom Fit adapts to the viewport; manual zoom has independent 25–500% limits and a 100% reset', () => {
  const panel = new FileSession('130'), zoom = new ViewportZoom();
  const diagram = { width: 400, height: 200 };
  const wide = { width: 824, height: 600 }, narrow = { width: 424, height: 230 };
  assert.equal(zoom.percent(diagram, wide), 200);
  assert.equal(zoom.percent(diagram, narrow), 100);
  assert.equal(zoom.isFit, true);
  assert.equal(zoom.change('in', diagram, wide), true);
  assert.equal(zoom.percent(diagram, wide), 225);
  assert.equal(zoom.isFit, false);
  assert.equal(zoom.percent(diagram, narrow), 225, 'manual zoom survives resize');
  assert.equal(zoom.change('scale', diagram, narrow, 3), true);
  assert.equal(zoom.percent(diagram, narrow), 500);
  assert.equal(zoom.change('in', diagram, narrow), false, 'clamped endpoint reports no change');
  assert.equal(zoom.change('out', diagram, narrow), true);
  assert.equal(zoom.percent(diagram, narrow), 475);
  assert.equal(zoom.change('scale', diagram, narrow, 0.05), true);
  assert.equal(zoom.percent(diagram, narrow), 25);
  assert.equal(zoom.change('reset', diagram, wide), true);
  assert.equal(zoom.percent(diagram, wide), 100);
  assert.equal(zoom.change('fit', diagram, wide), true);
  assert.equal(zoom.isFit, true);
  assert.equal(zoom.percent(diagram, wide), 200);
  assert.equal(panel.previewZoom, 130);
});

test('very wide assets fit uncropped and ease smoothly into the manual zoom range', () => {
  const zoom = new ViewportZoom(), asset = { width: 7125, height: 78 }, viewport = { width: 680, height: 457 };
  const fit = zoom.percent(asset, viewport), geometry = zoom.transform(asset, viewport);
  assert.ok(fit > 0 && fit < 25);
  assert.ok(geometry.x >= 12 && geometry.x + geometry.width <= viewport.width - 12);
  assert.equal(zoom.change('out', asset, viewport), false, 'zoom out at a small Fit must not snap up to 25%');
  assert.equal(zoom.percent(asset, viewport), fit);
  const anchor = { x: 250, y: 200 };
  const sourceX = (anchor.x - geometry.x) / geometry.width;
  assert.equal(zoom.change('scale', asset, viewport, 1.1, anchor), true);
  const scaled = zoom.transform(asset, viewport);
  assert.ok(Math.abs((anchor.x - scaled.x) / scaled.width - sourceX) < 1e-12);
  assert.ok(zoom.percent(asset, viewport) < 25 && zoom.percent(asset, viewport) > fit);
  assert.equal(zoom.isFit, false);
  assert.equal(zoom.change('out', asset, viewport), true);
  assert.equal(zoom.percent(asset, viewport), fit);
  assert.equal(zoom.change('in', asset, viewport), true);
  assert.ok(zoom.percent(asset, viewport) > fit && zoom.percent(asset, viewport) < 25);
  for (let i = 0; i < 5; i++) zoom.change('in', asset, viewport);
  assert.ok(zoom.percent(asset, viewport) >= 25);
  zoom.change('scale', asset, viewport, 0.01);
  assert.equal(zoom.percent(asset, viewport), 25, 'manual zoom is clamped at 25%');
  assert.equal(zoom.change('fit', asset, viewport), true);
  assert.deepEqual(zoom.transform(asset, viewport), geometry);
});

test('zoom-out returns to Fit when a resized overview is capped at 25%', () => {
  const asset = { width: 4000, height: 1000 };
  const narrow = { width: 624, height: 400 }, wide = { width: 984, height: 400 };
  for (const gesture of [['out'], ['scale', 0.9]]) {
    const zoom = new ViewportZoom({ capAtActual: true });
    assert.equal(zoom.change('in', asset, narrow), true);
    assert.equal(zoom.percent(asset, narrow), 18.75);
    assert.equal(zoom.percent(asset, wide), 25);
    assert.equal(zoom.change(gesture[0], asset, wide, gesture[1]), true);
    assert.equal(zoom.percent(asset, wide), 24);
    assert.equal(zoom.isFit, true);
    zoom.change('in', asset, wide);
    assert.equal(zoom.percent(asset, wide), 25);
    assert.equal(zoom.isFit, false);
  }
  const zoom = new ViewportZoom();
  zoom.change('in', asset, narrow);
  assert.equal(zoom.percent(asset, wide), 25);
  assert.equal(zoom.change('in', asset, wide), true, 'zoom-in can still advance from the capped overview');
  assert.equal(zoom.percent(asset, wide), 50);
});

test('image backdrop defaults to Grid, cycles in sync and survives remounting', () => {
  const storage = new Map(), bus = new Map(), writes = [];
  const options = { checking: () => false, shared: key => bus.get(key),
    setShared: (key, value) => { writes.push(['shared', value]); bus.set(key, value); },
    readLocal: key => storage.get(key),
    writeLocal: (key, value) => { writes.push(['local', value]); storage.set(key, value); } };
  const panel = imageBackdropPreference(options), window = imageBackdropPreference(options);
  assert.equal(panel.get(), 'grid');
  assert.equal(window.get(), 'grid');
  assert.deepEqual(writes, []);
  assert.equal(panel.cycle(), 'light');
  assert.equal(window.get(), 'light');
  assert.equal(window.cycle(), 'dark');
  assert.equal(panel.get(), 'dark');
  bus.clear();
  assert.equal(imageBackdropPreference(options).get(), 'dark');
  assert.equal(panel.cycle(), 'grid');
  assert.deepEqual(writes, ['light', 'dark', 'grid'].flatMap(mode => [['local', mode], ['shared', mode]]));
});

test('image backdrop checking mode never touches shared or local storage', () => {
  const unexpected = () => assert.fail('storage accessed during check');
  const preference = imageBackdropPreference({ checking: () => true, shared: unexpected,
    setShared: unexpected, readLocal: unexpected, writeLocal: unexpected });
  assert.equal(preference.get(), 'grid');
  assert.equal(preference.cycle(), 'grid');
});

test('a shared preference uses live values first and falls back to persisted JSON without writing', () => {
  const key = 'file-enhance-md.diagram-window.size', calls = [];
  let live = { width: 700, height: 500 }, saved = '{"width":500,"height":400}', localBroken = false, checking = false;
  const size = storedPreference({
    checking: () => checking,
    shared: name => { calls.push(['shared', name]); return live; },
    setShared: (name, value) => { calls.push(['set-shared', name, value]); live = value; },
    readLocal: name => { calls.push(['local', name]); return saved; },
    writeLocal: (name, value) => { calls.push(['set-local', name, value]); if (localBroken) throw new Error('offline'); },
  }, key, { acceptShared: Boolean, decode: JSON.parse, encode: JSON.stringify });
  assert.deepEqual(size.get(), { width: 700, height: 500 });
  assert.deepEqual(calls.splice(0), [['shared', key]]);
  live = false;
  assert.deepEqual(size.get(), { width: 500, height: 400 });
  assert.deepEqual(calls.splice(0), [['shared', key], ['local', key]]);
  saved = '0';
  assert.equal(size.get(), 0, 'keep the parsed local value even when it is falsy');
  saved = '{';
  assert.equal(size.get(), null);
  calls.length = 0;
  localBroken = true;
  size.set({ width: 800, height: 600 });
  assert.deepEqual(calls.splice(0), [['set-local', key, '{"width":800,"height":600}'], ['set-shared', key, { width: 800, height: 600 }]]);
  checking = true;
  assert.equal(size.get(), null);
  size.set({ width: 900, height: 700 });
  assert.deepEqual(calls, [], 'check does not touch either store');
});

test('local-only zoom stays a raw string and never touches storage during check', () => {
  const key = 'preview.zoom.percent';
  let checking = false, raw = '', reads = 0, writes = 0;
  const unexpected = () => assert.fail('unexpected preference I/O');
  const zoom = storedPreference({
    checking: () => checking, shared: unexpected, setShared: unexpected,
    readLocal: name => { assert.equal(name, key); reads++; if (raw === null) throw new Error('offline'); return raw; },
    writeLocal: (name, value) => { assert.equal(name, key); writes++; raw = value; },
  }, key, { encode: String });
  assert.equal(zoom.get(), '');
  zoom.set(145);
  assert.equal(zoom.get(), '145');
  raw = null;
  assert.equal(zoom.get(), null);
  checking = true;
  assert.equal(zoom.get(), null);
  zoom.set(175);
  assert.equal(zoom.update(unexpected), null);
  assert.deepEqual([reads, writes], [3, 1]);
});

test('Lightbox inline images reuse the prepared file, open at min(Fit, 100%), and expose no sibling navigation', () => {
  const desktop = { width: 1300, height: 900 }, { h } = fake();
  for (const format of ['PNG', 'SVG']) {
    const asset = { path: `cached.${format.toLowerCase()}`, width: 48, height: 32, format };
    const lb = new LightboxSession({ path: `icons/icon.${format.toLowerCase()}`, imageAsset: asset }, { viewport: desktop });
    const state = lb.view(h);
    assert.equal(state.mode, 'inline-image');
    assert.equal(state.ready, true);
    assert.deepEqual(state.asset, asset, 'reuses the prepared image data without loading it again');
    assert.equal(state.showBackdrop, true);
    assert.equal(state.navigation, null);
    assert.equal(state.compact, false);
    assert.deepEqual(state.windowSize, { width: 680, height: 500 });
    assert.deepEqual(state.frame, { width: 48, height: 32, x: 316, y: 212.5 });
    assert.equal(lb.zoom('in'), true);
    assert.equal(lb.view(h).percent, 125);
    assert.equal(lb.view(h).isFit, false);
    assert.equal(lb.zoom('fit'), true);
    assert.equal(lb.view(h).percent, 100, 'Fit does not upscale icons');
    assert.equal(lb.view(h).isFit, true);
    assert.equal(lb.handleKey({ key: 'right', modifiers: {} }, h), null, 'inline image ignores sibling arrows');
    assert.equal(lb.handleKey({ key: 'escape', modifiers: {} }, h), 'close');
  }
});

test('Lightbox images fit below 25%, zoom around the cursor, pan in 2D and refit after resize', () => {
  const asset = { width: 6000, height: 3000 }, desktop = { width: 1300, height: 900 }, { h } = fake();
  const lb = new LightboxSession({ path: 'wide.png', imageAsset: asset }, { viewport: desktop });
  const point = { x: 160, y: 205 };
  assert.equal(lb.view(h).percent, 10);
  assert.equal(lb.startPan({ x: 140, y: 80 }), true);
  assert.equal(lb.view(h).dragging, true);
  assert.equal(lb.movePan({ x: 175, y: 105 }, true), true);
  assert.equal(lb.endPan(), true);
  assert.equal(lb.view(h).dragging, false);
  const atCursor = () => {
    const { width, height, x, y } = lb.view(h).frame;
    return [(point.x - x) / width, (point.y - y) / height];
  };
  const original = atCursor();
  assert.equal(lb.zoom('scale', 1.25, point), true);
  assert.equal(lb.view(h).percent, 13);
  assert.equal(lb.view(h).isFit, false);
  assert.ok(atCursor().every((value, i) => Math.abs(value - original[i]) < 1e-9));
  assert.equal(lb.zoom('scale', 2, point), true);
  assert.equal(lb.view(h).percent, 25);
  assert.equal(lb.zoom('scale', 100, point), true);
  assert.equal(lb.view(h).percent, 500);
  assert.equal(lb.zoom('scale', 0.001, point), true);
  assert.equal(lb.view(h).percent, 25);
  assert.equal(lb.zoom('reset'), true);
  assert.equal(lb.view(h).percent, 100);
  assert.equal(lb.view(h).frame.x, (680 - 6000) / 2);
  assert.equal(lb.zoom('fit'), true);
  assert.equal(lb.view(h).percent, 10);
  lb.startResize('corner', { x: 680, y: 500 });
  assert.equal(lb.moveResize({ x: 1000, y: 600 }, true, desktop).changed, true);
  assert.deepEqual(lb.finishResize(), { width: 1000, height: 600 });
  const resized = lb.view(h);
  assert.equal(resized.percent, 16);
  assert.deepEqual(resized.canvasViewport, { width: 1000, height: 600 - LIGHTBOX_HEADER });
  assert.ok(resized.frame.x >= 12 && resized.frame.y >= 12, 'Fit remains centered and uncropped');
});

test('Lightbox window starts at a comfortable size and clamps a saved size to the viewport', () => {
  const desktop = { width: 1200, height: 900 };
  const lb = new LightboxSession({}, { viewport: desktop });
  assert.deepEqual(lb.windowSize, { width: 680, height: 500 });
  lb.sizeWindow(desktop, { width: 5000, height: 30 });
  assert.deepEqual(lb.windowSize, { width: 1104, height: 240 });
  lb.sizeWindow({ width: 300, height: 200 });
  assert.deepEqual(lb.windowSize, { width: 276, height: 184 }, 'small viewports take precedence over the nominal minimum');
  lb.sizeWindow(desktop, { width: NaN, height: 'invalid' });
  assert.deepEqual(lb.windowSize, { width: 680, height: 500 });
});

test('corner and edge drags resize only the intended axes and stay within window bounds', () => {
  const desktop = { width: 1000, height: 800 };
  const lb = new LightboxSession({}, { viewport: desktop });
  const from = { x: 640, y: 450 };
  lb.startResize('right', from);
  assert.equal(lb.moveResize({ x: 1050, y: 850 }, true, desktop).changed, true);
  assert.deepEqual(lb.finishResize(), { width: 920, height: 500 });
  lb.startResize('bottom', from);
  assert.equal(lb.moveResize({ x: 1, y: 1 }, true, desktop).changed, true);
  assert.deepEqual(lb.finishResize(), { width: 920, height: 240 });
  lb.startResize('corner', from);
  assert.equal(lb.moveResize({ x: 20, y: 1200 }, true, desktop).changed, true);
  assert.deepEqual(lb.finishResize(), { width: 340, height: 736 });
  assert.equal(lb.moveResize(from, true, desktop).changed, false, 'mouse-up ends resizing');
  lb.startResize('corner', from);
  assert.equal(lb.finishResize(), null, 'clicking a grip does not persist a size');
});

test('Diagram Lightbox Fit adapts and stays centered when resized, but manual zoom stays fixed', async () => {
  const desktop = { width: 1400, height: 1000 }, { h, idle } = fake(), lb = seededDiagram(h);
  lb.prepare(h);
  assert.equal(lb.view(h).percent, 131, 'Diagram Fit can upscale');
  lb.startResize('corner', { x: 650, y: 470 });
  lb.moveResize({ x: 850, y: 590 }, true, desktop);
  const { frame, canvasViewport, percent, isFit } = lb.view(h);
  assert.equal(percent, 171);
  assert.equal(isFit, true);
  assert.deepEqual(canvasViewport, { width: 880, height: 577 });
  assert.equal(frame.x + frame.width / 2, 440);
  assert.equal(frame.y + frame.height / 2, 288.5);
  assert.equal(lb.zoom('reset'), true);
  lb.moveResize({ x: 930, y: 665 }, true, desktop);
  const resized = lb.view(h);
  assert.equal(resized.percent, 100, 'resizing does not switch manual zoom back to Fit');
  assert.equal(resized.isFit, false);
  assert.equal(resized.frame.width, 500);
  assert.equal(resized.frame.height, 300);
  await idle();
});

test('ViewportZoom drag moves both axes, pointer zoom preserves the point, and Fit/100% recenter', () => {
  const zoom = new ViewportZoom(), asset = { width: 400, height: 200 }, viewport = { width: 824, height: 624 };
  const transform = () => zoom.transform(asset, viewport);
  assert.deepEqual(transform(), { x: 12, y: 112, width: 800, height: 400 });
  zoom.startDrag({ x: 100, y: 250 });
  assert.equal(zoom.moveDrag({ x: 167, y: 213 }, true), true);
  assert.deepEqual(transform(), { x: 79, y: 75, width: 800, height: 400 });
  assert.equal(zoom.moveDrag({ x: 200, y: 190 }, false), true, 'a lost release ends drag');
  assert.equal(zoom.moveDrag({ x: 205, y: 195 }, true), false);
  assert.deepEqual(transform(), { x: 79, y: 75, width: 800, height: 400 });
  const anchor = { x: 480, y: 330 };
  const underCursor = () => {
    const r = transform();
    return [(anchor.x - r.x) / r.width, (anchor.y - r.y) / r.height];
  };
  const before = underCursor();
  for (const multiplier of [1.5, 10, 0.6, 0.01]) {
    zoom.change('scale', asset, viewport, multiplier, anchor);
    underCursor().forEach((coordinate, i) => assert.ok(Math.abs(coordinate - before[i]) < 1e-10));
  }
  zoom.change('reset', asset, viewport);
  assert.deepEqual(transform(), { x: 212, y: 212, width: 400, height: 200 });
  zoom.change('fit', asset, viewport);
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
  assert.equal(s.browser().query, '', 'the next render already shows the tree');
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
  assert.equal(s.browser().query, 'fresh search');
  assert.equal(events.length, 1);
  await env.idle();
});

test('an open Preview changes palettes immediately and never reuses a different theme’s visible graphic', async () => {
  const { s, h, palette, idle, writes } = await setup(fence(flow));
  const [block] = blocks(s);
  s.prepareGraphics(h); await idle();
  const darkPath = s.diagramCard(block).asset.path;
  palette(light);
  s.prepareGraphics(h);
  assert.equal(s.diagramCard(block).asset, null, 'old palette is no longer mounted');
  await idle();
  assert.notEqual(s.diagramCard(block).asset.path, darkPath);
  palette(dark);
  s.prepareGraphics(h); await idle();
  assert.equal(s.diagramCard(block).asset.path, darkPath);
  assert.equal(writes.length, 2);
});

test('Preview References preserve original Markdown and anchor the popup; plain text fallback is useful', async () => {
  const raw = `---\r\ntitle: A\r\n---\r\n# Head\r\n😀 Here is **strong** and [a link](https://example.org).\r\n- A list item\r\n\r\n${fence(flow)}\r\n\r\nTrailing text`;
  const { s, h, actions } = await setup(raw, 'docs/guide.md');
  const [p, diagram, tail] = blocks(s);
  const start = p.text.indexOf('**'), end = p.text.indexOf(' item') + ' item'.length;
  const position = { x: 120, y: 62 };
  const popup = s.selectPreview(s.activeFile().id, p, { text: 'strong and a link.\nA list item', range: { start, end }, position }, h);
  assert.deepEqual(popup.position, position);
  assert.equal(popup.reference.text, '@docs/guide.md:5-6\n\n> **strong** and [a link](https://example.org).\n> - A list item');
  assert.equal(s.reference().text, popup.reference.text);
  s.dispatch(h, 'insert');
  assert.deepEqual(actions, [['clipboard', popup.reference.text], ['terminal.paste']]);
  s.selectPreview(s.activeFile().id, tail, { text: 'Trailing text' }, h);
  assert.equal(s.reference().text, '@docs/guide.md:13\n\n> Trailing text');
  s.selectPreview(s.activeFile().id, p, { text: 'a link. A list item' }, h);
  assert.equal(s.reference().text, '@docs/guide.md:4-7\n\n> a link. A list item');
  assert.equal(s.reference(diagram).text, `@docs/guide.md:8-11\n\n${fence(flow)}`);
  s.selectPreview(s.activeFile().id, p, null, h);
  assert.equal(s.reference().text, '@docs/guide.md');
});

test('Source View UTF-16 ranges map to original CRLF and trailing line boundaries, and use safe fences', async () => {
  const { s, h } = await setup('zero\r\n😀 let x = `hi`;\r\n```in selection\r\nlast\r\n', 'src/demo.ts');
  assert.equal(s.activeFile().mode, 'source');
  const value = s.activeFile().editor.value;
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
  assert.equal(s.activeFile().text, '# Remote');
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
  assert.equal(s.activeFile(), null);
  assert.equal(s.browser().rows[0].open, false);
  env.move({ cwd: '/different', on: null, space: 'local' });
  s.tick(h); await env.idle();
  assert.equal(s.activeFile(), null);
  env.move({ cwd: '/work', on: null, space: 'local' });
  s.tick(h); await env.idle();
  assert.equal(s.activeFile().text, '# Local');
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
  const original = diagrams().map(b => s.diagramCard(b).asset.path);
  assert.equal(writes.length, 2);
  file.set('/work/n.md', `# Changed\n\n${fence(flow.replace('English', 'New'))}\n\n${stay}`);
  env.watch.resolve(['/work/n.md']);
  await env.idle();
  assert.match(blocks(s)[0].text, /Changed/);
  s.prepareGraphics(h); await env.idle();
  const next = diagrams().map(b => s.diagramCard(b).asset.path);
  assert.notEqual(next[0], original[0]);
  assert.equal(next[1], original[1]);
  assert.equal(writes.length, 3);
  s.close();
  assert.equal(env.watch.cancelled, true);
});

test('source/preview defer the latest disk snapshot while selected and flush immediately after clear', async () => {
  const { s, h, file, advance, idle, active } = await setup('Original **word**');
  const original = s.activeFile().document;
  const block = blocks(s)[0];
  s.holdSelection(true, h);
  file.set('/work/notes.md', 'Interim');
  advance(10_001); s.tick(h); await idle();
  assert.equal(s.activeFile().document, original, 'in-progress drag is protected');
  s.selectPreview(s.activeFile().id, block, { text: 'word', range: { start: 9, end: 17 } }, h);
  s.holdSelection(false, h);
  assert.equal(s.activeFile().document, original, 'settled selection is protected');
  file.set('/work/notes.md', 'Latest');
  advance(10_001); s.tick(h); await idle();
  assert.equal(s.activeFile().document, original);
  s.selectPreview(s.activeFile().id, block, null, h);
  assert.equal(s.activeFile().text, 'Latest');
  s.toggleView(h);
  s.selectSource({ start: 0, end: 6 }, h);
  active(false);
  file.set('/work/notes.md', 'Changed while inactive');
  advance(15_000); s.tick(h); await idle();
  assert.equal(s.activeFile().text, 'Latest');
  active(true); s.tick(h); await idle();
  assert.equal(s.activeFile().text, 'Latest');
  assert.match(s.reference().text, /Latest/);
  s.selectSource({ start: 0, end: 0 }, h);
  assert.equal(s.activeFile().text, 'Changed while inactive');
});

test('watch publication samples a Source View keyboard selection even before the next poll', async () => {
  const env = fake({ watching: true }), { h, file } = env, s = new FileSession();
  file.set('/work/src.ts', 'const original = true;');
  s.tick(h); s.open('src.ts', h); await env.idle();
  h.sourceSelection = () => ({ start: 6, end: 14 });
  file.set('/work/src.ts', 'const changed = true;');
  env.watch.resolve(['/work/src.ts']);
  await env.idle();
  assert.equal(s.activeFile().text, 'const original = true;');
  assert.equal(s.reference().text, '@src.ts:1\n\n```ts\noriginal\n```');
  s.tick(h, { start: 14, end: 14 });
  assert.equal(s.activeFile().text, 'const changed = true;');
  s.close();
});

test('read-only failure states, truncation, and file removal/reappearance are safe', async () => {
  const { s, h, file, advance, idle, writes } = await setup();
  assert.match(s.activeFile().error, /no longer available/);
  file.set('/work/notes.md', 'binary\0data');
  advance(10_001); s.tick(h); await idle();
  assert.match(s.activeFile().error, /Binary file/);
  file.set('/work/notes.md', new Error('read limit'));
  advance(10_001); s.tick(h); await idle();
  assert.match(s.activeFile().error, /too large/);
  file.set('/work/notes.md', 'A'.repeat(399_999) + '😀e');
  advance(10_001); s.tick(h); await idle();
  assert.equal(s.activeFile().banner, 'Preview limited to the first 400,000 characters.');
  assert.equal(s.activeFile().text.length, 399_999);
  assert.equal(writes.length, 0);
});

const MiB = 1024 ** 2;
const imageFixture = (ext, base = 'sample') => readFile(new URL(`./fixtures/raster/${base}.${ext}`, import.meta.url));

function fakeImageIO() {
  const images = new Map(), stamps = new Map(), binary = new Map(), imageCalls = [];
  let sandbox = false, blockWrite;
  const adapter = {
    stat: async (path, on) => {
      imageCalls.push(['stat', path, on]);
      return images.has(path) ? { size: images.get(path).length, stamp: stamps.get(path) ?? 'first' } : null;
    },
    readLocal: async path => {
      imageCalls.push(['local-read', path]);
      if (sandbox) throw new Error('path is outside home');
      return images.get(path);
    },
    readChunk: async (path, on, offset, blocks) => {
      imageCalls.push(['chunk', path, on, offset, blocks]);
      return images.get(path).subarray(offset, offset + blocks * MiB);
    },
    listCache: async () => { imageCalls.push(['list']); return [...binary.keys()]; },
    hasCache: async name => { imageCalls.push(['cache-exists']); return binary.has(name); },
    readCache: async name => binary.get(name),
    writeCache: async (name, bytes) => {
      imageCalls.push(['write', name]);
      if (blockWrite) await blockWrite();
      binary.set(name, bytes);
    },
    removeCache: async name => { imageCalls.push(['remove', name]); binary.delete(name); },
  };
  return { adapter, images, stamps, binary, imageCalls, outsideHome() { sandbox = true; }, blockWrites(fn) { blockWrite = fn; } };
}

test('a host reload gets fresh ImageAssets methods and still serializes cache writes', { skip: !nodeModule.registerHooks }, async () => {
  const url = new URL('../mods/file-enhance-md/host.js', import.meta.url);
  const herdr = `data:text/javascript,${encodeURIComponent(`
    export const checking = () => false;
    export const appHome = null, closeOverlay = null, exec = null, focused = null, notify = null, openOverlay = null,
      panes = null, props = null, readTextFile = null, run = null, settings = null, setShared = null, shared = null,
      spaces = null, terminals = null, theme = null, watchFolder = null, window = null, writeTextFile = null;
  `)}`;
  const hooks = nodeModule.registerHooks({ resolve(specifier, context, nextResolve) {
    if (context.parentURL?.startsWith(`${url.href}?`)) {
      if (specifier === 'herdr') return { url: herdr, shortCircuit: true };
      if (specifier === './core/image-assets.js') specifier += new URL(context.parentURL).search;
    }
    return nextResolve(specifier, context);
  } });
  const { h, idle, images, binary, imageCalls, blockWrites } = fake();
  const bytes = await imageFixture('png');
  images.set('/work/icon.png', bytes);
  let release;
  const writing = new Promise(resolve => { release = resolve; });
  blockWrites(() => writing);
  let first, second, pending, reloaded;
  try {
    const original = await import(`${url.href}?original`);
    first = original.sharedImageAssets();
    pending = first.load(h, h.location(), 'icon.png');
    await turn();
    assert.equal(imageCalls.filter(([op]) => op === 'write').length, 1, 'first publication is in flight');
    const replacement = await import(`${url.href}?reloaded`);
    second = replacement.sharedImageAssets();
    reloaded = second.load(h, h.location(), 'icon.png');
    await turn();
  } finally {
    release();
    hooks.deregister();
  }
  const [before, after] = await Promise.all([pending, reloaded]);
  await idle();
  assert.notEqual(first.load, second.load, 'reloaded views use the new module implementation');
  assert.ok(before.image && after.image);
  assert.equal(after.image.path, before.image.path);
  assert.equal(imageCalls.filter(([op]) => op === 'write').length, 1, 'both versions share the same publication lease');
  assert.equal(binary.size, 1);
});

test('activeFile snapshots keep stable handles without exposing editable session state', async () => {
  const { s, h, idle, images, fixtures } = await setup(`---\ntitle: Original\n---\nText for selection.\n\n${fence(flow)}`);
  assert.equal('file' in s, false);
  const preview = s.activeFile(), [prose, diagram] = preview.document.blocks;
  const fileId = preview.id;
  preview.path = 'mutated.md';
  preview.mode = 'image';
  assert.throws(() => { preview.document.frontmatter.fields[0].value = 'mutated'; }, TypeError);
  assert.throws(() => { prose.text = 'changed'; }, TypeError);
  assert.equal(s.activeFile().path, 'notes.md');
  assert.equal(s.activeFile().mode, 'preview');
  assert.equal(s.activeFile().document.frontmatter.fields[0].value, 'Original');
  assert.equal(s.activeFile().document.blocks[0], prose, 'render callbacks can retain a published block handle');
  assert.equal(s.toggleDiagram(diagram), true);
  assert.equal(s.diagramCard(diagram).sourceMode, true);

  s.toggleView(h);
  const source = s.activeFile();
  assert.equal(source.id, fileId);
  assert.equal(source.mode, 'source');
  assert.equal(source.editor, s.activeFile().editor, 'the editor descriptor is stable until its content changes');
  assert.throws(() => { source.editor.value = 'changed'; }, TypeError);
  assert.match(s.activeFile().editor.value, /Text for selection/);

  fixtures.folders.set('/work', dir(['f', 'a.png'], ['f', 'b.png']));
  images.set('/work/a.png', await imageFixture('png'));
  s.open('a.png', h); await idle();
  const current = s.activeFile();
  assert.notEqual(current.id, fileId);
  assert.equal(current.mode, 'image');
  assert.equal(s.selectPreview(fileId, prose, { text: 'Text' }, h), null);
  assert.equal(s.imageViewer('stale', fileId, h), null);
  const detached = s.activeFile();
  detached.image.width = 1;
  detached.navigation.next = 'fake.png';
  assert.equal(s.activeFile().image.width, 48);
  assert.equal(s.activeFile().navigation.next, 'b.png');
});

test('opens raster files with real dimensions and whole-file References', async () => {
  const { h, idle, actions, images, imageCalls } = fake(), s = new FileSession('130');
  s.tick(h); await idle();
  for (const [extension, format] of [['png', 'PNG'], ['jpg', 'JPEG'], ['jpeg', 'JPEG'], ['webp', 'WebP'], ['gif', 'GIF'], ['bmp', 'BMP'], ['ico', 'ICO']]) {
    const path = `assets/Sample.${extension.toUpperCase()}`, bytes = await imageFixture(extension === 'jpeg' ? 'jpg' : extension);
    images.set(`/work/${path}`, bytes);
    assert.equal(isImage(path), true);
    s.open(path, h); await idle();
    assert.equal(s.activeFile().mode, 'image');
    const image = s.activeFile().image;
    assert.ok(image, s.activeFile().error);
    assert.deepEqual([image.width, image.height, image.format, image.size], [48, 32, format, bytes.length]);
    assert.match(image.path, /^data\/file-enhance-md\/images\//);
    assert.equal(s.reference().text, `@${path}`);
  }
  images.set('/work/lossless.webp', await imageFixture('webp', 'lossless'));
  s.open('lossless.webp', h); await idle();
  assert.equal(s.activeFile().image.width, 48);
  s.dispatch(h, 'insert'); s.dispatch(h, 'copy');
  assert.deepEqual(actions.slice(0, 3), [['clipboard', '@lossless.webp'], ['terminal.paste'], ['clipboard', '@lossless.webp']]);
  assert.ok(imageCalls.some(([op]) => op === 'local-read'));
  assert.ok(!imageCalls.some(([op]) => op === 'chunk'));
  assert.ok(isImage('diagram.svg') && !isRaster('diagram.svg') && !isImage('notes.md'));
});

const siblingSvg = Buffer.from('<svg viewBox="0 0 32 16"><rect width="32" height="16" fill="red"/></svg>');

test('Markdown splits image cards among prose and diagrams with exact original line ranges', () => {
  const prose = [
    'Above ![inline](inline.png) and more.', '![inside](end.png) ending', '![External](https://example.invalid/asset.svg)',
    '![Other scheme](data:image/png;base64,ABC)', '![Reference-style][id]', '[id]: http://example.invalid/ref.png',
    '<img src="https://example.invalid/raw.png">', '<!--', '![Comment](comment.png)', '-->',
    '    ![Indented code](indent.jpg)', '~~~text', '![Fenced](ignore.png)', '~~~',
  ];
  const text = [...prose, '  ![First](<assets/one image.png> "A caption")', '```mermaid', 'flowchart LR', 'A --> B', '```',
    "![](../two%20images.svg 'Another caption')", String.raw`![Nested [label]](assets/three\(1\).gif (Parenthesized title))`,
    'Last.', ''].join('\r\n');
  const { blocks } = parseDocument(text, false, 'guide/start.md');
  assert.deepEqual(blocks.map(block => block.kind), ['prose', 'image', 'diagram', 'image', 'image', 'prose']);
  assert.equal(blocks[0].text, prose.join('\r\n') + '\r\n');
  assert.deepEqual(blocks.filter(b => b.kind === 'image').map(({ path, alt, name, title }) => [path, alt, name, title]), [
    ['guide/assets/one image.png', 'First', 'one image.png', 'A caption'],
    ['two images.svg', '', 'two images.svg', 'Another caption'],
    ['guide/assets/three(1).gif', 'Nested [label]', 'three(1).gif', 'Parenthesized title'],
  ]);
  for (const b of blocks.filter(b => b.kind === 'image')) {
    assert.equal(b.startLine, b.endLine);
    assert.equal(text.slice(b.start, b.end), text.split('\r\n')[b.startLine - 1] + '\r\n');
  }
  assert.equal(parseDocument('![Cut](cut.png)', true, 'large.md').blocks[0].kind, 'prose');
  assert.equal(parseDocument('```\n![Never](never.png)', false, 'large.md').blocks[0].kind, 'prose');
});

test('outside-workspace, absolute, malformed, and unsupported inline images do no image I/O or emit References', async () => {
  const { h, idle, file, actions, imageCalls } = fake(), s = new FileSession();
  const invalid = ['../../secret.png', '%2e%2e/%2E%2e/secret.png', '/root.png', '%2froot.png', '%5c%5cserver/root.png',
    'C:/Windows/secret.png', String.raw`C:\Windows\secret.png`, 'a/%00.png', 'a/%0A.png', 'a/..%20/b.png', 'bad%zz.png', 'doc.pdf'];
  const prose = ['![Remote](http://example.invalid/remote.png)', '![Scheme](file:///secret.png)',
    'Text ![Local](local.png) text', '<img src="https://example.invalid/raw.png">'];
  file.set('/work/docs/notes.md', [...invalid.map(path => `![Bad](${path})`), ...prose].join('\n'));
  s.syncLocation(h); s.open('docs/notes.md', h); await idle();
  const images = blocks(s).filter(b => b.kind === 'image');
  assert.equal(images.length, invalid.length);
  assert.deepEqual(blocks(s).filter(b => b.kind === 'prose').map(b => b.text), [prose.join('\n')]);
  for (const block of images) {
    assert.match(block.error, /inside the workspace|Invalid|Unsupported/);
    assert.equal(block.path, undefined);
    assert.equal(s.reference(block), null);
    s.dispatch(h, 'copy', s.reference(block));
    assert.equal(s.inlineViewer(s.activeFile().id, block, h), null);
  }
  assert.deepEqual(imageCalls, []);
  assert.deepEqual(actions, []);
});

test('inline cards prepare supported raster and original-color SVG once per path, reuse the cache, and seed an isolated viewer', async () => {
  const { h, idle, file, actions, images, binary, imageCalls } = fake(), s = new FileSession();
  const formats = { png: 'PNG', jpg: 'JPEG', jpeg: 'JPEG', webp: 'WebP', gif: 'GIF', bmp: 'BMP', ico: 'ICO', svg: 'SVG' };
  const lines = [];
  for (const extension of Object.keys(formats)) {
    const path = `/work/art/picture file.${extension}`;
    images.set(path, extension === 'svg' ? siblingSvg : await imageFixture(extension === 'jpeg' ? 'jpg' : extension));
    lines.push(`![${extension}](<../art/picture file.${extension}>)`);
  }
  lines.push('![](../art/../art/picture%20file.png)');
  file.set('/work/guide/gallery.md', lines.join('\n'));
  s.syncLocation(h); s.open('guide/gallery.md', h); await idle();
  for (const block of blocks(s)) {
    const result = s.inlineImage(block.path);
    assert.ok(result.image, result.error);
    assert.equal(result.image.format, formats[block.path.split('.').at(-1)]);
    assert.equal(s.inlineViewer(s.activeFile().id, block, h).imageNavigation, undefined, 'inline overlays cannot step siblings');
  }
  const all = blocks(s), png = all[0], svg = all.at(-2), last = all.at(-1);
  assert.equal(last.path, png.path);
  assert.equal(last.name, 'picture file.png');
  assert.equal(imageCalls.filter(([op, path]) => op === 'stat' && path === `/work/${png.path}`).length, 1);
  const cachedSvg = s.inlineViewer(s.activeFile().id, svg, h).imageAsset;
  assert.match(binary.get(cachedSvg.path.split('/').at(-1)).toString(), /fill="red"/);
  assert.deepEqual([cachedSvg.width, cachedSvg.height], [32, 16]);
  s.dispatch(h, 'insert', s.reference(png)); s.dispatch(h, 'copy', s.reference(svg));
  assert.deepEqual(actions.slice(0, 3), [['clipboard', '@art/picture file.png'], ['terminal.paste'], ['clipboard', '@art/picture file.svg']]);
  const pngAsset = s.inlineViewer(s.activeFile().id, png, h).imageAsset;
  const writes = imageCalls.filter(([op]) => op === 'write').length;
  s.open(png.path, h); await idle();
  assert.equal(s.activeFile().image.path, pngAsset.path);
  assert.equal(imageCalls.filter(([op]) => op === 'write').length, writes);
});

test('an inline Lightbox republishes an evicted image on startup without watching or polling', async () => {
  const env = fake(), { h, idle, file, images, binary, imageCalls } = env;
  const pipeline = new ImageAssets(), s = new FileSession(null, undefined, pipeline);
  file.set('/work/docs/preview.md', '![Swatch](swatch.svg)');
  images.set('/work/docs/swatch.svg', siblingSvg);
  s.syncLocation(h); s.open('docs/preview.md', h); await idle();
  const options = s.inlineViewer(s.activeFile().id, blocks(s)[0], h);
  const seed = options.imageAsset;
  assert.ok(binary.delete(seed.path.split('/').at(-1)));
  env.advance(10_000);
  h.watch = () => assert.fail('an inline Lightbox must not start a watch');
  const stat = h.image.stat, scopes = [];
  h.image.stat = (path, on, root) => { scopes.push(root); return stat(path, on); };
  imageCalls.length = 0;
  const lb = new LightboxSession(options, { images: pipeline });
  assert.equal(lb.view(h).asset.path, seed.path, 'the preview seed is still available on the first frame');
  lb.start(h); await idle();
  const state = lb.view(h);
  assert.equal(state.ready, true);
  assert.equal(state.notice, null);
  assert.notEqual(state.asset.path, seed.path);
  assert.match(binary.get(state.asset.path.split('/').at(-1)).toString(), /fill="red"/);
  assert.deepEqual(scopes, ['/work'], 'the startup load remains scoped to the opening workspace');
  assert.equal(state.navigation, null);
  assert.equal(lb.hasPolling, false);
  assert.equal(lb.step(1, h), false);
  imageCalls.length = 0;
  lb.poll(h); await idle();
  assert.deepEqual(imageCalls, []);
  lb.close();
});

for (const cancel of ['close', 'move']) test(`an inline Lightbox discards a startup result after ${cancel}`, async () => {
  const env = fake(), { h, idle, file, images, imageCalls } = env;
  const pipeline = new ImageAssets(), s = new FileSession(null, undefined, pipeline);
  file.set('/work/preview.md', '![Swatch](swatch.svg)');
  images.set('/work/swatch.svg', siblingSvg);
  s.syncLocation(h); s.open('preview.md', h); await idle();
  const options = s.inlineViewer(s.activeFile().id, blocks(s)[0], h);
  const lb = new LightboxSession(options, { images: pipeline });
  imageCalls.length = 0;
  env.checking(true);
  lb.start(h); await idle();
  assert.deepEqual(imageCalls, [], 'check mode does not even stat the image');
  env.checking(false);
  const openedIn = h.location();
  env.move({ ...openedIn, space: 'unexpected' });
  lb.start(h); await idle();
  assert.deepEqual(imageCalls, [], 'stale overlay props do not start I/O in a different workspace');
  env.move(openedIn);
  const stat = h.image.stat;
  let release;
  h.image.stat = async (...args) => {
    await new Promise(resolve => { release = resolve; });
    return stat(...args);
  };
  images.delete('/work/swatch.svg'); // A completed load would replace the seed with a missing-file notice.
  lb.start(h); await turn();
  assert.ok(release, 'startup load is in flight');
  if (cancel === 'close') lb.close();
  else env.move({ ...h.location(), space: 'other' });
  const changes = env.changes;
  release(); await idle();
  assert.equal(lb.view(h).asset.path, options.imageAsset.path);
  assert.equal(env.changes, changes, 'no redraw was published by the stale load');
});

test('inline layout fits native aspect ratio and responds synchronously to Markdown zoom including horizontal overflow', () => {
  const asset = { width: 680, height: 340 }, s = new FileSession(100);
  assert.deepEqual(inlineImageLayout(asset, 336, 1), { width: 336, imageWidth: 320, imageHeight: 160 });
  for (let i = 0; i < 8; i++) s.zoomPreview('in');
  assert.equal(s.previewZoom, 200);
  assert.deepEqual(inlineImageLayout(asset, 336, s.previewZoom / 100), { width: 656, imageWidth: 640, imageHeight: 320 });
  for (let i = 0; i < 12; i++) s.zoomPreview('out');
  assert.equal(s.previewZoom, 75);
  assert.deepEqual(inlineImageLayout(asset, 336, s.previewZoom / 100), { width: 336, imageWidth: 240, imageHeight: 120 });
});

test('inline fallback notices and preflight use the workspace and byte cap on the right machine', async () => {
  for (const on of [null, 'ssh']) {
    const { h, file, idle, images, imageCalls } = fake({ location: { cwd: '/work', on, space: 'image-caps' } });
    const s = new FileSession(), scoped = [];
    const { stat, readChunk } = h.image;
    h.image.stat = (...args) => { scoped.push(args); return stat(...args); };
    h.image.readChunk = (...args) => { assert.equal(args[4], '/work'); return readChunk(...args); };
    file.set('/work/docs/bad.md', '![Missing](missing.png)\n![Too big](large.webp)\n![Bad raster](bad.png)\n![Bad SVG](bad.svg)');
    images.set('/work/docs/large.webp', Buffer.alloc((on ? 5 : 10) * MiB + 1));
    images.set('/work/docs/bad.png', Buffer.from('not a PNG'));
    images.set('/work/docs/bad.svg', Buffer.from('<svg><rect>'));
    s.syncLocation(h); s.open('docs/bad.md', h); await idle();
    const results = blocks(s).map(b => s.inlineImage(b.path));
    assert.match(results[0].error, /missing/);
    assert.match(results[1].error, new RegExp(`too large.+limit ${on ? 5 : 10}\\.0 MiB`));
    assert.match(results[2].error, /[Cc]orrupt|unsupported/i);
    assert.match(results[3].error, /SVG|XML/);
    assert.ok(scoped.every(([, machine, root]) => machine === on && root === '/work'));
    assert.ok(imageCalls.filter(([op]) => op === 'chunk').every(([, path]) => !/missing|large/.test(path)));
    assert.ok(!imageCalls.some(([op]) => op === 'local-read' || op === 'write'));
  }
});

test('workspace and image I/O use the same Windows dispatch and PowerShell path escaping', async () => {
  for (const on of [null, 'win-ssh']) {
    const calls = [], cwd = "C:/Sam's ’work", path = `${cwd}/cat's.png`;
    const host = { checking: () => false, nativeWindows: () => !on, exec: async (cmd, args, opts) => {
      calls.push({ cmd, args, opts });
      if (cmd === 'git') return result('', 1);
      if (cmd !== 'powershell') throw new Error(`Cannot start ${cmd}: program not found`);
      if (args.at(-1).includes('$f=Get-Item')) return result('3 stamp');
      if (args.at(-1).includes('ConvertTo-Json')) return result(JSON.stringify({ name: "cat's.png", dir: false }));
      return result(zero(["cat's.png"]));
    } };
    assert.deepEqual(await listDirectory(host, { cwd, on }, ''), [{ name: "cat's.png", dir: false }]);
    assert.deepEqual(await imageHost(host).stat(path, on, cwd), { size: 3, stamp: 'stamp' });
    assert.deepEqual(await searchIndex(host, { cwd, on }), [{ path: "cat's.png", lower: "cat's.png" }]);
    const expected = on
      ? ['sh', 'powershell', 'sh', 'powershell', 'git', 'find', 'powershell']
      : ['powershell', 'powershell', 'git', 'powershell'];
    assert.deepEqual(calls.map(({ cmd }) => cmd), expected);
    assert.ok(calls.every(({ opts }) => opts.on === on));
    const [listing, stat] = calls.filter(({ cmd }) => cmd === 'powershell');
    assert.ok(listing.args.at(-1).includes("$p = 'C:/Sam''s ’’work'"));
    assert.ok(stat.args.at(-1).includes("$p='C:/Sam''s ’’work/cat''s.png'"));
    assert.ok(stat.args.at(-1).includes("$root='C:/Sam''s ’’work'"));
  }
});

test('ordinary Unix errors do not fall back to PowerShell for workspace or image I/O', async () => {
  for (const on of [null, 'ssh']) {
    const calls = [], cwd = '/work';
    const host = { checking: () => false, nativeWindows: () => false, exec: async cmd => {
      calls.push(cmd);
      if (cmd === 'git') return result('', 1);
      if (cmd === 'find') return { ...result('', 1), stderr: 'Permission denied' };
      throw new Error('Permission denied');
    } };
    await assert.rejects(listDirectory(host, { cwd, on }, ''), /Permission denied/);
    await assert.rejects(imageHost(host).stat(`${cwd}/cat.png`, on), /Permission denied/);
    await assert.rejects(searchIndex(host, { cwd, on }), /Permission denied/);
    assert.deepEqual(calls, ['sh', 'sh', 'git', 'find']);
  }
});

test('native scoped raster reads reject file and directory links pointing outside the workspace', { skip: process.platform === 'win32' }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'image-scope-')), workspace = join(dir, 'work'), outside = join(dir, 'work-other');
  const platformExec = promisify(execFile);
  const host = imageHost({ checking: () => false, nativeWindows: () => false, appHome: () => dir,
    exec: async (name, args) => {
      try { return { ...(await platformExec(name, args)), code: 0 }; }
      catch (e) { return { code: e.code, stdout: e.stdout, stderr: e.stderr }; }
    } });
  try {
    await mkdir(workspace); await mkdir(outside);
    const nativeFile = join(workspace, 'safe space.png'), outsideFile = join(outside, 'secret.png');
    const bytes = await imageFixture('png');
    await writeFile(nativeFile, bytes); await writeFile(outsideFile, 'Do not read');
    await symlink(outside, join(workspace, 'dir-link'));
    await symlink(outsideFile, join(workspace, 'file-link.png'));
    assert.equal((await host.stat(nativeFile, null, workspace)).size, bytes.length);
    assert.deepEqual(await host.readChunk(nativeFile, null, 0, 1, workspace), bytes);
    for (const link of [join(workspace, 'dir-link', 'secret.png'), join(workspace, 'file-link.png')]) {
      assert.match((await host.stat(link, null, workspace)).error, /outside the workspace/);
      await assert.rejects(host.readChunk(link, null, 0, 1, workspace), /Cannot read image bytes/);
    }
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('inline image and Markdown watch refreshes defer during held/settled Selection and flush the latest changes', async () => {
  const env = fake({ watching: true, git: false }), { h, idle, file, images, binary, imageCalls, stamps } = env;
  const s = new FileSession(), notes = '/work/docs/watch.md', target = '/work/docs/image.svg';
  file.set(notes, 'Keep this selection.\n\n![Original](image.svg)\n');
  images.set(target, siblingSvg);
  const changedSvg = color => Buffer.from(siblingSvg.toString().replace('red', color));
  s.syncLocation(h); s.open('docs/watch.md', h); await idle();
  const fileId = s.activeFile().id, before = s.inlineImage('docs/image.svg').image, prose = blocks(s)[0];
  imageCalls.length = 0;
  env.watch.resolve([target]); await idle();
  assert.deepEqual(imageCalls, [['stat', target, null], ['cache-exists']], 'resident asset skips transfer and writes');
  s.holdSelection(true, h);
  imageCalls.length = 0;
  images.set(target, changedSvg('tan')); stamps.set(target, 'changed-1');
  env.watch.resolve([target]); await idle();
  assert.deepEqual(s.inlineImage('docs/image.svg').image, before);
  assert.ok(imageCalls.some(([op]) => op === 'write'), 'deferred inline update prepares in the background');
  const probe = s.inlineImage('docs/image.svg');
  probe.image.path = 'mutated';
  assert.equal(s.inlineImage('docs/image.svg').image.path, before.path, 'inline snapshots are detached');
  s.selectPreview(fileId, prose, { text: 'Keep this selection.', range: { start: 0, end: 20 } }, h);
  s.holdSelection(false, h);
  imageCalls.length = 0;
  images.set(target, changedSvg('lime')); stamps.set(target, 'changed-2');
  const other = '/work/docs/another.svg'; images.set(other, siblingSvg);
  file.set(notes, 'Changed text.\n\n![Renamed](image.svg)\n![Another](another.svg)\n');
  env.watch.resolve([target, notes]); await idle();
  assert.equal(blocks(s)[1].alt, 'Original');
  assert.deepEqual(s.inlineImage('docs/image.svg').image, before);
  assert.equal(s.inlineImage('docs/another.svg'), null);
  const prepared = imageCalls.filter(([op]) => op === 'write');
  assert.equal(prepared.length, 1, 'the latest change writes before Selection clears');
  const name = prepared[0][1];
  assert.match(binary.get(name).toString(), /fill="lime"/);
  imageCalls.length = 0;
  s.selectPreview(fileId, prose, null, h); await idle();
  assert.equal(blocks(s)[1].alt, 'Renamed');
  const latest = s.inlineImage('docs/image.svg').image;
  assert.equal(latest.stamp, 'changed-2');
  assert.equal(latest.path, `data/file-enhance-md/images/${name}`, 'flush reuses the exact prepared image');
  assert.ok(!imageCalls.some(([op, path]) => (op === 'chunk' || op === 'local-read') && path === target),
    'clearing Selection does not re-transfer the surviving image');
  assert.ok(!imageCalls.some(([op]) => op === 'write'), 'clearing Selection does not rewrite already prepared images');
  assert.ok(s.inlineImage('docs/another.svg').image);
  assert.equal(s.inlineViewer(fileId, prose, h), null);
  images.delete(target); env.watch.resolve([target]); await idle();
  assert.match(s.inlineImage('docs/image.svg').error, /missing/);
  s.toggleView(h);
  imageCalls.length = 0;
  env.watch.resolve([other]); await idle();
  assert.deepEqual(imageCalls, [], 'Markdown Source View does not poll inline assets');
  s.close(); await idle();
});

test('inline image polling skips unchanged remote transfers and checking performs no image I/O', async () => {
  const env = fake({ location: { cwd: '/work', on: 'ssh', space: 'remote-inline' } });
  const { h, idle, file, images, imageCalls } = env, s = new FileSession();
  const note = '/work/docs/remote.md', path = '/work/docs/swatch.svg';
  file.set(note, '![Swatch](swatch.svg)'); images.set(path, siblingSvg);
  s.syncLocation(h); s.open('docs/remote.md', h); await idle();
  assert.ok(imageCalls.some(([op]) => op === 'chunk'));
  imageCalls.length = 0;
  env.advance(10_000); s.poll(h); await idle();
  assert.deepEqual(imageCalls, [['stat', path, 'ssh'], ['cache-exists']]);
  env.checking(true);
  imageCalls.length = 0;
  s.refreshInlineImages(h);
  env.advance(10_000); s.poll(h); await idle();
  assert.equal(s.inlineViewer(s.activeFile().id, blocks(s)[0], h), null);
  assert.deepEqual(imageCalls, []);
});

test('Filter image hits load their own collapsed parent in natural tree order, independent of the query', async () => {
  const { h, idle, fixtures, commands, images } = fake(), s = new FileSession();
  fixtures.folders.set('/work', dir(['d', 'gallery'], ['d', 'other'], ['f', 'outside.png']));
  fixtures.folders.set('/work/gallery', dir(['f', 'shot10.png'], ['f', 'shot2.SVG'], ['f', 'notes.md'], ['d', 'shot3.png'], ['f', 'shot1.png']));
  fixtures.folders.set('/work/other', dir(['f', 'shot2.SVG']));
  fixtures.paths = ['other/shot2.SVG', 'gallery/shot2.SVG', 'gallery/shot1.png', 'gallery/shot10.png'];
  for (const [path, bytes] of [['gallery/shot2.SVG', siblingSvg], ['other/shot2.SVG', siblingSvg],
    ['gallery/shot1.png', await imageFixture('png')], ['gallery/shot10.png', await imageFixture('png')]]) images.set(`/work/${path}`, bytes);
  s.syncLocation(h); await idle();
  s.setFilter('shot2', h); await idle();
  assert.deepEqual(s.browser().rows.map(row => row.path), ['gallery/shot2.SVG', 'other/shot2.SVG']);
  s.open(s.browser().rows[0].path, h); await idle();
  assert.ok(commands.some(c => c.command === 'sh' && c.args.at(-1) === '/work/gallery'));
  s.setFilter('', h);
  assert.equal(s.browser().rows.find(row => row.path === 'gallery').open, false, 'sibling enumeration does not expand the folder');
  assert.equal(s.browser().rows.some(row => row.path.startsWith('gallery/')), false);
  s.setFilter('shot2', h);
  assert.deepEqual(s.activeFile().navigation, { index: 2, count: 3, previous: 'gallery/shot1.png', next: 'gallery/shot10.png' });
  assert.equal(s.stepImage(arrowDirection('left'), h), true); await idle();
  assert.equal(s.activeFile().image.format, 'PNG');
  assert.equal(s.stepImage(-1, h), false);
  assert.equal(s.stepImage(arrowDirection('right'), h), true); await idle();
  assert.equal(s.activeFile().image.format, 'SVG');
  s.toggleView(h); await idle();
  assert.equal(s.activeFile().navigation, null);
  assert.equal(s.stepImage(1, h), false, 'Source View cannot step');
  s.open('other/shot2.SVG', h); await idle();
  assert.deepEqual(s.activeFile().navigation, { index: 1, count: 1, previous: undefined, next: undefined });
  assert.equal(s.stepImage(-1, h), false);
  assert.equal(s.stepImage(1, h), false);
  s.back(); s.setFilter('', h);
  const hiddenListings = commands.filter(c => c.command === 'sh' && c.args.at(-1) === '/work/gallery').length;
  s.toggleFolder('gallery', h); await idle();
  assert.equal(commands.filter(c => c.command === 'sh' && c.args.at(-1) === '/work/gallery').length, hiddenListings + 1,
    'hidden enumeration did not populate the tree cache');
  const paths = s.browser().rows.filter(r => !r.dir && isImage(r.path) && r.path.startsWith('gallery/')).map(r => r.path);
  const listings = commands.filter(c => c.command === 'sh').length;
  s.open(paths[1], h); await idle();
  assert.deepEqual(s.imageViewer('ordered', s.activeFile().id, h).imageNavigation.paths, paths);
  assert.equal(commands.filter(c => c.command === 'sh').length, listings, 'expanded parent uses cached rows');
});

test('hidden image siblings refresh on local watch; deleting the current file leaves neighbors reachable', async () => {
  const env = fake({ watching: true, git: false }), { h, idle, fixtures, images } = env, s = new FileSession();
  const folder = '/work/gallery', png = await imageFixture('png');
  fixtures.folders.set(folder, dir(['f', 'picture2.png']));
  images.set(`${folder}/picture2.png`, png);
  s.syncLocation(h); s.open('gallery/picture2.png', h); await idle();
  assert.equal(s.activeFile().navigation.count, 1);
  fixtures.folders.set(folder, dir(['f', 'picture10.png'], ['f', 'picture1.svg']));
  images.delete(`${folder}/picture2.png`);
  images.set(`${folder}/picture1.svg`, siblingSvg);
  images.set(`${folder}/picture10.png`, png);
  env.watch.resolve([`${folder}/picture2.png`, `${folder}/picture1.svg`]); await idle();
  assert.match(s.activeFile().error, /missing/);
  assert.deepEqual(s.activeFile().navigation, { index: null, count: 2, previous: 'gallery/picture1.svg', next: 'gallery/picture10.png' });
  assert.equal(s.stepImage(1, h), true); await idle();
  assert.equal(s.activeFile().path, 'gallery/picture10.png');
  s.close(); await idle();
});

test('navigation includes Filter hits beyond the tree cap without expanding the tree limit', async () => {
  const { h, idle, fixtures, commands, images } = fake(), s = new FileSession();
  fixtures.folders.set('/work', dir(...Array.from({ length: 505 }, (_, i) => ['f', `pic${i}.png`])));
  images.set('/work/pic503.png', await imageFixture('png'));
  s.syncLocation(h); await idle();
  assert.equal(s.browser().rows.length, 500);
  s.open('pic503.png', h); await idle();
  assert.deepEqual(s.activeFile().navigation, { index: 504, count: 505, previous: 'pic502.png', next: 'pic504.png' });
  assert.equal(commands.filter(c => c.command === 'sh').at(-1).args.at(-2), 'all');
  assert.equal(s.browser().rows.length, 500);
});

test('Lightbox steps raster/SVG siblings, resets Fit and pan, toggles compact controls, and syncs its panel', async () => {
  const { h, idle, fixtures, images, imageCalls } = fake();
  const pipeline = new ImageAssets(), s = new FileSession(null, undefined, pipeline);
  let shared, publications = 0;
  h.setViewerSelection = update => { shared = JSON.parse(JSON.stringify(update)); publications++; };
  h.viewerSelection = () => shared;
  fixtures.folders.set('/work', dir(['f', 'pic10.jpg'], ['f', 'pic2.svg'], ['f', 'pic1.png']));
  images.set('/work/pic1.png', await imageFixture('png'));
  images.set('/work/pic2.svg', siblingSvg);
  images.set('/work/pic10.jpg', await imageFixture('jpg'));
  s.syncLocation(h); s.open('pic1.png', h); await idle();
  const options = s.imageViewer('current-viewer', s.activeFile().id, h);
  const seed = options.imageAsset;
  const lb = new LightboxSession(options, { images: pipeline });
  lb.start(h); await idle();
  const initial = lb.view(h);
  assert.deepEqual(initial.asset, seed);
  initial.navigation.next = 'missing.png';
  assert.equal(lb.view(h).navigation.next, 'pic2.svg', 'navigation is detached too');
  assert.equal(lb.view(h).compact, false);
  lb.sizeWindow({ width: 1000, height: 800 }, { width: 420, height: 400 });
  assert.equal(lb.view(h).compact, true, 'narrow navigated Lightbox enables compact titlebar');
  lb.sizeWindow({ width: 1000, height: 800 }, { width: 680, height: 500 });
  assert.equal(lb.step(-1, h), false);
  assert.equal(lb.zoom('in'), true);
  assert.equal(lb.startPan({ x: 1, y: 1 }), true);
  assert.equal(lb.movePan({ x: 15, y: 9 }, true), true);
  assert.equal(lb.view(h).isFit, false);
  assert.equal(lb.view(h).dragging, true);
  assert.equal(lb.handleKey({ key: 'right', modifiers: { shift: true } }, h), null, 'modified arrows are ignored');
  assert.equal(lb.handleKey({ key: 'right', modifiers: {} }, h), 'stepped');
  const loading = lb.view(h);
  assert.equal(loading.subtitle, 'pic2.svg');
  assert.equal(loading.ready, false);
  assert.equal(loading.notice, 'Loading image…');
  await idle();
  const afterSvg = lb.view(h);
  assert.equal(afterSvg.subtitle, 'pic2.svg');
  assert.equal(afterSvg.asset.format, 'SVG');
  assert.equal(afterSvg.isFit, true, 'stepping resets zoom to Fit');
  assert.equal(afterSvg.dragging, false, 'stepping clears active pan');
  assert.equal(afterSvg.frame.x, (afterSvg.canvasViewport.width - afterSvg.frame.width) / 2);
  const io = imageCalls.length;
  assert.equal(s.syncImageViewer(h), true); await idle();
  assert.equal(s.activeFile().path, 'pic2.svg');
  assert.equal(s.activeFile().mode, 'image');
  assert.equal(s.imageZoom({ width: 680, height: 457 }).isFit, true);
  assert.deepEqual(s.activeFile().image, afterSvg.asset);
  assert.equal(imageCalls.length, io, 'no second read or cache publish for a linked panel');
  assert.equal(s.syncImageViewer(h), false);
  assert.equal(lb.step(1, h), true); await idle();
  assert.equal(s.syncImageViewer(h), true);
  assert.equal(s.activeFile().image.format, 'JPEG');
  assert.equal(lb.view(h).navigation.index, 3);
  assert.equal(lb.step(1, h), false);
  assert.equal(publications, 2);
  lb.close();
});

test('a slower Lightbox step cannot overwrite a newer one or reopen an SVG after switching to Source View', async () => {
  const { h, idle, fixtures, images } = fake();
  const pipeline = new ImageAssets(), s = new FileSession(null, undefined, pipeline);
  fixtures.folders.set('/work', dir(['f', 'pic1.png'], ['f', 'pic2.png'], ['f', 'pic3.svg']));
  const png = await imageFixture('png');
  images.set('/work/pic1.png', png);
  images.set('/work/pic2.png', png);
  images.set('/work/pic3.svg', siblingSvg);
  const publications = [];
  h.setViewerSelection = change => publications.push(change);
  h.viewerSelection = () => publications.at(-1);
  s.syncLocation(h); s.open('pic1.png', h); await idle();
  const lb = new LightboxSession(s.imageViewer('rapid-step', s.activeFile().id, h), { images: pipeline });
  const stat = h.image.stat;
  let unblock;
  h.image.stat = async (...args) => {
    if (args[0] === '/work/pic2.png' && !unblock) await new Promise(r => { unblock = r; });
    return stat(...args);
  };
  assert.equal(lb.step(1, h), true);
  await turn();
  assert.equal(lb.step(1, h), true);
  for (let i = 0; !publications.length && i < 30; i++) await turn();
  assert.equal(publications.at(-1)?.path, 'pic3.svg');
  assert.equal(lb.zoom('in'), true);
  unblock(); await idle();
  assert.equal(lb.view(h).isFit, false, 'stale step must not reset zoom after newer step settled');
  assert.deepEqual(publications.map(update => update.path), ['pic3.svg']);
  assert.equal(s.syncImageViewer(h), true);
  s.toggleView(h); await idle();
  assert.equal(lb.step(-1, h), true); await idle();
  assert.equal(publications.at(-1).path, 'pic2.png');
  assert.equal(s.syncImageViewer(h), false);
  assert.equal(s.activeFile().mode, 'source');
  s.toggleView(h); await idle();
  assert.equal(s.syncImageViewer(h), false, 'restoring Preview does not revive the old link');
  lb.close();
});

test('Lightbox polls a remote parent and ignores late or foreign viewer selections', async () => {
  const location = { cwd: '/remote/work', on: 'ssh', space: 'remote' };
  const env = fake({ location, git: false }), { h, idle, fixtures, commands, images } = env;
  const pipeline = new ImageAssets(), s = new FileSession(null, undefined, pipeline);
  const folder = '/remote/work/gallery';
  fixtures.folders.set(folder, dir(['f', 'pic1.png'], ['f', 'pic2.svg']));
  images.set(`${folder}/pic1.png`, await imageFixture('png'));
  images.set(`${folder}/pic2.svg`, siblingSvg);
  let shared, publications = 0;
  h.setViewerSelection = update => { shared = update; publications++; };
  h.viewerSelection = () => shared;
  s.syncLocation(h); s.open('gallery/pic1.png', h); await idle();
  const options = s.imageViewer('remote-viewer', s.activeFile().id, h), link = options.imageNavigation;
  const lb = new LightboxSession(options, { images: pipeline });
  lb.start(h); await idle();
  assert.equal(lb.view(h).navigation.count, 2);
  fixtures.folders.set(folder, dir(['f', 'pic1.png'], ['f', 'pic3.svg']));
  images.set(`${folder}/pic3.svg`, siblingSvg);
  env.advance(10_000); lb.poll(h); s.poll(h); await idle();
  assert.ok(commands.filter(c => c.command === 'sh' && c.args.at(-1) === folder).every(c => c.opts.on === 'ssh'));
  assert.equal(lb.view(h).navigation.next, 'gallery/pic3.svg');
  assert.equal(s.activeFile().navigation.next, 'gallery/pic3.svg');
  shared = { token: 'foreign-viewer', key: link.key, path: 'gallery/pic3.svg', content: { error: 'unrelated' } };
  assert.equal(s.syncImageViewer(h), false);
  shared = { ...shared, token: link.token, path: 'other/pic3.svg' };
  assert.equal(s.syncImageViewer(h), false);
  env.checking(true);
  h.viewerSelection = () => assert.fail('checking cannot read the shared viewer selection');
  assert.equal(s.syncImageViewer(h), false);
  assert.equal(lb.step(1, h), false);
  env.checking(false);
  h.viewerSelection = () => shared;
  const stat = h.image.stat;
  let unblock;
  h.image.stat = async (...args) => { await new Promise(r => { unblock = r; }); return stat(...args); };
  assert.equal(lb.zoom('in'), true);
  assert.equal(lb.step(1, h), true);
  await turn();
  assert.equal(lb.view(h).notice, 'Loading image…');
  env.move({ ...location, space: 'another-space' });
  shared = { ...shared, path: 'gallery/pic3.svg' };
  assert.equal(s.syncImageViewer(h), false, 'identity guard works before the panel has rendered the new location');
  const { subtitle, ready, notice } = lb.view(h);
  assert.deepEqual({ subtitle, ready, notice }, { subtitle: 'gallery/pic1.png', ready: true, notice: null },
    'a pending target is hidden immediately when its location becomes invalid');
  const changes = env.changes;
  unblock(); await idle();
  assert.equal(env.changes, changes + 1, 'cancelling the step requests a redraw');
  assert.equal(publications, 0);
  s.syncLocation(h);
  assert.equal(lb.view(h).navigation, null);
  assert.equal(lb.view(h).isFit, false, 'stale step after space change cannot reset zoom');
  assert.equal(s.activeFile(), null);
  h.image.stat = stat;
  env.move(location); s.syncLocation(h); await idle();
  assert.equal(s.activeFile().path, 'gallery/pic1.png');
  assert.equal(s.syncImageViewer(h), false, 'returning to a space cannot replay an old viewer selection');
  lb.close();
});

test('a queued Lightbox refresh waits until the window is active again', async () => {
  const location = { cwd: '/work', on: 'ssh', space: 'remote' };
  const env = fake({ location, git: false }), { h, idle, fixtures, commands, images } = env;
  const pipeline = new ImageAssets(), s = new FileSession(null, undefined, pipeline);
  const folder = '/work/gallery', path = 'gallery/pic1.png';
  fixtures.folders.set(folder, dir(['f', 'pic1.png']));
  images.set('/work/' + path, await imageFixture('png'));
  s.tick(h); s.open(path, h); await idle();
  const lb = new LightboxSession(s.imageViewer('active-only', s.activeFile().id, h), { images: pipeline });
  const exec = h.exec;
  let unblock;
  h.exec = async (...args) => {
    if (!unblock) await new Promise(resolve => { unblock = resolve; });
    return exec(...args);
  };
  const listings = () => commands.filter(c => c.command === 'sh' && c.args.at(-1) === folder).length;
  const before = listings();
  lb.start(h);
  await turn();
  env.advance(10_001); lb.poll(h);
  env.active(false);
  unblock(); await idle();
  assert.equal(listings(), before + 1, 'the queued retry must not list the directory while inactive');
  env.active(true);
  lb.poll(h); await idle();
  assert.equal(listings(), before + 2, 'the next active poll catches up immediately');
  lb.close();
});

test('image zoom opens at min(Fit, 100%), has its own controls and does not change Markdown zoom', async () => {
  const { h, idle, images } = fake(), s = new FileSession('145');
  images.set('/work/sample.png', await imageFixture('png'));
  s.tick(h); s.open('sample.png', h); await idle();
  const wide = { width: 500, height: 500 }, narrow = { width: 37, height: 29 };
  assert.equal(s.imageZoom(wide).percent, 100);
  assert.equal(s.imageZoom(narrow).percent, 15);
  s.zoomImage('in', narrow);
  assert.equal(s.imageZoom(narrow).percent, 18.75);
  s.zoomImage('in', narrow);
  assert.equal(s.imageZoom(narrow).percent, 23.4375);
  s.zoomImage('out', narrow);
  assert.equal(s.imageZoom(narrow).percent, 18.75);
  s.zoomImage('scale', narrow, 0.01);
  assert.equal(s.imageZoom(narrow).percent, 15);
  assert.equal(s.imageZoom(narrow).isFit, true);
  s.zoomImage('scale', narrow, 1.1);
  assert.equal(s.imageZoom(narrow).percent, 16.5);
  assert.equal(s.imageZoom(narrow).isFit, false);
  s.zoomImage('scale', narrow, 1e6);
  assert.equal(s.imageZoom(wide).percent, 500);
  s.zoomImage('scale', wide, 0.01);
  assert.equal(s.imageZoom(wide).percent, 25);
  s.zoomImage('fit', narrow);
  assert.equal(s.imageZoom(narrow).percent, 15);
  s.zoomImage('reset', narrow);
  assert.equal(s.imageZoom(narrow).percent, 100);
  assert.equal(s.imageZoom(narrow).isFit, false);
  s.zoomImage('fit', wide);
  assert.equal(s.imageZoom(wide).percent, 100, 'Fit must not upscale small icons');
  assert.equal(s.imageZoom(wide).isFit, true);
  assert.equal(s.previewZoom, 145);
});

test('preflights raster byte limits on the right machine and chunks local sandbox fallbacks', async () => {
  const { h, idle, move, images, imageCalls, outsideHome } = fake(), s = new FileSession();
  images.set('/work/big.png', { length: 11 * MiB });
  s.tick(h); s.open('big.png', h); await idle();
  assert.match(s.activeFile().error, /11.0 MiB.*limit 10.0 MiB/);
  assert.deepEqual(imageCalls.splice(0), [['stat', '/work/big.png', null]]);
  outsideHome();
  const png = await imageFixture('png');
  const large = new Uint8Array(10 * MiB); large.set(png);
  images.set('/work/large.png', large);
  s.open('large.png', h); await idle();
  assert.equal(s.activeFile().image.size, 10 * MiB);
  assert.deepEqual(imageCalls.splice(0).filter(([op]) => op === 'chunk').map(c => c.slice(2)),
    [[null, 0, 3], [null, 3 * MiB, 3], [null, 6 * MiB, 3], [null, 9 * MiB, 1]]);
  move({ cwd: '/remote', on: 'host-a', space: 'host-a/one' });
  images.set('/remote/big.png', { length: 6 * MiB });
  s.syncLocation(h); s.open('big.png', h); await idle();
  assert.match(s.activeFile().error, /6.0 MiB.*limit 5.0 MiB/);
  assert.deepEqual(imageCalls.splice(0), [['stat', '/remote/big.png', 'host-a']]);
  const remote = new Uint8Array(5 * MiB); remote.set(png);
  images.set('/remote/remote file.png', remote);
  s.open('remote file.png', h); await idle();
  assert.equal(s.activeFile().image.size, 5 * MiB);
  assert.deepEqual(imageCalls.filter(([op]) => op === 'stat' || op === 'chunk' || op === 'local-read'),
    [['stat', '/remote/remote file.png', 'host-a'], ['chunk', '/remote/remote file.png', 'host-a', 0, 5]]);
});

test('unchanged SSH image polls only stat and check cache residency; same-byte touches and edits update the stamp', async () => {
  const { h, idle, advance, images, stamps, binary, imageCalls } = fake({ location: { cwd: '/work', on: 'ssh', space: 'ssh/one' } });
  const s = new FileSession();
  const path = '/work/sample.png', png = await imageFixture('png');
  images.set(path, Buffer.concat([png, Buffer.from('a')]));
  s.tick(h); s.open('sample.png', h); await idle();
  const original = s.activeFile(), stat = ['stat', path, 'ssh'];
  imageCalls.length = 0;
  const poll = async () => { advance(10_001); s.poll(h); await idle(); };
  await poll();
  assert.deepEqual(imageCalls.splice(0), [stat, ['cache-exists']], 'no binary transfer or cache writes');
  assert.deepEqual(s.activeFile(), original);

  stamps.set(path, 'touched');
  await poll();
  assert.deepEqual(imageCalls.splice(0), [stat, ['chunk', path, 'ssh', 0, 1], ['cache-exists']], 'a same-byte touch reuses the resident asset');
  assert.equal(s.activeFile().image.path, original.image.path);
  await poll();
  assert.deepEqual(imageCalls.splice(0), [stat, ['cache-exists']], 'record the new stamp even when the hash was unchanged');

  stamps.set(path, 'edited');
  images.set(path, Buffer.concat([png, Buffer.from('b')]));
  await poll();
  assert.equal(s.activeFile().image.size, original.image.size);
  assert.notEqual(s.activeFile().image.path, original.image.path);
  const name = s.activeFile().image.path.split('/').at(-1);
  assert.deepEqual(imageCalls, [stat, ['chunk', path, 'ssh', 0, 1], ['list'], ['write', name]]);
  assert.deepEqual(Buffer.from(binary.get(name)), images.get(path), 'the new cache path contains the edited bytes');
});

test('JPEG metadata scan includes an EOI at the first scanner position', async () => {
  const { h, images } = fake(), assets = new ImageAssets();
  const boundary = Buffer.from([
    0xff, 0xd8, 0xff, 0xc0, 0, 8, 8, 0, 6, 0, 9, 0,
    0xff, 0xda, 0, 2, 0xff, 0xd9,
  ]);
  images.set('/work/marker-boundary.jpg', boundary);
  const { image, error } = await assets.load(h, h.location(), 'marker-boundary.jpg');
  assert.equal(error, undefined);
  assert.deepEqual([image.width, image.height], [9, 6]);
});

test('image live reload mounts only published cache files and reports missing or corrupt replacements', async () => {
  const env = fake({ watching: true }), { h, idle, images, binary, imageCalls, blockWrites } = env, s = new FileSession();
  const path = '/work/sample.png', original = await imageFixture('png');
  images.set(path, original);
  s.tick(h); s.open('sample.png', h); await idle();
  const first = s.activeFile().image.path;
  imageCalls.length = 0;
  env.watch.resolve([path]); await idle();
  assert.deepEqual(imageCalls, [['stat', path, null], ['cache-exists']], 'unchanged watch events skip local binary reads too');
  let release;
  blockWrites(() => new Promise(resolve => { release = resolve; }));
  images.set(path, Buffer.concat([original, Buffer.from('changed')]));
  env.watch.resolve([path]);
  for (let i = 0; i < 200 && !release; i++) await turn();
  assert.ok(release);
  assert.equal(s.activeFile().image.path, first, 'old image stays mounted until cache write completes');
  release(); blockWrites(null); await idle();
  assert.notEqual(s.activeFile().image.path, first);
  assert.ok(binary.has(s.activeFile().image.path.split('/').at(-1)));
  const corrupt = Buffer.from(original); corrupt[30] ^= 1;
  images.set(path, corrupt);
  env.watch.resolve([path]); await idle();
  assert.match(s.activeFile().error, /Corrupted.*239 B/);
  images.delete(path); env.watch.resolve([path]); await idle();
  assert.match(s.activeFile().error, /missing/);
  s.close();
});

for (const [count, bytes] of [[64, 1024], [10, 10 * MiB]]) test(`raster cache evicts the oldest file to enforce the ${count === 64 ? 'count' : 'byte'} limit`, async () => {
  const { h, idle, images, binary, imageCalls } = fake(), s = new FileSession();
  const names = Array.from({ length: count }, (_, i) => `${2000 + i}-${bytes}-${i.toString(16).padStart(64, '0')}.png`);
  for (const name of names) binary.set(name, null);
  images.set('/work/sample.png', await imageFixture('png'));
  s.tick(h); s.open('sample.png', h); await idle();
  assert.ok(s.activeFile().image);
  assert.deepEqual(imageCalls.filter(([op]) => op === 'remove'), [['remove', names[0]]]);
  assert.equal(binary.size, count);
  assert.ok([...binary.keys()].reduce((n, name) => n + Number(name.split('-')[1]), 0) <= 100 * MiB);
});

for (const stamp of ['first', 'touched']) test(`image reload republishes an evicted cache file with a ${stamp === 'first' ? 'matching' : 'changed'} stamp`, async () => {
  const { h, idle, advance, images, stamps, binary } = fake(), s = new FileSession();
  const path = '/work/sample.png', png = await imageFixture('png');
  images.set(path, png);
  s.tick(h); s.open('sample.png', h); await idle();
  const original = s.activeFile().image, name = original.path.split('/').at(-1);
  assert.ok(binary.delete(name), 'simulate eviction by another preview');
  stamps.set(path, stamp);

  advance(10_001); s.poll(h); await idle();
  const restored = s.activeFile().image;
  assert.equal(restored.hash, original.hash);
  assert.equal(restored.stamp, stamp);
  assert.notEqual(restored.path, original.path, 'use a new path if native decoding already missed the old one');
  assert.ok(binary.get(restored.path.split('/').at(-1))?.equals(png), 'the returned cache path contains the image again');
});

test('standalone SVGs use author colors, normalized dimensions and independent image zoom', async () => {
  const { h, idle, palette, actions, images, binary } = fake(), s = new FileSession('130');
  s.tick(h); await idle();
  const paint = `<style>rect { fill: #16a8dd }</style><rect width="100" height="40" stroke="#f05522"/>`;
  const cases = [
    ['width="100px" height="40"', 100, 40],
    ["viewBox='-10, 0, 80, 40'", 80, 40],
    ['width="50%" height="3em" viewBox="0 0 90 30"', 90, 30],
    ['height="60px" viewBox="0 0 2e2 1e2"', 120, 60],
    ['', 300, 150],
  ];
  for (const [i, [attrs, width, height]] of cases.entries()) {
    const path = `cover-${i}.svg`, text = `<?xml version="1.0"?>\n<!-- viewport -->\n<svg ${attrs}>${paint}</svg>`;
    images.set(`/work/${path}`, Buffer.from(text));
    s.open(path, h); await idle();
    assert.equal(s.activeFile().mode, 'image');
    const { image, error } = s.activeFile();
    assert.ok(image, error);
    assert.deepEqual([image.width, image.height, image.format, image.size], [width, height, 'SVG', Buffer.byteLength(text)]);
    assert.match(image.path, /^data\/file-enhance-md\/images\/.*\.svg$/);
    const cached = binary.get(image.path.split('/').at(-1)).toString();
    assert.match(cached, new RegExp(`width=['\"]${width}['\"]`));
    assert.match(cached, new RegExp(`height=['\"]${height}['\"]`));
    assert.ok(cached.includes(paint), 'not a themed or reserialized diagram');
    assert.match(cached, /xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
    assert.equal(s.imageZoom({ width: 800, height: 500 }).percent, 100);
  }
  palette(light);
  const image = s.activeFile().image, viewport = { width: 800, height: 500 };
  assert.equal(s.zoomImage('in', viewport), true);
  assert.equal(s.imageZoom(viewport).percent, 125);
  assert.equal(s.previewZoom, 130);
  s.prepareGraphics(h);
  assert.equal(s.activeFile().image.path, image.path);
  s.dispatch(h, 'insert'); s.dispatch(h, 'copy');
  assert.deepEqual(actions.slice(0, 3), [['clipboard', '@cover-4.svg'], ['terminal.paste'], ['clipboard', '@cover-4.svg']]);
});

test('SVG preview hashes the original bytes and caches UTF-8 without changing Unicode artwork', async () => {
  const { h, idle, images, binary } = fake(), s = new FileSession();
  const artwork = '<svg width="40" height="20"><text x="2" y="12">图 🐈</text></svg>';
  const source = `\ufeff${artwork}`;
  images.set('/work/utf8.svg', Buffer.from(source, 'utf8'));
  images.set('/work/utf16.svg', Buffer.from(source, 'utf16le'));
  s.syncLocation(h);
  let cachePath;
  for (const path of ['utf8.svg', 'utf16.svg']) {
    s.open(path, h); await idle();
    const { image, error } = s.activeFile();
    assert.ok(image, error);
    assert.equal(image.hash, createHash('sha256').update(images.get(`/work/${path}`)).digest('hex'));
    const cached = binary.get(image.path.split('/').at(-1));
    assert.match(cached.toString('utf8'), /<text x="2" y="12">图 🐈<\/text>/);
    if (cachePath) assert.equal(image.path, cachePath, 'both encodings normalize to the same cached bytes');
    cachePath = image.path;
    s.toggleView(h); await idle();
    assert.equal(s.activeFile().text, source);
  }
});

test('standalone SVG previews strip public DOCTYPEs without changing author colors or source', async () => {
  const { h, idle, images, binary } = fake(), s = new FileSession();
  const paint = '<rect width="32" height="16" fill="#16a8dd" stroke="#f05522"/>';
  const source = `<?xml version="1.0"?>\n<!-- Generated by Graphviz -->\n<!DOCTYPE svg PUBLIC
    '-//W3C//DTD SVG 1.1//EN' 'http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd'>\n<svg viewBox="0 0 32 16">${paint}</svg>`;
  images.set('/work/export.svg', Buffer.from(source));
  s.tick(h); s.open('export.svg', h); await idle();
  const { image, error } = s.activeFile();
  assert.ok(image, error);
  assert.deepEqual([image.width, image.height, image.size], [32, 16, Buffer.byteLength(source)]);
  const cached = binary.get(image.path.split('/').at(-1)).toString();
  assert.doesNotMatch(cached, /<!DOCTYPE|svg11\.dtd/);
  assert.ok(cached.includes(paint));
  s.toggleView(h); await idle();
  assert.equal(s.activeFile().text, source);
});

test('SVG DOCTYPEs with internal subsets are rejected without blocking Source View', async () => {
  const { h, idle, images, binary } = fake(), s = new FileSession();
  s.tick(h); await idle();
  for (const declaration of ['<!DOCTYPE svg [<!ENTITY paint "red">]>',
    '<!DOCTYPE svg SYSTEM "svg11.dtd" []>']) {
    const source = `${declaration}\n<svg><rect width="32" height="16" fill="red"/></svg>`;
    images.set('/work/subset.svg', Buffer.from(source));
    s.open('subset.svg', h); await idle();
    assert.match(s.activeFile().error, /internal DTD subset/);
    assert.equal(binary.size, 0);
    s.toggleView(h); await idle();
    assert.equal(s.activeFile().mode, 'source');
    assert.equal(s.activeFile().text, source);
  }
});

test('SVG Source View shows the untouched XML and uses exact line-scoped Selection References', async () => {
  const { h, idle, actions, images } = fake(), s = new FileSession();
  const listed = ['<?xml version="1.0"?>', '<svg viewBox="0 0 10 10">', '  <rect width="10" height="10" fill="red"/>', '</svg>'];
  const source = listed.join('\r\n');
  images.set('/work/cover.svg', Buffer.from(source));
  s.tick(h); s.open('cover.svg', h); await idle();
  const original = s.activeFile().image.path;
  s.toggleView(h); await idle();
  assert.equal(s.activeFile().mode, 'source');
  assert.equal(s.activeFile().editor.syntax, 'html');
  assert.equal(s.activeFile().text, source);
  const start = s.activeFile().editor.value.indexOf(listed[2]);
  s.selectSource({ start, end: start + listed[2].length }, h);
  const reference = `@cover.svg:3\n\n\`\`\`xml\n${listed[2]}\n\`\`\``;
  s.dispatch(h, 'copy');
  assert.deepEqual(actions[0], ['clipboard', reference]);
  s.toggleView(h); await idle();
  assert.equal(s.activeFile().image.path, original);
  assert.equal(s.reference().text, '@cover.svg');
});

test('SVG errors leave Source View available, including a bounded prefix of oversized remote files', async () => {
  const { h, idle, move, images, imageCalls, binary } = fake(), s = new FileSession();
  const viewport = 'viewBox="0 0 10 10"';
  for (const [text, error] of [
    ['<svg><path></svg>', /Malformed SVG/],
    ['<?xml invalid?><svg><rect/></svg>', /Malformed SVG/],
    ['<html><svg><rect/></svg></html>', /not an SVG document/],
    [`<svg ${viewport}><foreignObject><div/></foreignObject></svg>`, /no supported drawable/],
    ['<svg viewBox="0 0 20 0"><rect/></svg>', /Invalid SVG viewBox/],
    [`<svg ${viewport}><image href="file:///somewhere/icon.png"/></svg>`, /external or unsupported resources/],
  ]) {
    images.set('/work/bad.svg', Buffer.from(text));
    s.tick(h); s.open('bad.svg', h); await idle();
    assert.match(s.activeFile().error, error);
    s.toggleView(h); await idle();
    assert.equal(s.activeFile().text, text);
  }
  assert.equal(binary.size, 0);
  move({ cwd: '/remote', on: 'ssh-sample', space: 'ssh-sample/1' });
  const large = Buffer.alloc(6 * MiB, 32);
  large.write('<svg><rect fill="orange"/>');
  images.set('/remote/big.svg', large);
  s.syncLocation(h); s.open('big.svg', h); await idle();
  assert.match(s.activeFile().error, /6.0 MiB.*limit 5.0 MiB/);
  imageCalls.length = 0;
  s.toggleView(h); await idle();
  assert.equal(s.activeFile().mode, 'source');
  assert.match(s.activeFile().text, /^<svg><rect fill="orange"/);
  assert.equal(s.activeFile().banner, 'Large SVG · showing the beginning of the source.');
  assert.deepEqual(imageCalls, [['stat', '/remote/big.svg', 'ssh-sample'], ['chunk', '/remote/big.svg', 'ssh-sample', 0, 1]]);
  assert.equal(binary.size, 0);
});

test('open SVG refreshes its Preview and Source View without discarding a Source Selection', async () => {
  const env = fake({ watching: true }), { h, idle, images, stamps, binary } = env, s = new FileSession();
  const path = '/work/drawing.svg';
  const svg = color => `<svg viewBox="0 0 24 12">\n <rect width="24" height="12" fill="${color}"/>\n</svg>`;
  images.set(path, Buffer.from(svg('tomato')));
  s.tick(h); s.open('drawing.svg', h); await idle();
  const initial = s.activeFile().image.path;
  images.set(path, Buffer.from(svg('orange'))); stamps.set(path, 'changed');
  env.watch.resolve([path]); await idle();
  assert.notEqual(s.activeFile().image.path, initial);
  s.toggleView(h); await idle();
  assert.equal(s.activeFile().text, svg('orange'));
  s.selectSource({ start: 28, end: 40 }, h);
  images.set(path, Buffer.from(svg('violet'))); stamps.set(path, 'next');
  env.watch.resolve([path]); await idle();
  assert.equal(s.activeFile().text, svg('orange'));
  s.selectSource({ start: 28, end: 28 }, h);
  assert.equal(s.activeFile().text, svg('violet'));
  s.toggleView(h); await idle();
  assert.match(binary.get(s.activeFile().image.path.split('/').at(-1)).toString(), /fill="violet"/);
  s.close();
});

test('SVG and raster cache entries share the same oldest-first file limit', async () => {
  const { h, idle, images, binary, imageCalls } = fake(), s = new FileSession();
  const names = Array.from({ length: 64 }, (_, i) => `${2000 + i}-239-${i.toString(16).padStart(64, '0')}.${i === 0 ? 'svg' : 'png'}`);
  for (const name of names) binary.set(name, null);
  images.set('/work/cover.svg', Buffer.from('<svg><rect width="16" height="16" fill="gold"/></svg>'));
  s.tick(h); s.open('cover.svg', h); await idle();
  const { image } = s.activeFile();
  assert.ok(image, s.activeFile().error);
  const name = image.path.split('/').at(-1), bytes = binary.get(name);
  assert.ok(name.endsWith(`${createHash('sha256').update(bytes).digest('hex')}.svg`));
  assert.deepEqual(imageCalls.filter(([op]) => op === 'remove'), [['remove', names[0]]]);
  assert.equal(binary.size, 64);
});

test('check mode never reads or writes image data or touches the cache', async () => {
  const env = fake(), { h, idle, imageCalls } = env, s = new FileSession();
  s.tick(h); await idle();
  env.checking(true);
  s.open('sample.png', h); s.open('sample.svg', h); s.poll(h);
  await idle();
  assert.deepEqual(imageCalls, []);
});
