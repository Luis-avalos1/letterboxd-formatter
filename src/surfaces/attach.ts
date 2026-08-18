/**
 * Decides *when* to build a toolbar.
 *
 * The performance requirement is that a Letterboxd page the user never composes
 * on should pay essentially nothing. That rules out the obvious approach of
 * building toolbars at load, because Letterboxd server-renders the log/review
 * modal into the markup of *every* page — film pages, list pages, browse pages —
 * so the composer already exists, hidden, before anyone asks for it.
 *
 * So attachment is driven by *being rendered* rather than by existence:
 *
 *   1. One `IntersectionObserver`, with its root expanded past the height of any
 *      document, watches candidate fields. A hidden modal has no layout boxes and
 *      so never intersects, and nothing is built. Open the modal and the field
 *      gets a box, the observer fires, and the toolbar is there before the user
 *      has clicked into the box — which matters, because a toolbar that only
 *      appears on focus is a toolbar most people never discover.
 *
 *      Note the distinction from "on screen". This deliberately does *not* wait
 *      for the field to be scrolled into the viewport: a composer below the fold
 *      is still a composer, and gating on the viewport meant the toolbar was
 *      absent for anyone who opened a tall modal and scrolled down to write.
 *   2. One `MutationObserver`, batched into an animation frame, registers fields
 *      that arrive later — Letterboxd injects content through client-side
 *      includes (`div.csi[data-src]`).
 *   3. A capturing `focusin` listener is the backstop, for the case where a field
 *      is focusable but never reports as intersecting.
 *
 * There is no polling anywhere.
 */

import type { Settings } from '../core/settings';
import { Composer } from '../ui/composer';
import { resolveSurface } from './registry';

/**
 * Larger than any document Letterboxd is going to serve. Used to ask an
 * `IntersectionObserver` "is this rendered?" rather than "is this on screen?".
 */
const RENDERED_ROOT_MARGIN = '100000px';

export interface AttachEngine {
  /** Re-applies settings to every live toolbar. */
  update(settings: Settings): void;
  /** Diagnostics for the options page. */
  count(): number;
  stop(): void;
}

export function startAttachEngine(initial: Settings): AttachEngine {
  let settings = initial;
  const composers = new Map<HTMLTextAreaElement, Composer>();
  const pending = new Set<HTMLTextAreaElement>();
  let frame: number | null = null;
  let stopped = false;

  const visibility = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const field = entry.target as HTMLTextAreaElement;
        // Drop it from `pending` as well as unobserving. `consider` refuses to
        // re-observe a field it thinks is already pending, so a field left
        // there after we stopped watching it can never be picked up again.
        pending.delete(field);
        visibility.unobserve(field);
        attach(field);
      }
    },
    // The margin is the whole point. An `IntersectionObserver` normally answers
    // "is this in the viewport", and that is the wrong question: a composer can
    // be open, on the page and perfectly real while sitting below the fold, and
    // waiting for it to be scrolled to meant the toolbar was missing exactly when
    // someone went looking for it.
    //
    // Expanding the root past any plausible document height turns the same
    // observer into "does this field have a layout box at all" — which is the
    // question we actually wanted. A closed modal is `display: none` and so has no
    // boxes and never intersects however large the root is, so nothing is built on
    // a page nobody composes on, and the performance thesis above survives intact.
    { rootMargin: RENDERED_ROOT_MARGIN },
  );

  function attach(field: HTMLTextAreaElement): void {
    if (stopped || !settings.enabled) return;
    if (composers.has(field)) return;
    if (!field.isConnected) return;

    const surface = resolveSurface(field);
    if (surface === null) return;

    try {
      composers.set(field, new Composer({ field, surface, settings }));
    } catch (error) {
      // A failure to build one toolbar must never take down the others, or the
      // page. Report it and move on.
      console.error('[boxd-format] could not attach to', surface.descriptor.id, error);
      composers.delete(field);
    }
  }

  function consider(field: HTMLTextAreaElement): void {
    if (composers.has(field) || pending.has(field)) return;
    if (resolveSurface(field) === null) return;
    pending.add(field);
    visibility.observe(field);
  }

  function considerTree(root: ParentNode): void {
    if (root instanceof HTMLTextAreaElement) {
      consider(root);
      return;
    }
    for (const field of root.querySelectorAll('textarea')) consider(field);
  }

  // --- 1. whatever is already in the document ------------------------------
  considerTree(document);

  // --- 2. whatever arrives later -------------------------------------------
  const mutations = new MutationObserver((records) => {
    // Cheap synchronous filter, expensive work deferred to a frame. Letterboxd's
    // own scripts mutate the DOM constantly; doing selector work inline here
    // would put us in the middle of their hot path.
    let interesting = false;
    for (const record of records) {
      for (const node of record.addedNodes) {
        if (node.nodeType !== Node.ELEMENT_NODE) continue;
        const element = node as Element;
        if (element.tagName === 'TEXTAREA' || element.querySelector?.('textarea') !== null) {
          interesting = true;
          break;
        }
      }
      if (interesting) break;
    }
    if (!interesting || frame !== null) return;

    frame = requestAnimationFrame(() => {
      frame = null;
      considerTree(document);
      reapCollected();
    });
  });
  mutations.observe(document.documentElement, { childList: true, subtree: true });

  // --- 3. backstop ----------------------------------------------------------
  const onFocusIn = (event: Event): void => {
    const target = event.target;
    if (target instanceof HTMLTextAreaElement) {
      pending.delete(target);
      visibility.unobserve(target);
      attach(target);
    }
  };
  document.addEventListener('focusin', onFocusIn, true);

  /** Drops toolbars whose field Letterboxd has removed from the document. */
  function reapCollected(): void {
    for (const [field, composer] of composers) {
      if (field.isConnected) continue;
      composer.destroy();
      composers.delete(field);
    }
    for (const field of pending) {
      if (!field.isConnected) {
        visibility.unobserve(field);
        pending.delete(field);
      }
    }
  }

  return {
    update(next: Settings): void {
      settings = next;
      if (!settings.enabled) {
        for (const composer of composers.values()) composer.destroy();
        composers.clear();
        return;
      }
      for (const composer of composers.values()) composer.updateSettings(next);

      // Re-enabling has to start the search over. Any field that became visible
      // while the extension was off was declined by `attach` and has already
      // been unobserved, and an observer does not re-report a target that never
      // stopped intersecting — so without dropping what we were waiting on,
      // turning the extension back on would leave the open composer bare until
      // the page was reloaded.
      for (const field of pending) visibility.unobserve(field);
      pending.clear();
      considerTree(document);
    },
    count(): number {
      return composers.size;
    },
    stop(): void {
      stopped = true;
      if (frame !== null) cancelAnimationFrame(frame);
      mutations.disconnect();
      visibility.disconnect();
      document.removeEventListener('focusin', onFocusIn, true);
      for (const composer of composers.values()) composer.destroy();
      composers.clear();
      pending.clear();
    },
  };
}
