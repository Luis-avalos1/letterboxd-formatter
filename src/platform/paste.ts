/**
 * Turns pasted rich text into Letterboxd markup.
 *
 * Lives outside `core/` because it needs a real HTML parser. The clipboard's
 * `text/html` flavour is arbitrary markup from Word, Google Docs, Notion or a
 * web page — full of spans, styles, comments and vendor attributes — and
 * hand-rolling a parser for that would be both large and wrong. `DOMParser`
 * gives us a correct tree for free.
 *
 * Safety: the parsed document is inert (`text/html` parsing does not run
 * scripts, load resources, or execute event handlers) and we only ever read
 * `nodeName`, `textContent` and `href` from it. Nothing from the clipboard is
 * ever inserted into the live page as markup.
 */

import { looksLikeMarkdown, markdownToLetterboxd } from '../core/markup/convert';
import { isSafeHref } from '../core/markup/tags';
import { encodeHref } from '../core/markup/transform';

/** Element name → the Letterboxd tag it maps to. Anything else keeps only its text. */
const INLINE_MAP: Readonly<Record<string, string>> = {
  B: 'b',
  STRONG: 'b',
  I: 'i',
  EM: 'i',
  CITE: 'i',
  DFN: 'i',
};

const BLOCK_LIKE = new Set([
  'P',
  'DIV',
  'SECTION',
  'ARTICLE',
  'H1',
  'H2',
  'H3',
  'H4',
  'H5',
  'H6',
  'UL',
  'OL',
  'TABLE',
  'TR',
  'PRE',
]);

const SKIP = new Set(['SCRIPT', 'STYLE', 'HEAD', 'NOSCRIPT', 'TEMPLATE', 'IFRAME', 'OBJECT']);

export function htmlToLetterboxd(html: string): string {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const out = serialize(doc.body, { bold: false, italic: false });
  return tidy(out);
}

interface Context {
  readonly bold: boolean;
  readonly italic: boolean;
}

function serialize(node: Node, context: Context): string {
  if (node.nodeType === Node.TEXT_NODE) {
    // Collapse the incidental whitespace that pretty-printed HTML is full of.
    return (node.textContent ?? '').replace(/\s+/g, ' ');
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return '';

  const element = node as Element;
  const name = element.nodeName.toUpperCase();
  if (SKIP.has(name)) return '';

  if (name === 'BR') return '\n';
  if (name === 'HR') return '\n\n';

  const children = (): string =>
    [...element.childNodes].map((child) => serialize(child, nextContext(name, context))).join('');

  if (name === 'A') {
    const href = (element as HTMLAnchorElement).getAttribute('href') ?? '';
    const text = children();
    // A link with nowhere to go, or somewhere unsafe, is just its text.
    if (href === '' || !isSafeHref(href)) return text;
    if (text.trim() === '') return '';
    return `<a href="${encodeHref(href)}">${text}</a>`;
  }

  if (name === 'BLOCKQUOTE') {
    const inner = tidy(children());
    return inner === '' ? '' : `\n\n<blockquote>${inner}</blockquote>\n\n`;
  }

  const inlineTag = INLINE_MAP[name];
  if (inlineTag !== undefined) {
    // Guard against `<b><b>x</b></b>` from editors that nest redundantly.
    const alreadyOpen = inlineTag === 'b' ? context.bold : context.italic;
    const text = children();
    if (alreadyOpen || text.trim() === '') return text;
    return `<${inlineTag}>${text}</${inlineTag}>`;
  }

  if (name === 'LI') {
    // Letterboxd has no lists; a bullet character is the honest equivalent.
    const text = children().trim();
    return text === '' ? '' : `\n• ${text}`;
  }

  if (BLOCK_LIKE.has(name)) {
    const text = children();
    return text.trim() === '' ? '' : `\n\n${text}\n\n`;
  }

  return children();
}

function nextContext(name: string, context: Context): Context {
  const tag = INLINE_MAP[name];
  if (tag === 'b') return { ...context, bold: true };
  if (tag === 'i') return { ...context, italic: true };
  return context;
}

/** Normalises the run of blank lines that block serialisation leaves behind. */
function tidy(text: string): string {
  return text
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

/**
 * Decides what to insert for a paste, or null to let the browser handle it.
 *
 * Returning null for the ordinary case matters: intercepting every paste would
 * mean re-implementing the browser's own paste behaviour, and getting it subtly
 * wrong. We only step in when we have something genuinely better to offer —
 * rich text that would otherwise arrive stripped, or Markdown that would
 * otherwise publish with its punctuation showing.
 */
export function convertPaste(data: DataTransfer): string | null {
  const html = data.getData('text/html');
  if (html !== '') {
    const converted = htmlToLetterboxd(html);
    // Only intervene if the conversion actually preserved formatting; otherwise
    // the plain text says the same thing with less surprise.
    if (converted !== '' && /<(b|i|a|blockquote)\b/.test(converted)) return converted;
  }

  const plain = data.getData('text/plain');
  if (plain !== '' && looksLikeMarkdown(plain)) {
    const converted = markdownToLetterboxd(plain);
    if (converted !== plain) return converted;
  }

  return null;
}
