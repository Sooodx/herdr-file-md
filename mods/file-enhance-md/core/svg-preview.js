import { Buffer } from 'buffer';

// Standalone SVGs use the native static renderer, not the Mermaid palette adapter.
const SVG_NS = 'http://www.w3.org/2000/svg';
const nonPainting = new Set(['defs', 'style', 'title', 'desc', 'metadata', 'clipPath', 'mask', 'pattern', 'marker', 'symbol', 'foreignObject']);
const painting = new Set(['path', 'rect', 'circle', 'ellipse', 'polygon', 'polyline', 'line', 'text', 'tspan', 'use', 'image']);
const number = '[+-]?(?:\\d+(?:\\.\\d*)?|\\.\\d+)(?:e[+-]?\\d+)?';
const length = new RegExp(`^(${number})([a-z%]*)$`, 'i');
const absoluteUnits = { '': 1, px: 1, in: 96, cm: 96 / 2.54, mm: 96 / 25.4, q: 96 / 101.6, pt: 96 / 72, pc: 16 };
const relativeUnits = new Set(['%', 'em', 'ex', 'rem', 'ch', 'vw', 'vh', 'vmin', 'vmax']);
const viewBox = new RegExp(`^(${number})(?:\\s*,\\s*|\\s+)(${number})(?:\\s*,\\s*|\\s+)(${number})(?:\\s*,\\s*|\\s+)(${number})$`, 'i');
const entity = /&(?:#x[\da-fA-F]+|#\d+|amp|quot|apos|lt|gt);/g;
const references = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>' };

function malformed() { throw new Error('Malformed SVG XML'); }

function decodeEntities(text) {
  if (text.replace(entity, '').includes('&')) malformed();
  return text.replace(entity, ref => {
    const key = ref.slice(1, -1);
    if (key[0] !== '#') return references[key];
    const point = key[1] === 'x' ? parseInt(key.slice(2), 16) : Number(key.slice(1));
    if (![9, 10, 13].includes(point) && !(point >= 32 && point <= 0xd7ff) &&
        !(point >= 0xe000 && point <= 0xfffd) && !(point >= 0x10000 && point <= 0x10ffff)) malformed();
    return String.fromCodePoint(point);
  });
}

function checkCss(css) {
  if (/@import\b/i.test(css)) throw new Error('SVG uses external styles');
  for (const [, href] of css.matchAll(/\burl\(\s*([^)]+)\)/gi)) checkResource(href.trim().replace(/^(?:"(.*)"|'(.*)')$/, '$1$2'));
}

function checkResource(href) {
  href = href.trim();
  if (!href || href.startsWith('#') || /^data:image\/(?:png|jpeg|gif|webp|bmp);base64,/i.test(href)) return;
  throw new Error('SVG uses external or unsupported resources');
}

function scanSvg(text) {
  if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/.test(text)) malformed();
  const tokens = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|<!DOCTYPE\b|<\/?([\p{L}_:][\p{L}\p{N}\p{M}_.:\-]*)(?:[^'"<>]|"[^"]*"|'[^']*')*>/gu;
  // Parse just an external identifier (if present), never an internal subset.
  const declaration = /<!DOCTYPE[\t\r\n ]+svg(?:[\t\r\n ]+(?:SYSTEM|PUBLIC[\t\r\n ]+(?:"[^"]*"|'[^']*'))[\t\r\n ]+(?:"[^"]*"|'[^']*'))?[\t\r\n ]*>/y;
  const stack = [];
  let cursor = 0, root, doctype, visible = false;
  function textNode(value) {
    if (!stack.length) {
      if (!/^[\t\r\n ]*$/.test(value)) malformed();
    } else {
      if (/[<]|\]\]>/.test(value)) malformed();
      const decoded = decodeEntities(value);
      if (stack.at(-1).local === 'style') checkCss(decoded);
    }
  }
  for (let token; (token = tokens.exec(text));) {
    textNode(text.slice(cursor, token.index));
    const [tag, name] = token;
    cursor = tokens.lastIndex;
    if (tag === '<!DOCTYPE') {
      if (root || doctype) malformed();
      declaration.lastIndex = token.index;
      if (!declaration.test(text)) throw new Error('Invalid SVG DOCTYPE or unsupported internal DTD subset');
      cursor = tokens.lastIndex = declaration.lastIndex;
      // Strip the entire declaration so the renderer cannot load an external DTD.
      doctype = { start: token.index, end: cursor, value: '' };
      continue;
    }
    if (tag.startsWith('<!--')) { if (tag.slice(4, -3).includes('--') || tag.slice(4, -3).endsWith('-')) malformed(); continue; }
    if (tag.startsWith('<![CDATA[')) {
      if (!stack.length) malformed();
      if (stack.at(-1).local === 'style') checkCss(tag.slice(9, -3));
      continue;
    }
    if (tag.startsWith('<?')) {
      if (/^<\?xml-stylesheet\b/i.test(tag)) throw new Error('SVG uses external styles');
      if (/^<\?xml\b/i.test(tag) && (token.index !== 0 ||
          !/^<\?xml\s+version\s*=\s*(['"])1\.[01]\1(?:\s+encoding\s*=\s*(['"])[A-Za-z][\w.-]*\2)?(?:\s+standalone\s*=\s*(['"])(?:yes|no)\3)?\s*\?>$/.test(tag))) malformed();
      continue;
    }
    if (tag.startsWith('</')) {
      if (!/^[\t\r\n ]*>$/.test(tag.slice(name.length + 2)) || stack.pop()?.name !== name) malformed();
      continue;
    }
    const empty = tag.endsWith('/>');
    const attrs = new Map(), from = name.length + 1, to = tag.length - (empty ? 2 : 1);
    const attr = /[\t\r\n ]+([\p{L}_:][\p{L}\p{N}\p{M}_.:\-]*)[\t\r\n ]*=[\t\r\n ]*(?:"([^"]*)"|'([^']*)')/uy;
    for (let i = from; i < to;) {
      attr.lastIndex = i;
      const found = attr.exec(tag);
      if (!found || attr.lastIndex > to) { if (!/^[\t\r\n ]*$/.test(tag.slice(i, to))) malformed(); break; }
      const [, key, double, single] = found, raw = double ?? single;
      if (attrs.has(key) || raw.includes('<')) malformed();
      attrs.set(key, { value: decodeEntities(raw), start: i + found[0].length - raw.length - 1, end: attr.lastIndex - 1 });
      i = attr.lastIndex;
    }
    const local = name.split(':').at(-1);
    if (!stack.length) {
      if (root || local !== 'svg') throw new Error('File is not an SVG document');
      const ns = attrs.get(name === 'svg' ? 'xmlns' : `xmlns:${name.slice(0, -4)}`)?.value;
      if (ns !== SVG_NS && (ns !== undefined || name !== 'svg')) throw new Error('Invalid SVG namespace');
      root = { attrs, offset: token.index, insert: token.index + to, needsNamespace: ns === undefined };
    }
    const hidden = Boolean(stack.at(-1)?.hidden || nonPainting.has(local));
    if (!hidden && painting.has(local)) visible = true;
    for (const [key, { value }] of attrs) {
      if ((key === 'href' || key === 'xlink:href' || key === 'src') && local !== 'a') checkResource(value);
      else if (key === 'style' || /^(?:fill|stroke|filter|clip-path|mask|marker(?:-.+)?)$/.test(key)) checkCss(value);
    }
    if (!empty) stack.push({ name, local, hidden });
  }
  textNode(text.slice(cursor));
  if (!root || stack.length) malformed();
  if (!visible) throw new Error('SVG has no supported drawable content');
  return { ...root, doctype };
}

