import { renderMermaidSVG } from '../beautiful-mermaid.js';
import { hasDynamicSvgCss, mixHex, normalizeHex, rasterSvg, staticSvg, svgHash, svgOptions } from './static-svg.js';

const types = { graph: 'Flowchart', flowchart: 'Flowchart', sequencediagram: 'Sequence', statediagram: 'State',
  'statediagram-v2': 'State', classdiagram: 'Class', erdiagram: 'Entity relationship', xychart: 'XY chart', 'xychart-beta': 'XY chart' };

export function diagramPalette(t = {}, dark = true) {
  const bg = normalizeHex(t.background, dark ? '#161b22' : '#f8fafc');
  const fg = normalizeHex(t.foreground, dark ? '#e6edf3' : '#1e293b');
  // Secondary text includes sequence messages. Bias towards readable foreground
  // rather than the renderer's low-contrast edge label default or the UI's dim token.
  const muted = mixHex(fg, 88, bg, 12);
  return { bg, fg, muted, accent: normalizeHex(t.accent, fg), surface: normalizeHex(t.raised ?? t.surface, dark ? '#242c36' : '#e9eff6') };
}

function malformed(title, input) {
  const statements = input.split('\n').slice(1)
    .map(line => line.replace(/"(?:[^"\\]|\\.)*"/g, '""')
      .replace(/\|[^|\n]*\|/g, '||').replace(/%%.*$/, '').trim()).filter(Boolean);
  if (title === 'XY chart') {
    const series = statements.filter(line => /^(?:bar|line)\b/.test(line));
    return !series.length || series.some(line => {
      const values = /^(?:bar|line)(?:\s+"(?:[^"\\]|\\.)*")?\s+\[([^\]]+)\]\s*$/.exec(line)?.[1]?.split(',');
      return !values || values.some(value => !value.trim() || !Number.isFinite(Number(value)));
    });
  }
  if (title !== 'Flowchart') return false;
  return statements.some(line => {
    if (/^(?:classDef|class|style|linkStyle|subgraph|direction|click)\b/.test(line)) return false;
    const tail = line.replace(/\b([\w-]+)>[^\]\n]+\]/g, '$1[]');
    if (/(?:--+>|==+>|-\.->)\s*;?$/.test(tail)) return true;
    const brackets = [], expected = { ']': '[', '}': '{', ')': '(' };
    for (const c of tail) {
      if ('[{('.includes(c)) brackets.push(c);
      else if (expected[c] && brackets.pop() !== expected[c]) return true;
    }
    return brackets.length > 0;
  });
}

function layout(block, palette, render) {
  const source = block.source.replace(/\r\n?/g, '\n');
  // Strip comment-only lines before detection: the upstream router looks at the
  // first line even though the individual parsers skip Mermaid comments.
  const input = source.replace(/^[ \t]*%%[^\n]*(?:\n|$)/gm, '').trim();
  const header = input.split(/[\s;]/)[0];
  const title = Object.hasOwn(types, header.toLowerCase()) ? types[header.toLowerCase()] : null;
  const fail = notice => ({ status: 'fallback', title: title ?? 'Mermaid', notice });
  if (block.incomplete) return fail('Diagram fence extends beyond the preview limit.');
  if (!header) return fail('Syntax error · empty Mermaid definition.');
  if (!title) return fail(`Unsupported diagram type · ${header.slice(0, 48)}`);
  if (input.length > 24_000 || input.split('\n').length > 300) return fail('Diagram is too large to render inline.');
  if (malformed(title, input)) return fail('Syntax error · incomplete or invalid diagram statement.');
  try {
    // The bundled XY parser accepts unnamed series only. Normalize the render
    // input while retaining the names in the Markdown fence and its Reference.
    const renderInput = title === 'XY chart'
      ? input.replace(/^([ \t]*(?:bar|line))[ \t]+"(?:[^"\\\n]|\\.)*"[ \t]+(?=\[)/gm, '$1 ')
      : input;
    const rawSvg = render(renderInput, { ...svgOptions, ...palette });
    const asset = staticSvg(rawSvg);
    // An empty canvas is emitted for some malformed definitions the permissive
    // upstream parser doesn't reject. Treat that as a readable source fallback.
    const geometry = asset.svg.replace(/<defs>[\s\S]*?<\/defs>/g, '');
    if (!/<text\b[^>]*>[^<]+<|<(?:path|line|polygon|polyline)\b/.test(geometry)) {
      return fail('Syntax error · no drawable diagram content.');
    }
    return { ...asset, status: 'graphic', title };
  } catch (error) {
    const reason = String(error.message ?? error).split('\n')[0].slice(0, 110);
    return fail(`Could not render · ${reason}`);
  }
}

function recent(map, key) {
  const value = map.get(key);
  if (map.delete(key)) map.set(key, value);
  return value;
}

function remember(map, key, value, max) {
  map.set(key, value);
  if (map.size > max) map.delete(map.keys().next().value);
}

export function previewAssetProps(asset) {
  if (asset?.status !== 'graphic') return null;
  const { path, width, height, title, status, palette } = asset;
  return { path, width, height, title, status, palette };
}

export function matchingPreview(asset, palette) {
  return asset?.status === 'graphic' && asset.palette === palette &&
    /^data\/file-enhance-md\/[\da-f]{16}\.svg$/.test(asset.path) && asset.width > 0 && asset.height > 0;
}

// Share bounded raw layouts and finished rasters, not in-flight promises: a
// native host task can be cancelled when its particular overlay closes.
export class DiagramAssets {
  constructor(render = renderMermaidSVG) {
    this.render = render;
    this.layouts = new Map();
    this.items = new Map();
  }

  async get(block, palette, host, density = 1.25, seed) {
    const paletteKey = JSON.stringify(palette), check = host.checking();
    const identity = JSON.stringify([block.source, paletteKey, !!block.incomplete]);
    const key = JSON.stringify(['static-raster-v3', identity, density]);
    let source = !check && recent(this.layouts, identity);
    const cached = !check && recent(this.items, key);
    if (cached) return cached;
    if (!source && !check && matchingPreview(seed, paletteKey)) {
      // The raw LRU can evict an old diagram that is still mounted. Its static
      // Preview file is already laid out too; recover geometry without ELK.
      try {
        const svg = await host.readCache(seed.path);
        if (svg?.startsWith('<svg ') && !hasDynamicSvgCss(svg)) source = { ...seed, svg };
      } catch { /* The mounted Preview remains usable despite a cache failure. */ }
      if (!source) return seed;
    }
    if (!source) source = layout(block, palette, this.render);
    if (!check) remember(this.layouts, identity, source, 96);
    if (source.status !== 'graphic') return source;
    const { status, title, width, height } = source;
    const variant = { status, title, width, height, palette: paletteKey,
      svg: rasterSvg(source, density), path: `data/file-enhance-md/${svgHash(key)}.svg` };
    if (check) return variant;
    const published = await this.publish(variant, host);
    if (published.status === 'graphic') remember(this.items, key, published, 128);
    return published;
  }

  async publish(asset, host) {
    if (asset.status !== 'graphic') return asset;
    try {
      const old = await host.readCache(asset.path);
      if (old !== asset.svg) {
        try { await host.writeCache(asset.path, asset.svg, old); }
        catch (error) { if (await host.readCache(asset.path) !== asset.svg) throw error; }
      }
      return asset; // In particular, do not expose path until the write completes.
    } catch {
      return { status: 'fallback', title: asset.title, notice: 'Graphic cache unavailable · showing source.' };
    }
  }
}
