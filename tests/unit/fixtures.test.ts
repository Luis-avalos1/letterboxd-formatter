/**
 * Holds the "one modal everywhere" claim still.
 *
 * The whole attach strategy rests on a single observation: Letterboxd
 * server-renders one global log/review modal into every page, hidden, and the
 * composer inside it is the same composer wherever you are. Issue #1 reported a
 * missing toolbar on a member review page (`/<user>/film/<slug>/`) — a page type
 * nothing in this suite had ever looked at — so the claim was, at that point, an
 * assumption rather than a fact.
 *
 * These tests turn it into a fact that CI re-checks. If Letterboxd ever starts
 * serving a different composer on review pages, the equivalence test below fails
 * and names the page type that diverged.
 *
 * @vitest-environment jsdom
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import { probeSurfaces, resolveSurface } from '../../src/surfaces/registry';

const read = (name: string): string =>
  readFileSync(resolve(process.cwd(), 'tests/fixtures/letterboxd', name), 'utf8');

/** From a film page: `/film/<slug>/`. */
const FILM_PAGE = read('review-modal.html');
/** From a member review page: `/<user>/film/<slug>/`. */
const MEMBER_REVIEW_PAGE = read('member-review-modal.html');

/**
 * Strips the two things that legitimately differ between two captures of the
 * same modal: our provenance header, and the UUID Letterboxd mints per render.
 */
function normalise(fixture: string): string {
  return fixture
    .replace(/^<!--[\s\S]*?-->\s*/, '')
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, 'UUID')
    .trim();
}

const BOTH_PAGES: ReadonlyArray<[string, string]> = [
  ['film page', FILM_PAGE],
  ['member review page', MEMBER_REVIEW_PAGE],
];

describe('the log/review modal is the same on every page type', () => {
  it('is byte-identical between a film page and a member review page', () => {
    // Not "structurally similar" — identical. Asserting the strongest true thing
    // means the test fails the moment it stops being true, which is the point.
    expect(normalise(MEMBER_REVIEW_PAGE)).toBe(normalise(FILM_PAGE));
  });

  it.each(BOTH_PAGES)('resolves the review composer on a %s', (_label, fixture) => {
    document.body.innerHTML = fixture;
    const field = document.querySelector('textarea[name="review"]');

    expect(field).not.toBeNull();
    const resolved = resolveSurface(field as Element);
    expect(resolved?.descriptor.id).toBe('review');
    expect(resolved?.matchedSelector).toBe('textarea[name="review"]');
    expect(resolved?.viaFallback).toBe(false);
  });

  it.each(BOTH_PAGES)(
    'ships the composer hidden behind the compose wizard step on a %s',
    (_label, fixture) => {
      document.body.innerHTML = fixture;
      const step = document.querySelector('[data-js-wizard-step="compose"]');

      // This is why no toolbar on a freshly-loaded page is correct behaviour
      // rather than a bug: the composer exists, but nobody can see it yet.
      expect(step).not.toBeNull();
      expect(step?.hasAttribute('hidden')).toBe(true);
      expect(step?.contains(document.querySelector('textarea[name="review"]'))).toBe(true);
    },
  );

  it.each(BOTH_PAGES)('probes identically on a %s', (_label, fixture) => {
    document.body.innerHTML = fixture;
    const review = probeSurfaces(document).find((p) => p.id === 'review');
    expect(review?.resolvedBy).toBe('textarea[name="review"]');
    expect(review?.count).toBe(1);
  });
});
