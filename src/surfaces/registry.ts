/**
 * Everything this extension knows about Letterboxd's DOM lives in this file.
 *
 * That is the whole architectural bet. Letterboxd rebuilds parts of its UI
 * regularly — a 2024 change to the log/review modal broke the previous
 * generation of formatting extensions and they never recovered. Keeping DOM
 * knowledge in one small, declarative table means a break is a data edit here,
 * not a hunt through feature code.
 *
 * Two rules make that work:
 *
 *  1. **Ranked selectors, most durable first.** `textarea[name="review"]` is a
 *     server-side form contract — Letterboxd cannot change it without changing
 *     their backend — so it outranks `#frm-review`, which outranks a class-based
 *     guess. We try each in turn.
 *
 *  2. **A generic fallback below all of them.** If every selector for every
 *     surface misses, `GENERIC_SURFACE` still attaches a toolbar to any plausible
 *     composer. A Letterboxd redesign should cost us button *placement*, never
 *     the button.
 *
 * Verification status is recorded per surface, honestly. `verified: true` means
 * the selector was confirmed against real fetched HTML on the date noted.
 */

export type SurfaceId =
  | 'review'
  | 'list-description'
  | 'list-entry-note'
  | 'comment'
  | 'bio'
  | 'generic';

export type FeatureId = 'toolbar' | 'preview' | 'lint' | 'counter' | 'draft';

export interface SurfaceDescriptor {
  readonly id: SurfaceId;
  /** Shown in the options-page diagnostics. */
  readonly label: string;
  /** Ranked most-durable-first; the first match wins. */
  readonly match: readonly string[];
  readonly features: readonly FeatureId[];
  /**
   * Whether the selectors above have been confirmed against real page HTML.
   * Unverified surfaces still work — they just lean on the generic fallback if
   * the guess is wrong.
   */
  readonly verified: boolean;
  readonly note?: string;
}

const FULL: readonly FeatureId[] = ['toolbar', 'preview', 'lint', 'counter', 'draft'];
const LIGHT: readonly FeatureId[] = ['toolbar', 'lint'];

export const SURFACES: readonly SurfaceDescriptor[] = [
  {
    id: 'review',
    label: 'Review',
    // Verified 2026-08-16 against letterboxd.com/film/parasite-2019/ and two
    // other pages: the log/review modal ships in the HTML of every page, and
    // the form's own id carries a per-render UUID, so it is never selected on.
    match: [
      'textarea[name="review"]',
      '#frm-review',
      '.js-reviewfields textarea',
      'form.js-diary-entry-form textarea',
    ],
    features: FULL,
    verified: true,
  },
  {
    id: 'list-description',
    label: 'List description',
    match: [
      'textarea[name="description"]',
      '#frm-description',
      '.list-description textarea',
      'form.js-list-edit-form textarea[name="description"]',
    ],
    features: FULL,
    verified: false,
    note: 'Requires a signed-in session to confirm; generic fallback covers it meanwhile.',
  },
  {
    id: 'list-entry-note',
    label: 'List entry note',
    match: ['textarea[name="notes"]', '#frm-notes', '.js-film-note textarea'],
    features: LIGHT,
    verified: false,
    note: 'Requires a signed-in session to confirm.',
  },
  {
    id: 'comment',
    label: 'Comment',
    match: [
      'textarea[name="comment"]',
      '#frm-comment',
      '.js-comment-form textarea',
      'form.comment-form textarea',
    ],
    features: LIGHT,
    verified: false,
    note: 'Requires a signed-in session to confirm.',
  },
  {
    id: 'bio',
    label: 'Profile bio',
    match: ['textarea[name="bio"]', '#frm-bio', '#bio-field'],
    features: ['toolbar', 'lint', 'counter'],
    verified: false,
    note: 'Requires a signed-in session to confirm.',
  },
];

/**
 * The safety net. Deliberately loose: any multi-line composer on letterboxd.com
 * whose identity hints at prose. Better a toolbar in a slightly odd place than
 * no toolbar after a redesign.
 */
export const GENERIC_SURFACE: SurfaceDescriptor = {
  id: 'generic',
  label: 'Text field',
  match: ['textarea'],
  features: LIGHT,
  verified: true,
};

const GENERIC_HINT = /review|comment|description|bio|note|synopsis|text/i;

export interface ResolvedSurface {
  readonly descriptor: SurfaceDescriptor;
  /** Which entry of `descriptor.match` matched, for diagnostics. */
  readonly matchedSelector: string;
  /** True when the generic fallback caught it rather than a named surface. */
  readonly viaFallback: boolean;
}

/**
 * Identifies which surface a field belongs to, or null if we should leave it
 * alone. Ordering is significant: named surfaces are tried in registry order,
 * each of their selectors in rank order, before the fallback is considered.
 */
export function resolveSurface(field: Element): ResolvedSurface | null {
  if (!(field instanceof HTMLTextAreaElement)) return null;
  if (field.readOnly || field.disabled) return null;

  for (const descriptor of SURFACES) {
    for (const selector of descriptor.match) {
      if (safeMatches(field, selector)) {
        return { descriptor, matchedSelector: selector, viaFallback: false };
      }
    }
  }

  if (matchesGenericHint(field)) {
    return { descriptor: GENERIC_SURFACE, matchedSelector: 'textarea', viaFallback: true };
  }

  return null;
}

function matchesGenericHint(field: HTMLTextAreaElement): boolean {
  const identity = `${field.name} ${field.id} ${field.className} ${field.placeholder}`;
  return GENERIC_HINT.test(identity);
}

/**
 * A malformed selector must never take the extension down with it — this list is
 * the thing most likely to be hand-edited during a breakage.
 */
function safeMatches(element: Element, selector: string): boolean {
  try {
    return element.matches(selector);
  } catch {
    return false;
  }
}

/**
 * Where to put the toolbar for a given field.
 *
 * Always relative to the field itself rather than to a named ancestor, so a
 * container class being renamed cannot orphan the toolbar. We insert as the
 * field's previous sibling, which puts the toolbar directly above the composer
 * in every layout Letterboxd currently uses.
 */
export function toolbarAnchor(field: HTMLTextAreaElement): {
  parent: HTMLElement;
  before: Node | null;
} | null {
  const parent = field.parentElement;
  if (parent === null) return null;
  return { parent, before: field };
}

/**
 * Runs every registered selector against a document and reports what resolved.
 * Powers both the options-page diagnostics and the CI drift watchdog, so the
 * check a user runs and the check CI runs are literally the same code.
 */
export interface SurfaceProbe {
  readonly id: SurfaceId;
  readonly label: string;
  readonly verified: boolean;
  /** First selector that found an element, or null if none did. */
  readonly resolvedBy: string | null;
  readonly count: number;
}

export function probeSurfaces(root: ParentNode = document): SurfaceProbe[] {
  return SURFACES.map((descriptor) => {
    for (const selector of descriptor.match) {
      const found = safeQueryAll(root, selector);
      if (found.length > 0) {
        return {
          id: descriptor.id,
          label: descriptor.label,
          verified: descriptor.verified,
          resolvedBy: selector,
          count: found.length,
        };
      }
    }
    return {
      id: descriptor.id,
      label: descriptor.label,
      verified: descriptor.verified,
      resolvedBy: null,
      count: 0,
    };
  });
}

function safeQueryAll(root: ParentNode, selector: string): Element[] {
  try {
    return [...root.querySelectorAll(selector)];
  } catch {
    return [];
  }
}
