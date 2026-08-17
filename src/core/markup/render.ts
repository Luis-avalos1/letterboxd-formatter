/**
 * Renders review source into the node tree Letterboxd will produce.
 *
 * This is the preview's whole reason to exist: an *approximate* preview is worse
 * than none, because it teaches people the wrong thing about what will publish.
 * So the rules here mirror what Letterboxd actually emits, as observed in
 * rendered review bodies (`div.body-text` containing only `p`, `br`, `a`, `i`,
 * `b`, `blockquote`):
 *
 *   - a blank line starts a new paragraph
 *   - a single newline becomes a `<br>` inside the current paragraph
 *   - only whitelisted tags survive; everything else is dropped, its text kept
 *   - links with an unsafe scheme lose their tag and keep their text
 *
 * The output is a plain data tree, not DOM. That keeps this module pure and
 * unit-testable in Node, and means the DOM builder that consumes it can be a
 * dozen trivially-auditable lines using `createElement`/`textContent` — no
 * `innerHTML` anywhere in the extension, so no sanitiser dependency to keep
 * patched.
 */

import { allowedAttributes, isKnownTag, isSafeHref, isVoidTag } from './tags';
import { parseAttributes, scan, type TagPair, type TagToken } from './scan';

export type PreviewNode = PreviewText | PreviewElement;

export interface PreviewText {
  readonly type: 'text';
  readonly value: string;
}

export interface PreviewElement {
  readonly type: 'element';
  readonly tag: string;
  readonly attrs: Readonly<Record<string, string>>;
  readonly children: readonly PreviewNode[];
}

const BLOCK_LEVEL = new Set(['blockquote', 'p']);

export function renderPreview(source: string): PreviewNode[] {
  const { pairs, tokens } = scan(source);
  // Index pairs by their opening token so `parseRange` stays linear; a long
  // review with many tags would otherwise be quadratic on every keystroke.
  const byOpen = new Map<TagToken, TagPair>(pairs.map((pair) => [pair.open, pair]));
  const inline = parseRange(source, 0, source.length, byOpen, tokens);
  return blockify(inline);
}

// ---------------------------------------------------------------------------
// stage 1 — tags to a tree, newlines still living inside text nodes
// ---------------------------------------------------------------------------

function parseRange(
  source: string,
  from: number,
  to: number,
  byOpen: ReadonlyMap<TagToken, TagPair>,
  tokens: readonly TagToken[],
): PreviewNode[] {
  const nodes: PreviewNode[] = [];
  let cursor = from;

  for (const token of tokens) {
    if (token.start < cursor || token.end > to) continue;

    const pair = byOpen.get(token);

    if (pair === undefined) {
      // Either a `<br>`, or a tag with no partner (`<b>` never closed, a stray
      // `</i>`), or a tag Letterboxd does not know. In every case the tag itself
      // carries no meaning: emit the break, otherwise drop the tag and keep the
      // surrounding words. The linter is what tells the user it happened.
      pushText(nodes, source.slice(cursor, token.start));
      if (token.known && token.name === 'br') {
        nodes.push({ type: 'element', tag: 'br', attrs: {}, children: [] });
      }
      cursor = token.end;
      continue;
    }

    pushText(nodes, source.slice(cursor, token.start));

    const children = parseRange(source, pair.contentStart, pair.contentEnd, byOpen, tokens);

    if (!token.known) {
      // Unsupported tag such as <u> or <marquee>: keep the words, lose the tag.
      nodes.push(...children);
    } else {
      const element = buildElement(token, children);
      if (element === null) nodes.push(...children);
      else nodes.push(element);
    }

    cursor = pair.close.end;
  }

  pushText(nodes, source.slice(cursor, to));
  return nodes;
}

function buildElement(token: TagToken, children: readonly PreviewNode[]): PreviewElement | null {
  const attrs: Record<string, string> = {};
  if (token.attrs !== '') {
    const parsed = parseAttributes(token.attrs);
    const allowed = allowedAttributes(token.name);
    for (const [name, value] of parsed) {
      if (!allowed.has(name)) continue;
      if (name === 'href' && !isSafeHref(value)) return null; // keep text, drop link
      attrs[name] = decodeEntities(value);
    }
  }

  // A link with no destination is not a link.
  if (token.name === 'a' && (attrs.href === undefined || attrs.href.trim() === '')) return null;

  return { type: 'element', tag: token.name, attrs, children };
}

function pushText(nodes: PreviewNode[], raw: string): void {
  if (raw === '') return;
  nodes.push({ type: 'text', value: decodeEntities(raw) });
}

const ENTITIES: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  hellip: '…',
  mdash: '—',
  ndash: '–',
};

