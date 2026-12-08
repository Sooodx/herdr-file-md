// Resolves the pinned renderer's generated CSS (not a general CSS parser).
const localFont = 'Noto Sans CJK SC';
const fontStack = "'Noto Sans CJK SC', 'Noto Sans SC', 'Microsoft YaHei', 'PingFang SC', 'Noto Sans', 'DejaVu Sans', sans-serif";

export function normalizeHex(value, fallback = null) {
  if (/^#[0-9a-f]{6}$/i.test(value)) return value.toLowerCase();
  if (/^#[0-9a-f]{3}$/i.test(value)) return '#' + [...value.slice(1).toLowerCase()].map(c => c + c).join('');
  if (/^#[0-9a-f]{8}$/i.test(value)) return value.slice(0, 7).toLowerCase();
  return fallback;
}

function channels(hex) {
  const full = normalizeHex(hex);
  if (!full) throw new Error(`Expected an opaque hex color, got ${hex}`);
  return full.slice(1).match(/../g).map(c => parseInt(c, 16));
}

export function mixHex(hexA, weightA, hexB, weightB = 100 - weightA) {
  const a = channels(hexA), b = channels(hexB), total = weightA + weightB;
  return '#' + a.map((c, i) => Math.round((c * weightA + b[i] * weightB) / total).toString(16).padStart(2, '0')).join('');
}

// Find the matching ')' and split only the outer arguments (var fallbacks can nest).
function argsOf(text, start) {
  const args = [];
  let depth = 1, field = start;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (c === '(') depth++;
    if (c === ')' && --depth === 0) return { args: [...args, text.slice(field, i).trim()], end: i + 1 };
    if (c === ',' && depth === 1) {
      args.push(text.slice(field, i).trim());
      field = i + 1;
    }
  }
  throw new Error('Unbalanced SVG color expression');
}

const dynamicCss = /\b(?:var|color-mix)\(|@import/;
const presentationAttrs = new Set(['style', 'fill', 'stroke', 'color', 'stop-color', 'flood-color', 'lighting-color',
  'opacity', 'fill-opacity', 'stroke-opacity', 'stroke-width', 'stop-opacity', 'flood-opacity',
  'font-family', 'font-size', 'font-weight', 'text-anchor', 'filter', 'clip-path', 'mask', 'marker-start', 'marker-mid', 'marker-end']);

function mapSvgCss(svg, map) {
  // Walk markup, not text nodes. `data-label`, `aria-label`, and other non-style
  // attributes also carry user text and must not be parsed as CSS.
  const markup = /(<style\b(?:[^>"']|"[^"]*"|'[^']*')*>)([\s\S]*?)(<\/style\s*>)|<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\/?[a-z][\w:.-]*(?:[^<>"']|"[^"]*"|'[^']*')*>/gi;
  return svg.replace(markup, (tag, start, css, end) => {
    if (start) return start + map(css) + end;
    if (tag.startsWith('<!')) return tag;
    return tag.replace(/(\s([\w:.-]+)\s*=\s*)(?:"([^"]*)"|'([^']*)')/g, (attribute, prefix, name, double, single) => {
      if (!presentationAttrs.has(name)) return attribute;
      const quote = double == null ? "'" : '"';
      return prefix + quote + map(double ?? single) + quote;
    });
  });
}

export function hasDynamicSvgCss(svg) {
  let found = false;
  mapSvgCss(svg, css => { found ||= dynamicCss.test(css); return css; });
  return found;
}

export function staticSvg(svg) {
  const vars = new Map();
  const collect = css => {
    for (const [, name, value] of css.matchAll(/(--[\w-]+)\s*:\s*([^;]+)/g)) vars.set(name, value.trim());
  };
  svg = svg.replace(/^<svg\b[^>]*>/, tag => tag.replace(/ style="([^"]*)"/, (_, css) => {
    collect(css);
    return '';
  }));
  svg = svg.replace(/<style>([\s\S]*?)<\/style>/g, (_, css) => {
    const plain = css.replace(/^\s*@import\b[^\n]*/gm, '').replace(/\bsvg\s*\{([^}]*)\}/, (_, definitions) => {
      collect(definitions);
      return '';
    }).trim();
    return plain ? `<style>\n${plain.replaceAll("'Noto Sans CJK SC', system-ui, sans-serif", fontStack)}\n</style>` : '';
  });

  function resolve(text) {
    const calls = /\b(var|color-mix)\(/g;
    let out = '', cursor = 0;
    for (let call; (call = calls.exec(text));) {
      const { args, end } = argsOf(text, calls.lastIndex);
      out += text.slice(cursor, call.index);
      if (call[1] === 'var') {
        const value = vars.get(args[0]) ?? args[1];
        if (value == null) throw new Error(`Unresolved SVG color: ${args[0]}`);
        out += resolve(value);
      } else {
        if (args.length !== 3 || args[0] !== 'in srgb') throw new Error('Expected a two-color sRGB mix');
        const stops = args.slice(1).map(arg => {
          const [, hex, percent] = resolve(arg).match(/^(#[\da-f]+)(?:\s+([\d.]+)%)?$/i) ?? [];
          return { hex: hex ?? '', weight: percent == null ? null : Number(percent) };
        });
        const [a, b] = stops;
        const wa = a.weight ?? (b.weight == null ? 50 : 100 - b.weight);
        const wb = b.weight ?? 100 - wa;
        if (wa + wb < 100) throw new Error('Expected an opaque SVG color mix');
        out += mixHex(a.hex, wa, b.hex, wb);
      }
      cursor = calls.lastIndex = end;
    }
    return out + text.slice(cursor);
  }

  // CSS backgrounds on the SVG root aren't painted by resvg. Use a real rect.
  const [, w, h] = svg.match(/viewBox="0 0 ([\d.]+) ([\d.]+)"/) ?? [];
  if (!(+w > 0 && +h > 0)) throw new Error('Missing SVG dimensions');
  const background = resolve('var(--bg)');
  svg = mapSvgCss(svg, css => {
    if (!dynamicCss.test(css)) return css;
    const flat = resolve(css);
    if (dynamicCss.test(flat)) throw new Error('Dynamic CSS left in SVG');
    return flat;
  }).replace(/^(<svg\b[^>]*>)/, `$1\n<rect width="${w}" height="${h}" fill="${background}"/>`);
  return { svg, width: +w, height: +h };
}

export function rasterSvg({ svg, width, height }, density) {
  // Density changes only the intrinsic raster size, never geometry or theme.
  const scale = Math.min(density, 2400 / Math.max(width, height), Math.sqrt(3_000_000 / (width * height)));
  const w = Math.max(1, Math.floor(width * scale)), h = Math.max(1, Math.floor(height * scale));
  return svg.replace(/^<svg\b[^>]*>/, tag => tag
    .replace(/\bwidth="[^"]+"/, `width="${w}"`)
    .replace(/\bheight="[^"]+"/, `height="${h}"`));
}

export const svgOptions = { font: localFont, transparent: true, padding: 12, nodeSpacing: 22, layerSpacing: 24 };

// Stable hash with two independent 32-bit accumulators in a DOM-less runtime.
export function svgHash(text) {
  let a = 0x811c9dc5, b = 0x9e3779b9;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193);
    b = Math.imul(b ^ c, 0x85ebca77);
  }
  return [a, b].map(x => (x >>> 0).toString(16).padStart(8, '0')).join('');
}
