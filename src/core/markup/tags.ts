/**
 * The single source of truth for what Letterboxd actually renders.
 *
 * Every other module — the toolbar, the preview renderer, the linter, the paste
 * converter — derives its behaviour from this file. If Letterboxd changes what
 * it accepts, this is the only place that should need editing.
 *
 * Provenance of this list (verified 2026-08-16, not assumed):
 *   - `b`, `strong`, `i`, `em`, `a[href]`, `blockquote` are documented by
 *     Letterboxd's help centre as the supported formatting tags.
 *   - `p` and `br` are emitted by Letterboxd itself when it converts newlines,
 *     and appear in rendered review bodies. Users rarely type them, but the
 *     renderer and linter must understand them.
 *   - `code` is styled by Letterboxd's stylesheet (`.body-text code`) but is not
 *     documented. It is marked provisional: we understand it, we do not offer a
 *     button for it, and the linter warns rather than staying silent.
 */

/** Tags that wrap a run of text and can nest inside a paragraph. */
export const INLINE_TAGS = ['b', 'strong', 'i', 'em', 'a', 'code'] as const;

/** Tags that own whole blocks of text. */
export const BLOCK_TAGS = ['blockquote', 'p'] as const;

/** Tags with no closing partner. */
export const VOID_TAGS = ['br'] as const;

export type InlineTag = (typeof INLINE_TAGS)[number];
export type BlockTag = (typeof BLOCK_TAGS)[number];
export type VoidTag = (typeof VOID_TAGS)[number];
export type KnownTag = InlineTag | BlockTag | VoidTag;

/**
 * Tags Letterboxd renders but that we do not advertise, because we have not
 * confirmed they survive the server-side sanitiser. Offering a button that
 * silently deletes someone's text is worse than offering no button.
 */
export const PROVISIONAL_TAGS: ReadonlySet<string> = new Set(['code']);

const KNOWN: ReadonlySet<string> = new Set<string>([
  ...INLINE_TAGS,
  ...BLOCK_TAGS,
  ...VOID_TAGS,
]);

const VOID: ReadonlySet<string> = new Set<string>(VOID_TAGS);

const EMPTY_ATTRS: ReadonlySet<string> = new Set<string>();

/** Attributes we allow through, per tag. Anything else is dropped. */
const ALLOWED_ATTRS: Readonly<Record<string, ReadonlySet<string>>> = {
  a: new Set(['href']),
};

export function isKnownTag(name: string): name is KnownTag {
  return KNOWN.has(name.toLowerCase());
}

export function isVoidTag(name: string): boolean {
  return VOID.has(name.toLowerCase());
}

export function isProvisionalTag(name: string): boolean {
  return PROVISIONAL_TAGS.has(name.toLowerCase());
}

export function allowedAttributes(tagName: string): ReadonlySet<string> {
  return ALLOWED_ATTRS[tagName.toLowerCase()] ?? EMPTY_ATTRS;
}

/**
 * URL schemes permitted in an `href`. Everything else — `javascript:`, `data:`,
 * `vbscript:` — is refused outright. The preview pane builds real DOM from user
 * text, so this is a security boundary, not a style preference.
 */
const SAFE_SCHEMES = ['http:', 'https:', 'mailto:'];

/**
 * Browsers ignore ASCII control characters and whitespace when resolving a URL
 * scheme, which makes `java\tscript:alert(1)` a live javascript URL. Remove them
 * before deciding anything.
 */
function stripIgnorable(input: string): string {
  let out = '';
  for (const ch of input) {
    const code = ch.codePointAt(0) ?? 0;
    if (code <= 0x20 || code === 0x7f) continue;
    out += ch;
  }
  return out;
}

export function isSafeHref(href: string): boolean {
  const collapsed = stripIgnorable(href);
  if (collapsed === '') return false;

  // Root-relative and fragment links are common and safe (`/film/parasite-2019/`).
  if (collapsed.startsWith('/') || collapsed.startsWith('#')) return true;

  const colon = collapsed.indexOf(':');
  if (colon === -1) return true; // no scheme, e.g. `letterboxd.com/film/x/`

  const slash = collapsed.indexOf('/');
  if (slash !== -1 && slash < colon) return true; // a path segment precedes any colon

  return SAFE_SCHEMES.includes(collapsed.slice(0, colon + 1).toLowerCase());
}
