import { lineAt, linesOf } from './document.js';

export function fenced(text, language) {
  let size = 3;
  for (const run of text.matchAll(/`+/g)) size = Math.max(size, run[0].length + 1);
  const ticks = '`'.repeat(size);
  return `${ticks}${language}\n${text}${/[\r\n]$/.test(text) ? '' : '\n'}${ticks}`;
}

function scoped(path, start, end, body, lines = end - start + 1) {
  return { text: `@${path}:${start}${end === start ? '' : `-${end}`}\n\n${body}`, lines };
}

export function diagramReference(path, block) {
  return scoped(path, block.startLine, block.endLine, fenced(block.source, 'mermaid'));
}

function offsets(range, length) {
  if (!Number.isInteger(range?.start) || !Number.isInteger(range.end)) return null;
  const start = Math.min(range.start, range.end), end = Math.max(range.start, range.end);
  return start >= 0 && end <= length && end > start ? { start, end } : null;
}

function quote(text) { return text.split(/\r\n|\n|\r/).map(line => line ? `> ${line}` : '>').join('\n'); }

export function fileReference(file, selection) {
  const { path, content } = file;
  if (selection?.kind === 'source' && content?.text != null) {
    const r = offsets(selection.range, content.editorText.length);
    if (r) {
      // GPUI edits LF text. Translate the column on each line back to disk offsets.
      const editorLines = content.editorLines ??= linesOf(content.editorText);
      const diskOffset = offset => {
        const row = lineAt(editorLines, offset) - 1;
        return content.lines[row].offset + offset - editorLines[row].offset;
      };
      const start = diskOffset(r.start), end = diskOffset(r.end);
      return scoped(path, lineAt(content.lines, start), lineAt(content.lines, end - 1),
        fenced(content.text.slice(start, end), content.language));
    }
  }
  if (selection?.kind === 'preview') {
    const { block, text } = selection;
    let r = offsets(selection.range, block.text.length);
    if (!r) {
      // Prefer a unique literal match. With no reliable mapping, cite the prose
      // block's known bounds instead of guessing which repeated phrase was selected.
      const needle = text.replace(/\r\n?/g, '\n');
      const normalized = block.text.replace(/\r\n?/g, '\n');
      const found = normalized.indexOf(needle);
      if (found >= 0 && found === normalized.lastIndexOf(needle)) {
        const lines = linesOf(normalized);
        return scoped(path, block.startLine + lineAt(lines, found) - 1,
          block.startLine + lineAt(lines, found + needle.length - 1) - 1, quote(text));
      }
      return scoped(path, block.startLine, block.endLine, quote(text), linesOf(text).length);
    }
    const { start, end } = r;
    return scoped(path, lineAt(content.lines, block.start + start), lineAt(content.lines, block.start + end - 1),
      quote(block.text.slice(start, end)));
  }
  return { text: `@${path}`, lines: 0 };
}

export function dispatchReference(host, reference, action) {
  if (!reference || host.checking()) return;
  const terminal = action === 'insert' && host.activeTerminal();
  host.clipboard(reference.text);
  let pasted = false;
  if (terminal) {
    try { pasted = host.paste() !== false; } catch { /* Clipboard still holds the Reference. */ }
  }
  const length = reference.lines > 200 ? `${reference.lines} lines · full Reference preserved` : null;
  if (!pasted) host.notify({ title: 'Reference copied', body: [action === 'insert' && (terminal ? 'Could not paste into the terminal.' : 'No active terminal.'), length].filter(Boolean).join(' ') || undefined, level: 'info' });
  else if (length) host.notify({ title: 'Long Reference', body: length, level: 'info' });
}
