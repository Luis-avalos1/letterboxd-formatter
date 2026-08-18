/**
 * The drift watchdog: does this build still fit the live Letterboxd?
 *
 * This is the piece that makes "maintained" mean something. The previous
 * generation of Letterboxd formatting extensions all broke the same way — the
 * site changed in December 2024, nobody noticed for weeks, and the reports that
 * eventually arrived were one-star reviews saying "doesn't work". By the time
 * anyone knew, the users were gone.
 *
 * So CI asks the question weekly, against the real site, and opens an issue when
 * the answer changes. We find out before anyone else does.
 *
 * This runs against production Letterboxd, so it is kept out of the normal test
 * run and given its own config. It is allowed to be inconclusive: Cloudflare may
 * serve a challenge to a datacentre IP, and that is not the same as breakage.
 */

import { expect, test } from '@playwright/test';

import { SURFACES } from '../../src/surfaces/registry';

const PAGES = [
  'https://letterboxd.com/film/parasite-2019/',
  'https://letterboxd.com/films/popular/',
];

/** Cloudflare interstitials are not evidence about our selectors either way. */
async function assertRealPage(html: string, url: string): Promise<void> {
  const challenged = html.includes('cf-chl') || html.includes('Just a moment');
  test.skip(challenged, `Cloudflare challenged the request for ${url} — inconclusive, not a failure`);
  expect(html.length, `${url} returned a suspiciously small page`).toBeGreaterThan(20_000);
}

test.describe('live Letterboxd still matches the surface registry', () => {
  for (const url of PAGES) {
    test(`review composer is reachable on ${new URL(url).pathname}`, async ({ page }) => {
      await page.goto(url, { waitUntil: 'domcontentloaded' });
      await assertRealPage(await page.content(), url);

      const review = SURFACES.find((s) => s.id === 'review');
      expect(review, 'the review surface must exist in the registry').toBeDefined();

      const results = await page.evaluate(
        (selectors) =>
          selectors.map((selector) => {
            try {
              return { selector, count: document.querySelectorAll(selector).length };
            } catch {
              return { selector, count: -1 };
            }
          }),
        [...(review?.match ?? [])],
      );

      const working = results.filter((r) => r.count > 0);
      expect(
        working.length,
        `No selector for the review composer resolved on ${url}.\n` +
          `Letterboxd has changed its markup. Update src/surfaces/registry.ts and\n` +
          `re-capture tests/fixtures/letterboxd/review-modal.html.\n` +
          `Tried:\n${results.map((r) => `  ${r.selector} → ${r.count}`).join('\n')}`,
      ).toBeGreaterThan(0);

      // The top-ranked selector is the one we rely on. If a lower-ranked
      // fallback is carrying the load, that is a warning worth surfacing even
      // though the extension still works.
      const primary = results[0];
      if (primary !== undefined && primary.count === 0) {
        console.warn(
          `::warning::Primary selector "${primary.selector}" no longer resolves on ${url}; ` +
            `a fallback is doing the work. Re-rank src/surfaces/registry.ts.`,
        );
      }
    });
  }

  /**
   * Member review pages (`/<user>/film/<slug>/`) are the page type first reported broken,
   * and the one place the "one modal on every page" claim could quietly stop
   * being true. The URL is resolved from the film page rather than hardcoded:
   * any particular review can be deleted, and a 404 a year from now would read
   * as breakage when it is nothing of the sort.
   */
  test('the review composer is reachable on a member review page', async ({ page }) => {
    await page.goto(PAGES[0] as string, { waitUntil: 'domcontentloaded' });
    await assertRealPage(await page.content(), PAGES[0] as string);

    const href = await page.evaluate(
      () =>
        [...document.querySelectorAll('a[href]')]
          .map((a) => a.getAttribute('href'))
          .find((h) => h !== null && /^\/[^/]+\/film\/[^/]+\/(\d+\/)?$/.test(h)) ?? null,
    );
    test.skip(href === null, 'no member review was linked from the film page — inconclusive');

    const url = new URL(href as string, PAGES[0] as string).href;
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    await assertRealPage(await page.content(), url);

    const found = await page.evaluate(
      () => document.querySelectorAll('textarea[name="review"]').length,
    );
    expect(
      found,
      `The log/review modal is missing from ${url}.\n` +
        `Letterboxd server-renders it into every page type today, and both the\n` +
        `attach engine and tests/fixtures/letterboxd/member-review-modal.html\n` +
        `depend on that. If this has changed, review pages need their own handling.`,
    ).toBeGreaterThan(0);
  });

  test('the composer is still a plain textarea, not a rich-text editor', async ({ page }) => {
    // If Letterboxd ever ships a WYSIWYG editor, every assumption in this
    // codebase changes at once. Better to learn it from CI than from users.
    await page.goto(PAGES[0] as string, { waitUntil: 'domcontentloaded' });
    await assertRealPage(await page.content(), PAGES[0] as string);

    const shape = await page.evaluate(() => {
      const field = document.querySelector('textarea[name="review"]');
      return {
        exists: field !== null,
        tag: field?.tagName.toLowerCase() ?? null,
        contentEditable: document.querySelectorAll('[contenteditable="true"]').length,
      };
    });

    expect(shape.exists, 'textarea[name="review"] has disappeared from Letterboxd').toBe(true);
    expect(shape.tag).toBe('textarea');
  });
});
