import { isImage } from './raster.js';

const unescapeMarkdown = text => text.replace(/\\([!-/:-@[-`{-~])/g, '$1');
const scopeError = 'Image path must stay inside the workspace';

function resolveImagePath(destination, filePath) {
  const raw = unescapeMarkdown(destination);
  if (/^[a-z][a-z\d+.-]*:/i.test(raw) && !/^[a-z]:/i.test(raw)) return null;
  let decoded;
  try { decoded = decodeURIComponent(raw); }
  catch { return { error: 'Invalid percent encoding in image path' }; }
  if (/^[\\/]|:/.test(decoded)) return { error: scopeError };
  if (/[\x00-\x1f\x7f]/.test(decoded)) return { error: 'Invalid image path' };
  const parts = filePath.split('/').slice(0, -1);
  for (const part of decoded.split(/[\\/]/)) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (!parts.length) return { error: scopeError };
      parts.pop();
    } else {
      // Avoid ambiguous Windows dot/space aliases such as ".. ".
      if (/^[. ]+$/.test(part)) return { error: 'Invalid image path' };
      parts.push(part);
    }
  }
  const path = parts.join('/');
  if (!isImage(path) || /[\\/]$/.test(decoded)) return { error: 'Unsupported image format' };
  return { path };
}

// Match a complete standalone image line, not general inline Markdown. Capture
// a balanced alt label and destination; backslash escapes skip delimiters.
export function inlineImage(line, filePath) {
  const open = /^ {0,3}!\[/.exec(line);
  if (!open) return null;
  const altStart = open[0].length;
  const balanced = (start, open, close, stopAtSpace) => {
    let depth = 0;
    for (let i = start; i < line.length; i++) {
      const c = line[i];
      if (c === '\\' && /^[!-/:-@[-`{-~]$/.test(line[i + 1] ?? '')) { i++; continue; }
      if (c === close && depth === 0) return i;
      if (c === open) depth++;
      if (c === close) depth--;
      if (stopAtSpace && /[ \t]/.test(c)) return depth === 0 ? i : -1;
    }
    return -1;
  };
  const altEnd = balanced(altStart, '[', ']', false);
  if (altEnd < 0 || line[altEnd + 1] !== '(') return null;
  let i = altEnd + 2;
  const space = () => { const start = i; while (line[i] === ' ' || line[i] === '\t') i++; return i > start; };
  space();
  const angle = line[i] === '<', start = i + Number(angle);
  const end = angle ? balanced(start, '<', '>', false) : balanced(start, '(', ')', true);
  if (end <= start) return null;
  const destination = line.slice(start, end);
  i = end + Number(angle);
  const separated = space();
  let title;
  if (line[i] !== ')') {
    const quote = line[i];
    if (!separated || !['"', "'", '('].includes(quote)) return null;
    const close = balanced(i + 1, quote === '(' ? '(' : null, quote === '(' ? ')' : quote, false);
    if (close < 0) return null;
    title = unescapeMarkdown(line.slice(i + 1, close));
    i = close + 1;
    space();
  }
  if (line[i] !== ')' || line.slice(i + 1).trim()) return null;
  const resolved = resolveImagePath(destination, filePath);
  if (!resolved) return null;
  const alt = unescapeMarkdown(line.slice(altStart, altEnd)).trim();
  const name = resolved.path?.split('/').at(-1) ?? destination.split(/[\\/]/).filter(Boolean).at(-1) ?? 'Image';
  return { ...resolved, alt, title, name };
}

export function inlineImageLayout(asset, width, zoom) {
  if (!asset) return { width };
  const scale = Math.min(1, Math.max(1, width - 16) / asset.width, 320 / asset.height) * zoom;
  const imageWidth = Math.max(1, Math.round(asset.width * scale)), imageHeight = Math.max(1, Math.round(asset.height * scale));
  return { width: Math.max(width, imageWidth + 16), imageWidth, imageHeight };
}

export const inlineViewerProps = (block, asset) => ({ overlayMode: 'lightbox', path: block.path, imageAsset: asset });