function pixels(attribute) {
  if (!attribute) return null;
  const value = attribute.value.trim().toLowerCase();
  if (value === 'auto') return null;
  const match = length.exec(value), size = Number(match?.[1]), unit = match?.[2];
  if (!Number.isFinite(size) || size <= 0) throw new Error('Invalid SVG dimensions');
  if (relativeUnits.has(unit)) return null;
  if (!Object.hasOwn(absoluteUnits, unit)) throw new Error('Unsupported SVG dimension unit');
  return size * absoluteUnits[unit];
}

export function prepareSvg(source) {
  const text = source.replace(/^\ufeff/, '');
  const { attrs, offset, insert, needsNamespace, doctype } = scanSvg(text);
  const box = attrs.get('viewBox');
  let ratio, boxWidth, boxHeight;
  if (box) {
    const values = viewBox.exec(box.value.trim())?.slice(1).map(Number);
    if (!values?.every(Number.isFinite) || values[2] <= 0 || values[3] <= 0) throw new Error('Invalid SVG viewBox');
    [, , boxWidth, boxHeight] = values;
    ratio = boxWidth / boxHeight;
  }
  let width = pixels(attrs.get('width')), height = pixels(attrs.get('height'));
  if (width === null && height === null) { width = boxWidth ?? 300; height = boxHeight ?? 150; }
  else if (width === null) width = ratio ? height * ratio : 300;
  else if (height === null) height = ratio ? width / ratio : 150;
  if (![width, height].every(n => Number.isFinite(n) && n >= 0.001) || width * height > 64_000_000 || Math.max(width, height) > 32768) {
    throw new Error('SVG dimensions are too large or too small to preview');
  }
  // Beyond stripping the DOCTYPE, only normalize the root viewport and
  // supply a missing SVG namespace. Leave artwork, markup and CSS intact.
  const edits = doctype ? [doctype] : [];
  let extra = needsNamespace ? ` xmlns="${SVG_NS}"` : '';
  for (const [key, value] of Object.entries({ width, height })) {
    const attribute = attrs.get(key), dimension = Number(value.toPrecision(12)).toString();
    if (attribute) edits.push({ start: offset + attribute.start, end: offset + attribute.end, value: dimension });
    else extra += ` ${key}="${dimension}"`;
  }
  if (extra) edits.push({ start: insert, end: insert, value: extra });
  let svg = text;
  for (const { start, end, value } of edits.sort((a, b) => b.start - a.start)) svg = svg.slice(0, start) + value + svg.slice(end);
  svg = svg.replace(/^(<\?xml\s[^?]*?\bencoding\s*=\s*)(["'])[^"']*\2/i, '$1$2UTF-8$2');
  return { width, height, format: 'SVG', extension: 'svg', svg };
}

/** @param {Uint8Array} bytes */
export function decodeSvg(bytes) {
  const a = bytes[0], b = bytes[1];
  if ((a === 0xff && b === 0xfe) || (a === 0xfe && b === 0xff)) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let text = '\ufeff', part = [];
    for (let i = 2; i + 1 < bytes.length; i += 2) {
      part.push(view.getUint16(i, a === 0xff));
      if (part.length === 4096) { text += String.fromCharCode(...part); part = []; }
    }
    return text + String.fromCharCode(...part);
  }
  return Buffer.from(bytes).toString('utf8');
}

/** @param {Uint8Array} bytes */
export function svgPreviewAsset(bytes) {
  const { svg, ...metadata } = prepareSvg(decodeSvg(bytes));
  return { metadata, data: Buffer.from(svg, 'utf8') };
}
