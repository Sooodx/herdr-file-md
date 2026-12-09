import { inlineImage } from './inline-images.js';

// All offsets are UTF-16 and all ranges are half-open; line coordinates are inclusive.
export function linesOf(text) {
  const lines = [];
  let offset = 0;
  for (const match of text.matchAll(/\r\n|\n|\r/g)) {
    lines.push({ text: text.slice(offset, match.index), offset });
    offset = match.index + match[0].length;
  }
  lines.push({ text: text.slice(offset), offset });
  return lines;
}

export function lineAt(lines, offset) {
  let lo = 0, hi = lines.length;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >>> 1;
    if (lines[mid].offset <= offset) lo = mid;
    else hi = mid;
  }
  return lo + 1;
}

function metadataOf(lines) {
  const fields = [];
  for (const { text } of lines) {
    const field = /^(?:"([^"]+)"|'([^']+)'|([\w.-][^:]*?))\s*:(?:[ \t]+(.*)|\s*)$/.exec(text);
    if (field) {
      const value = field[4]?.trim() ?? '';
      fields.push({ key: field[1] ?? field[2] ?? field[3], value: /^[|>][\d+-]*$/.test(value) ? '' : value });
    } else if (fields.length && /^\s+\S/.test(text) && !/^\s+#/.test(text)) {
      const last = fields.at(-1);
      last.value = [last.value, text.trim()].filter(Boolean).join(' ');
    }
  }
  return fields;
}

export function parseDocument(text, truncated = false, filePath = '') {
  const lines = linesOf(text), blocks = [];
  const pos = i => lines[i]?.offset ?? text.length;
  let first = 0, frontmatter = null;
  if (/^\uFEFF?---[ \t]*$/.test(lines[0].text)) {
    const close = lines.findIndex(({ text }, i) => i > 0 && /^(---|\.\.\.)[ \t]*$/.test(text));
    if (close > 0) {
      first = close + 1;
      frontmatter = { fields: metadataOf(lines.slice(1, close)), startLine: 1, endLine: first, start: 0, end: pos(first) };
    }
  }
  function prose(start, end) {
    const slice = text.slice(pos(start), pos(end));
    if (!slice.trim()) return;
    blocks.push({ kind: 'prose', id: `p${start}`, start: pos(start), end: pos(end), startLine: start + 1,
      endLine: lineAt(lines, pos(end) - 1), text: slice });
  }
  // Consume ordinary fences too, so examples can contain shorter Mermaid fences.
  // Quoted and indented code stay in the Markdown TextView.
  let proseStart = first;
  for (let i = first; i < lines.length; i++) {
    const line = lines[i].text;
    const open = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (!open || (open[1][0] === '`' && open[2].includes('`'))) {
      // These literal HTML sections can contain otherwise standalone-looking
      // lines. Leave them (and all ordinary raw HTML) in the prose renderer.
      const raw = /^ {0,3}(<!--|<!\[CDATA\[|<img(?=[\s/>]|$)|<(pre|style|script|textarea)(?=[\s>]|$))/i.exec(line);
      if (raw) {
        const close = raw[1] === '<!--' ? /-->/ : raw[1] === '<![CDATA[' ? /\]\]>/ :
          raw[2] ? new RegExp(`</${raw[2]}\\s*>`, 'i') : />/;
        while (i < lines.length && !close.test(lines[i].text)) i++;
        continue;
      }
      const image = (!truncated || i + 1 < lines.length) && inlineImage(line, filePath);
      if (image) {
        prose(proseStart, i);
        blocks.push({ kind: 'image', id: `i${i}`, start: pos(i), end: pos(i + 1), startLine: i + 1,
          endLine: i + 1, ...image });
        proseStart = i + 1;
      }
      continue;
    }
    let close = i + 1;
    const endFence = new RegExp(`^ {0,3}${open[1][0]}{${open[1].length},}[ \\t]*$`);
    while (close < lines.length && !endFence.test(lines[close].text)) close++;
    if (/^mermaid(?:\s|$)/i.test(open[2].trim())) {
      prose(proseStart, i);
      const closed = close < lines.length;
      const last = closed ? close : lineAt(lines, text.length - 1) - 1;
      blocks.push({ kind: 'diagram', id: `d${i}`, start: pos(i), end: pos(last + 1), startLine: i + 1,
        endLine: last + 1, source: text.slice(pos(i + 1), pos(close)).replace(/(?:\r\n|\n|\r)$/, ''),
        incomplete: truncated && !closed });
      proseStart = close + 1;
    }
    i = close;
  }
  prose(proseStart, lines.length);
  return { frontmatter, blocks };
}

const aliases = { md: 'markdown', ts: 'js', tsx: 'js', mts: 'js', cts: 'js', jsx: 'js', mjs: 'js', toml: 'yaml', jsonc: 'json', svelte: 'html', vue: 'html', svg: 'html' };
export function fileType(path) {
  const name = path.split('/').at(-1).toLowerCase();
  const ext = /\.([a-z0-9_+-]+)$/.exec(name)?.[1] ?? 'txt';
  return { markdown: ext === 'md' || ext === 'markdown', language: ext === 'svg' ? 'xml' : ext, syntax: aliases[ext] ?? ext };
}

export function fileContent(path, text, error = null) {
  if (!error && text === null) error = 'This file is no longer available';
  if (!error && text.includes('\0')) error = 'Binary file · no text preview';
  if (error) return { error, text: null };
  const full = text.length;
  text = text.slice(0, 400_000);
  // Do not cut in the middle of a surrogate pair.
  if (full > text.length) text = text.replace(/[\uD800-\uDBFF]$/, '');
  const truncated = full > text.length;
  const type = fileType(path);
  return { ...type, text, truncated, lines: linesOf(text), editorText: text.replace(/\r\n?/g, '\n'),
    document: type.markdown ? parseDocument(text, truncated, path) : null };
}
