/**
 * Pure text transformations. No DOM, no browser APIs, no side effects.
 *
 * Everything here operates on a `TextState` — a string plus a selection — and
 * returns a list of minimal `Edit`s rather than a whole new string. That choice
 * matters more than it looks:
 *
 *   - Applying two tiny splices (`insert "<b>"`, `insert "</b>"`) through
 *     `execCommand('insertText')` keeps the browser's native undo stack intact
 *     and gives Ctrl+Z sensible granularity. Replacing the entire textarea value
 *     destroys both, which is the single most common bug in extensions of this
 *     kind.
 *   - Minimal splices don't disturb scroll position on a long review.
 *   - Edits are expressed in *original* coordinates, so tests can reason about
 *     them without simulating application order.
 */

import { enclosingPair, familyOf, parseAttributes, scan, type TagFamily } from './scan';

export interface TextState {
  readonly text: string;
  readonly selectionStart: number;
  readonly selectionEnd: number;
}

/** A splice expressed in coordinates of the *original* text. */
export interface Edit {
  readonly start: number;
  readonly end: number;
  readonly insert: string;
}

export interface TransformResult {
  /** Ascending by `start`, non-overlapping. */
  readonly edits: readonly Edit[];
  /** Caret/selection after every edit has been applied. */
  readonly selectionStart: number;
  readonly selectionEnd: number;
}

/** Which concrete tags each command emits. Bold emits `<b>`, not `<strong>`. */
export interface TagStyle {
  readonly bold: 'b' | 'strong';
  readonly italic: 'i' | 'em';
}

export const DEFAULT_TAG_STYLE: TagStyle = { bold: 'b', italic: 'i' };