export function decodeEntities(input: string): string {
  if (!input.includes('&')) return input;
  return input.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (match, body: string) => {
    if (body.startsWith('#')) {
      const code = body[1] === 'x' || body[1] === 'X'
        ? Number.parseInt(body.slice(2), 16)
        : Number.parseInt(body.slice(1), 10);
      if (!Number.isFinite(code) || code < 0 || code > 0x10ffff) return match;
      try {
        return String.fromCodePoint(code);
      } catch {
        return match;
      }
    }
    return ENTITIES[body.toLowerCase()] ?? match;
  });
}

// ---------------------------------------------------------------------------
// stage 2 — newlines to paragraphs
// ---------------------------------------------------------------------------

/**
 * Groups a flat inline stream into block elements.
 *
 * Blockquotes are blocks in their own right and have their contents
 * paragraphised recursively; everything between them is flow content that gets
 * split into `<p>` at blank lines.
 */
function blockify(nodes: readonly PreviewNode[]): PreviewNode[] {
  const blocks: PreviewNode[] = [];
  let flow: PreviewNode[] = [];

  const flush = (): void => {
    if (flow.length > 0) {
      blocks.push(...paragraphize(flow));
      flow = [];
    }
  };

  for (const node of nodes) {
    if (node.type === 'element' && BLOCK_LEVEL.has(node.tag)) {
      flush();
      blocks.push({ ...node, children: blockify(node.children) });
    } else {
      flow.push(node);
    }
  }
  flush();
  return blocks;
}

function paragraphize(nodes: readonly PreviewNode[]): PreviewNode[] {
  const paragraphs: PreviewNode[][] = [[]];
  const current = (): PreviewNode[] => paragraphs[paragraphs.length - 1] as PreviewNode[];

  for (const node of nodes) {
    if (node.type !== 'text') {
      current().push(node);
      continue;
    }

    // Split on blank lines (paragraph breaks) first, then on remaining single
    // newlines (line breaks).
    const chunks = node.value.split(/\n[ \t]*\n+/);
    chunks.forEach((chunk, index) => {
      if (index > 0) paragraphs.push([]);
      const lines = chunk.split('\n');
      lines.forEach((line, lineIndex) => {
        if (lineIndex > 0) {
          current().push({ type: 'element', tag: 'br', attrs: {}, children: [] });
        }
        if (line !== '') current().push({ type: 'text', value: line });
      });
    });
  }

  return paragraphs
    .filter((children) => children.some(isMeaningful))
    .map((children) => ({
      type: 'element' as const,
      tag: 'p',
      attrs: {},
      children: trimEdgeBreaks(children),
    }));
}

function isMeaningful(node: PreviewNode): boolean {
  if (node.type === 'text') return node.value.trim() !== '';
  return node.tag !== 'br';
}

/** A `<br>` at either end of a paragraph is an artefact of splitting, not intent. */
function trimEdgeBreaks(children: readonly PreviewNode[]): PreviewNode[] {
  let start = 0;
  let end = children.length;
  const isBreak = (n: PreviewNode | undefined): boolean =>
    n !== undefined && n.type === 'element' && n.tag === 'br';
  while (start < end && isBreak(children[start])) start += 1;
  while (end > start && isBreak(children[end - 1])) end -= 1;
  return children.slice(start, end);
}

// ---------------------------------------------------------------------------
// helpers for tests and counters
// ---------------------------------------------------------------------------

/** The visible text of a rendered tree, as a reader would see it. */
export function textContent(nodes: readonly PreviewNode[]): string {
  let out = '';
  for (const node of nodes) {
    if (node.type === 'text') {
      out += node.value;
    } else if (node.tag === 'br') {
      out += '\n';
    } else {
      out += textContent(node.children);
      if (BLOCK_LEVEL.has(node.tag)) out += '\n';
    }
  }
  return out;
}

/** Serialises to HTML. Used by tests; the runtime builds DOM nodes instead. */
export function toHtml(nodes: readonly PreviewNode[]): string {
  let out = '';
  for (const node of nodes) {
    if (node.type === 'text') {
      out += escapeText(node.value);
      continue;
    }
    if (isVoidTag(node.tag)) {
      out += `<${node.tag}>`;
      continue;
    }
    const attrs = Object.entries(node.attrs)
      .map(([name, value]) => ` ${name}="${escapeAttr(value)}"`)
      .join('');
    out += `<${node.tag}${attrs}>${toHtml(node.children)}</${node.tag}>`;
  }
  return out;
}

function escapeText(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function escapeAttr(value: string): string {
  return escapeText(value).replace(/"/g, '&quot;');
}

/** Exposed so the linter and renderer agree on what counts as a known tag. */
export { isKnownTag };
