/**
 * A tolerant tag scanner for Letterboxd's markup subset.
 *
 * This is deliberately *not* an HTML parser. Letterboxd review text is prose
 * with a handful of tags sprinkled in, and users type things like `a < b` all
 * the time. Anything that does not parse cleanly as a tag is treated as literal
 * text rather than as an error — the same forgiving posture the site itself takes.
 *
 * Three consumers share this scanner, which is why it lives on its own:
 *   - `transform.ts` needs to know which tag encloses the caret, to toggle it off
 *   - `lint.ts` needs the unmatched leftovers, to warn about them
 *   - `render.ts` needs the token stream, to build the preview
 */

import { isKnownTag, isVoidTag } from './tags';

export type TagKind = 'open' | 'close' | 'void';

export interface TagToken {
  /** Lowercased tag name. */
  readonly name: string;
  readonly kind: TagKind;
  /** Index of the opening `<`. */
  readonly start: number;
  /** Index one past the closing `>`. */
  readonly end: number;
  /** Raw attribute source for open tags, e.g. `href="https://x"`. */
  readonly attrs: string;
  /** False for tags outside Letterboxd's whitelist, e.g. `<marquee>`. */
  readonly known: boolean;
}

export interface TagPair {
  readonly name: string;
  readonly open: TagToken;
  readonly close: TagToken;
  /** Index of the first character of the wrapped content. */
  readonly contentStart: number;
  /** Index one past the last character of the wrapped content. */
  readonly contentEnd: number;
}

export interface ScanResult {
  readonly tokens: readonly TagToken[];
  readonly pairs: readonly TagPair[];
  readonly unmatchedOpen: readonly TagToken[];
  readonly unmatchedClose: readonly TagToken[];
}

/**
 * Formatting families. The Bold button must recognise `<strong>` as already-bold
 * so it can toggle it off, even though it emits `<b>`.
 */
export type TagFamily = 'bold' | 'italic' | 'link' | 'quote' | 'code' | 'other';

const FAMILY: Readonly<Record<string, TagFamily>> = {
  b: 'bold',
  strong: 'bold',
  i: 'italic',
  em: 'italic',
  a: 'link',
  blockquote: 'quote',
  code: 'code',
};

export function familyOf(tagName: string): TagFamily {
  return FAMILY[tagName.toLowerCase()] ?? 'other';
}

const NAME_START = /[A-Za-z]/;
const NAME_CHAR = /[A-Za-z0-9]/;

/**
 * Reads a single tag beginning at `text[at]` (which must be `<`).
 * Returns null when the text at that position is not a well-formed tag.
 */
function readTag(text: string, at: number): TagToken | null {
  let i = at + 1;
  if (i >= text.length) return null;

  let closing = false;
  if (text[i] === '/') {
    closing = true;
    i += 1;
  }

  const nameStart = i;
  if (i >= text.length || !NAME_START.test(text[i] as string)) return null;
  while (i < text.length && NAME_CHAR.test(text[i] as string)) i += 1;
  const name = text.slice(nameStart, i).toLowerCase();

  // Scan to the terminating `>`, honouring quoted attribute values so that a
  // `>` inside href="...>..." does not end the tag early.
  const attrStart = i;
  let quote: string | null = null;
  while (i < text.length) {
    const ch = text[i] as string;
    if (quote !== null) {
      if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '<') {
      return null; // a new tag started before this one closed — not a tag
    } else if (ch === '>') {
      break;
    }
    i += 1;
  }
  if (i >= text.length) return null; // unterminated

  let attrs = text.slice(attrStart, i).trim();
  const selfClosing = attrs.endsWith('/');
  if (selfClosing) attrs = attrs.slice(0, -1).trim();

  const kind: TagKind = closing ? 'close' : isVoidTag(name) || selfClosing ? 'void' : 'open';

  return {
    name,
    kind,
    start: at,
    end: i + 1,
    attrs: closing ? '' : attrs,
    known: isKnownTag(name),
  };
}

/** Extracts every parseable tag from `text`, in document order. */
export function tokenize(text: string): TagToken[] {
  const tokens: TagToken[] = [];
  let i = 0;
  while (i < text.length) {
    const lt = text.indexOf('<', i);
    if (lt === -1) break;
    const token = readTag(text, lt);
    if (token === null) {
      i = lt + 1; // literal `<`, keep looking
      continue;
    }
    tokens.push(token);
    i = token.end;
  }
  return tokens;
}

/**
 * Matches open tags to close tags using a stack, the way a browser would.
 *
 * When a close tag matches an open tag that is not on top of the stack, every
 * tag above it is reported as unmatched rather than silently re-balanced —
 * `<b><i>x</b>` should surface as a real problem to the linter.
 */
export function scan(text: string): ScanResult {
  const tokens = tokenize(text);
  const pairs: TagPair[] = [];
  const unmatchedClose: TagToken[] = [];
  const orphanedOpen: TagToken[] = [];
  const stack: TagToken[] = [];

  for (const token of tokens) {
    if (token.kind === 'open') {
      stack.push(token);
      continue;
    }
    if (token.kind === 'void') continue;

    const depth = findLastIndex(stack, (t) => t.name === token.name);
    if (depth === -1) {
      unmatchedClose.push(token);
      continue;
    }
    const open = stack[depth] as TagToken;
    pairs.push({
      name: token.name,
      open,
      close: token,
      contentStart: open.end,
      contentEnd: token.start,
    });
    // Anything still stacked above the match was opened and never closed —
    // `<b><i>x</b>` leaves `<i>` dangling. Record it rather than discarding it,
    // or the linter would stay silent about genuinely broken markup.
    for (let i = depth + 1; i < stack.length; i += 1) orphanedOpen.push(stack[i] as TagToken);
    stack.length = depth;
  }

  // Report everything in source order so callers can reason positionally.
  pairs.sort((a, b) => a.open.start - b.open.start);
  const unmatchedOpen = [...orphanedOpen, ...stack].sort((a, b) => a.start - b.start);

  return { tokens, pairs, unmatchedOpen, unmatchedClose };
}

function findLastIndex<T>(items: readonly T[], predicate: (item: T) => boolean): number {
  for (let i = items.length - 1; i >= 0; i -= 1) {
    if (predicate(items[i] as T)) return i;
  }
  return -1;
}

/**
 * The innermost pair of the given family whose *content* fully contains
 * [start, end], or null. Used to answer "is the caret already bold?".
 *
 * A collapsed caret sitting exactly on a content boundary counts as inside, so
 * pressing Bold with the caret at `<b>|text</b>` toggles the bold off rather
 * than nesting a second one.
 */
export function enclosingPair(
  pairs: readonly TagPair[],
  family: TagFamily,
  start: number,
  end: number,
): TagPair | null {
  let best: TagPair | null = null;
  for (const pair of pairs) {
    if (familyOf(pair.name) !== family) continue;
    if (pair.contentStart > start || pair.contentEnd < end) continue;
    if (best === null || pair.contentStart > best.contentStart) best = pair;
  }
  return best;
}

/** Parses `href="x" title='y'` into a map. Unquoted values are supported. */
export function parseAttributes(source: string): Map<string, string> {
  const attrs = new Map<string, string>();
  const re = /([A-Za-z_:][-A-Za-z0-9_:.]*)\s*(?:=\s*("[^"]*"|'[^']*'|[^\s"'>]+))?/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(source)) !== null) {
    const name = (match[1] as string).toLowerCase();
    let value = match[2] ?? '';
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (!attrs.has(name)) attrs.set(name, value);
  }
  return attrs;
}