// Letters, numbers, underscore, and the apostrophes that show up mid-word.
// Reviews are full of names like "Bong Joon-ho" and "don't", so hyphens and
// apostrophes are part of the word for selection-expansion purposes.
const WORD_CHAR = /[\p{L}\p{N}_'’-]/u;

export function applyEdits(text: string, edits: readonly Edit[]): string {
  let out = '';
  let cursor = 0;
  for (const edit of edits) {
    out += text.slice(cursor, edit.start) + edit.insert;
    cursor = edit.end;
  }
  return out + text.slice(cursor);
}

/** Maps a position in the original text to its position after `edits` apply. */
export function mapPosition(pos: number, edits: readonly Edit[]): number {
  let delta = 0;
  for (const edit of edits) {
    if (pos >= edit.end) {
      delta += edit.insert.length - (edit.end - edit.start);
    } else if (pos > edit.start) {
      // Inside a replaced span: collapse to the end of whatever replaced it.
      return edit.start + delta + edit.insert.length;
    } else {
      break;
    }
  }
  return pos + delta;
}

/**
 * The formatting families currently in effect at the selection, for toolbar
 * button highlighting.
 */
export function activeFamilies(state: TextState): Set<TagFamily> {
  const { pairs } = scan(state.text);
  const active = new Set<TagFamily>();
  for (const pair of pairs) {
    if (pair.contentStart > state.selectionStart || pair.contentEnd < state.selectionEnd) continue;
    active.add(familyOf(pair.name));
  }
  active.delete('other');
  return active;
}

/**
 * Toggles an inline family on or off around the selection.
 *
 * Off-switching recognises the whole family, so Bold un-bolds `<strong>` even
 * though it writes `<b>`. Wrapping pushes leading and trailing whitespace
 * outside the tags — `<b>word </b>` renders a stray bold space and looks sloppy
 * in the raw text.
 */
export function toggleInline(
  state: TextState,
  family: Extract<TagFamily, 'bold' | 'italic' | 'code'>,
  style: TagStyle = DEFAULT_TAG_STYLE,
): TransformResult {
  const { pairs } = scan(state.text);
  const existing = enclosingPair(pairs, family, state.selectionStart, state.selectionEnd);
  if (existing !== null) return unwrapPair(state, existing);

  const tagName = family === 'bold' ? style.bold : family === 'italic' ? style.italic : 'code';
  return wrapRange(state, `<${tagName}>`, `</${tagName}>`);
}

/**
 * Wraps the selected block in `<blockquote>`, or removes an enclosing one.
 *
 * The selection is first grown to whole lines, because a quote that starts
 * mid-sentence is never what someone means. Multi-paragraph selections get a
 * single blockquote rather than one per paragraph — Letterboxd styles
 * `blockquote p`, so nested paragraphs are supported, and N separate quote
 * blocks is almost never the intent when quoting a passage.
 */
export function toggleQuote(state: TextState): TransformResult {
  const { pairs } = scan(state.text);
  const existing = enclosingPair(pairs, 'quote', state.selectionStart, state.selectionEnd);
  if (existing !== null) return unwrapPair(state, existing);

  const start = lineStart(state.text, state.selectionStart);
  const end = lineEnd(state.text, state.selectionEnd);
  return wrapRange({ ...state, selectionStart: start, selectionEnd: end }, '<blockquote>', '</blockquote>', {
    expandToWord: false,
  });
}

export interface LinkSpec {
  readonly href: string;
  /** Omit to reuse the current selection as the link text. */
  readonly text?: string;
}

/**
 * Inserts or updates a link.
 *
 * `href` is emitted with straight double quotes and any embedded quote
 * percent-encoded. Letterboxd's parser gives up on curly quotes, and a raw `"`
 * inside the attribute would terminate it early — both produce a review with a
 * visibly broken link, which is the most-reported formatting failure on the site.
 */
export function insertLink(state: TextState, spec: LinkSpec): TransformResult {
  const href = encodeHref(spec.href);
  const { pairs } = scan(state.text);
  const existing = enclosingPair(pairs, 'link', state.selectionStart, state.selectionEnd);

  // Editing a link the caret is already inside: rewrite just the href, leaving
  // the text and the caret alone.
  if (existing !== null && spec.text === undefined) {
    const attrs = parseAttributes(existing.open.attrs);
    if (attrs.has('href')) {
      const edits: Edit[] = [
        { start: existing.open.start, end: existing.open.end, insert: `<a href="${href}">` },
      ];
      return {
        edits,
        selectionStart: mapPosition(state.selectionStart, edits),
        selectionEnd: mapPosition(state.selectionEnd, edits),
      };
    }
  }

  const selected = state.text.slice(state.selectionStart, state.selectionEnd);
  const label = spec.text ?? selected;

  if (label === '') {
    // Nothing to wrap: drop in a complete link and select the placeholder text
    // so the next keystroke replaces it.
    const placeholder = 'link text';
    const insert = `<a href="${href}">${placeholder}</a>`;
    const at = state.selectionStart;
    const edits: Edit[] = [{ start: at, end: state.selectionEnd, insert }];
    const textStart = at + `<a href="${href}">`.length;
    return { edits, selectionStart: textStart, selectionEnd: textStart + placeholder.length };
  }

  if (label === selected) {
    return wrapRange(state, `<a href="${href}">`, '</a>', { expandToWord: false });
  }

  const insert = `<a href="${href}">${label}</a>`;
  const edits: Edit[] = [{ start: state.selectionStart, end: state.selectionEnd, insert }];
  const endOfInsert = state.selectionStart + insert.length;
  return { edits, selectionStart: endOfInsert, selectionEnd: endOfInsert };
}

/** Percent-encodes only what would break the attribute or Letterboxd's parser. */
export function encodeHref(href: string): string {
  return href
    .trim()
    .replace(/"/g, '%22')
    .replace(/[“”]/g, '%22')
    .replace(/</g, '%3C')
    .replace(/>/g, '%3E');
}

// ---------------------------------------------------------------------------
// internals
// ---------------------------------------------------------------------------

interface WrapOptions {
  readonly expandToWord?: boolean;
}

function wrapRange(
  state: TextState,
  openTag: string,
  closeTag: string,
  options: WrapOptions = {},
): TransformResult {
  const expandToWord = options.expandToWord ?? true;
  let start = state.selectionStart;
  let end = state.selectionEnd;

  if (start === end && expandToWord) {
    [start, end] = wordAt(state.text, start);
  }

  // Push whitespace outside the tags.
  while (start < end && isSpace(state.text[start] as string)) start += 1;
  while (end > start && isSpace(state.text[end - 1] as string)) end -= 1;

  if (start === end) {
    // Caret in empty space — emit both tags and park the caret between them.
    const at = state.selectionStart;
    const edits: Edit[] = [{ start: at, end: at, insert: openTag + closeTag }];
    const caret = at + openTag.length;
    return { edits, selectionStart: caret, selectionEnd: caret };
  }

  const edits: Edit[] = [
    { start, end: start, insert: openTag },
    { start: end, end, insert: closeTag },
  ];
  return {
    edits,
    selectionStart: start + openTag.length,
    selectionEnd: end + openTag.length,
  };
}

function unwrapPair(
  state: TextState,
  pair: { open: { start: number; end: number }; close: { start: number; end: number } },
): TransformResult {
  const edits: Edit[] = [
    { start: pair.open.start, end: pair.open.end, insert: '' },
    { start: pair.close.start, end: pair.close.end, insert: '' },
  ];
  return {
    edits,
    selectionStart: mapPosition(state.selectionStart, edits),
    selectionEnd: mapPosition(state.selectionEnd, edits),
  };
}

function wordAt(text: string, at: number): [number, number] {
  let start = at;
  let end = at;
  while (start > 0 && WORD_CHAR.test(text[start - 1] as string)) start -= 1;
  while (end < text.length && WORD_CHAR.test(text[end] as string)) end += 1;
  return [start, end];
}

function isSpace(ch: string): boolean {
  return ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r';
}

function lineStart(text: string, at: number): number {
  const nl = text.lastIndexOf('\n', Math.max(0, at - 1));
  return nl === -1 ? 0 : nl + 1;
}

function lineEnd(text: string, at: number): number {
  const nl = text.indexOf('\n', at);
  return nl === -1 ? text.length : nl;
}
