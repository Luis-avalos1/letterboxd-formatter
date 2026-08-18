/**
 * Loads the built extension into a real Chromium and serves the captured
 * Letterboxd markup at the real letterboxd.com origin.
 *
 * Serving it at the real origin (via request interception) rather than from
 * localhost matters: the content script's `matches` pattern is
 * `https://*.letterboxd.com/*`, so a localhost page would prove only that our
 * code runs, not that it runs *where we claim it does*. This way the manifest
 * match pattern is under test too.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test as base, chromium, type BrowserContext, type Page } from '@playwright/test';

const ROOT = process.cwd();
const EXTENSION_PATH = resolve(ROOT, '.output/chrome-mv3');

export const REVIEW_MODAL_FIXTURE = readFileSync(
  resolve(ROOT, 'tests/fixtures/letterboxd/review-modal.html'),
  'utf8',
);

/**
 * The same modal as captured from a member review page, `/<user>/film/<slug>/`.
 *
 * Kept as its own capture rather than reusing the film-page one so that these
 * tests genuinely exercise that page type. The two are byte-identical today and
 * tests/unit/fixtures.test.ts asserts it; the day they diverge, this is the
 * fixture that starts telling the truth about review pages on its own.
 */
export const MEMBER_REVIEW_MODAL_FIXTURE = readFileSync(
  resolve(ROOT, 'tests/fixtures/letterboxd/member-review-modal.html'),
  'utf8',
);

/** A film page: `/film/<slug>/`. */
export const FILM_URL = 'https://letterboxd.com/film/parasite-2019/';
/** A member review page: `/<user>/film/<slug>/` — the page type first reported broken. */
export const MEMBER_REVIEW_URL = 'https://letterboxd.com/superpulse/film/parasite-2019/';

/** Member review paths carry a username segment ahead of `/film/`. */
export function isMemberReviewPath(url: string): boolean {
  return /^\/[^/]+\/film\//.test(new URL(url).pathname);
}

/**
 * Wraps the captured fragment in a page.
 *
 * Two details of the real markup matter here. Letterboxd's log modal is a
 * Bootstrap `.modal` (hidden until shown), and the review field lives inside a
 * second wizard step, `<section data-js-wizard-step="compose" hidden>`, which is
 * only revealed once a film is chosen. So the composer is genuinely invisible on
 * page load — which is precisely why the extension attaches on visibility rather
 * than on existence.
 *
 * `__openComposer()` reproduces what Letterboxd does when the modal opens, so
 * tests can exercise both states.
 */
export function pageFor(fragment: string, open: boolean): string {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Letterboxd test page</title>
<style>
  /* Copied from Letterboxd's own stylesheet, and load-bearing.
     It is the standard anti-flash guard for web components, and because this
     extension mounts its toolbars on custom element tags it never registers, it
     matched them and hid every toolbar on the real site. A fixture page without
     it passes while production is broken, which is exactly what happened, so it
     belongs here rather than in one dedicated test. */
  *:not(:defined) { visibility: hidden; }

  body { background:#14181c; color:#9ab; font-family:system-ui, sans-serif; margin:0; padding:24px; }
  .modal { display:block !important; opacity:1 !important; }
  textarea { width:100%; min-height:140px; background:#2c3440; color:#fff;
             border:1px solid #456; border-radius:4px; padding:10px; font:inherit; }
  [hidden] { display:none !important; }
</style></head>
<body>${fragment}
<script>
  window.__openComposer = function () {
    document.querySelectorAll('[data-js-wizard-step="compose"]').forEach(function (step) {
      step.removeAttribute('hidden');
    });
  };
  if (${String(open)}) window.__openComposer();
</script>
</body></html>`;
}

export const test = base.extend<{ context: BrowserContext; page: Page }>({
  // eslint-disable-next-line no-empty-pattern -- Playwright's fixture signature
  context: async ({}, use) => {
    const context = await chromium.launchPersistentContext('', {
      channel: 'chromium',
      args: [
        `--disable-extensions-except=${EXTENSION_PATH}`,
        `--load-extension=${EXTENSION_PATH}`,
        '--no-first-run',
      ],
    });

    // Every letterboxd.com navigation is answered with our fixture. Adding
    // `?composer=closed` serves it with the modal still shut, so tests can prove
    // the extension does nothing until the composer is actually on screen.
    //
    // Which fixture depends on the path, so a test that navigates to a member
    // review page is served the capture taken from a member review page.
    await context.route('https://letterboxd.com/**', async (route) => {
      const url = route.request().url();
      const open = !url.includes('composer=closed');
      const fixture = isMemberReviewPath(url) ? MEMBER_REVIEW_MODAL_FIXTURE : REVIEW_MODAL_FIXTURE;
      await route.fulfill({
        status: 200,
        contentType: 'text/html; charset=utf-8',
        body: pageFor(fixture, open),
      });
    });

    await use(context);
    await context.close();
  },

  page: async ({ context }, use) => {
    const page = await context.newPage();
    await page.goto(FILM_URL);
    await use(page);
  },
});

export { expect } from '@playwright/test';

/** The toolbar lives in a shadow root; Playwright pierces it automatically. */
export const TOOLBAR = 'boxd-format-toolbar';
/** Preview and lint render below the field, in their own host. */
export const PANELS = 'boxd-format-panels';
export const REVIEW_FIELD = 'textarea[name="review"]';
