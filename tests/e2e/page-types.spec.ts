/**
 * The page types the extension claims to work on, and what "working" means.
 *
 * No toolbar was appearing on a member review page (`/<user>/film/<slug>/`)
 * in Firefox. Every test in this suite had until then run against a *film* page
 * (`/film/<slug>/`), so nothing here could have caught a review-page-specific
 * break — or ruled one out. This file closes that gap.
 *
 * The second half is the more useful half. The extension attaches on visibility,
 * so "the composer is in the DOM but off screen" is a state in which having no
 * toolbar is *correct*, and it is indistinguishable from a bug if you are
 * looking at a browser rather than at a test. These tests pin that boundary down
 * so the next report can be answered by pointing at them.
 */

import type { Page } from '@playwright/test';

import {
  expect,
  FILM_URL,
  MEMBER_REVIEW_URL,
  PANELS,
  REVIEW_FIELD,
  test,
  TOOLBAR,
} from './fixtures';

test.describe('member review pages', () => {
  test('the toolbar appears on the composer of a member review page', async ({ context }) => {
    const page = await context.newPage();
    await page.goto(MEMBER_REVIEW_URL);

    await expect(page.locator(TOOLBAR)).toHaveCount(1);
    await expect(page.locator(`${TOOLBAR} [role="toolbar"]`)).toBeVisible();
    await expect(page.locator(PANELS)).toHaveCount(1);
  });

  test('it mounts in the same place as on a film page', async ({ context }) => {
    const anchorTagFor = async (url: string): Promise<string | null> => {
      const page = await context.newPage();
      await page.goto(url);
      await expect(page.locator(TOOLBAR)).toHaveCount(1);
      return page.evaluate(
        (selector) =>
          document.querySelector(selector)?.previousElementSibling?.tagName.toLowerCase() ?? null,
        REVIEW_FIELD,
      );
    };

    expect(await anchorTagFor(MEMBER_REVIEW_URL)).toBe(TOOLBAR);
    expect(await anchorTagFor(FILM_URL)).toBe(TOOLBAR);
  });

  test('it builds nothing while the modal is still shut', async ({ context }) => {
    const page = await context.newPage();
    await page.goto(`${MEMBER_REVIEW_URL}?composer=closed`);

    await expect(page.locator(REVIEW_FIELD)).toHaveCount(1);
    await expect(page.locator(REVIEW_FIELD)).toBeHidden();
    await expect(page.locator(TOOLBAR)).toHaveCount(0);
  });
});

/**
 * The bug that actually broke the real site.
 *
 * Letterboxd ships `*:not(:defined) { visibility: hidden }` — the usual guard
 * against unregistered web components flashing before they upgrade. The toolbar
 * mounts on custom element tags that this extension never registers, so the rule
 * matched every host and hid it. `visibility` inherits, so the whole shadow tree
 * went too, and the result was a toolbar that built correctly, sized correctly,
 * positioned correctly and drew nothing at all.
 *
 * Everything else was green when this shipped, because a fixture page without
 * that one line cannot see it. The rule now lives in the shared fixture, so every
 * test in this suite runs against it; this test states the requirement outright so
 * the reason is discoverable when it matters.
 */
test.describe('the page cannot hide the toolbar', () => {
  test('the toolbar is visible even though its tag is never registered', async ({ page }) => {
    const host = page.locator(TOOLBAR);
    await expect(host).toHaveCount(1);

    // Confirm the fixture really is reproducing the hostile rule, so this test
    // cannot quietly stop testing anything.
    expect(await page.evaluate(() => customElements.get('boxd-format-toolbar') ?? null)).toBeNull();
    expect(
      await page.evaluate(() =>
        [...document.styleSheets].some((sheet) => {
          try {
            return [...sheet.cssRules].some((rule) => rule.cssText.includes(':not(:defined)'));
          } catch {
            return false;
          }
        }),
      ),
    ).toBe(true);

    await expect(host).toBeVisible();
    await expect(page.locator(`${TOOLBAR} button[data-command="bold"]`)).toBeVisible();
    expect(await host.evaluate((el) => getComputedStyle(el).visibility)).toBe('visible');
  });

  test('the panel host is visible too', async ({ page }) => {
    // Same failure, second host: the preview and lint panels mount separately and
    // matched the same rule.
    await expect(page.locator(PANELS)).toHaveCount(1);
    expect(
      await page.locator(PANELS).evaluate((el) => getComputedStyle(el).visibility),
    ).toBe('visible');
  });
});

test.describe('rendered, not merely on screen', () => {
  /** Opens the composer with the field pushed far below the fold. */
  const openBelowTheFold = async (page: Page): Promise<void> => {
    await page.evaluate(() => {
      const spacer = document.createElement('div');
      spacer.style.height = '4000px';
      document.body.prepend(spacer);
      (window as unknown as { __openComposer(): void }).__openComposer();
      window.scrollTo(0, 0);
    });
  };

  test('the toolbar is there for a composer below the fold, unscrolled', async ({ context }) => {
    const page = await context.newPage();
    await page.goto(`${MEMBER_REVIEW_URL}?composer=closed`);
    await openBelowTheFold(page);

    // This is the behaviour that was wrong. Attachment used to wait for the field
    // to enter the viewport, so opening a tall modal and scrolling down to write
    // meant arriving at a composer with no toolbar on it — and nothing anywhere
    // saying why.
    await expect(page.locator(TOOLBAR)).toHaveCount(1);

    // Still off screen: the toolbar exists because the field is *rendered*, and
    // that is the whole distinction being asserted here.
    const scrolled = await page.evaluate(() => window.scrollY);
    expect(scrolled).toBe(0);
  });

  test('a composer that is not rendered at all still builds nothing', async ({ context }) => {
    const page = await context.newPage();
    await page.goto(`${MEMBER_REVIEW_URL}?composer=closed`);

    // The other side of the same coin, and the reason the performance thesis
    // survives the change above: a closed modal is `display: none`, has no layout
    // boxes, and so never intersects however far the observer's root is expanded.
    await expect(page.locator(REVIEW_FIELD)).toHaveCount(1);
    await expect(page.locator(TOOLBAR)).toHaveCount(0);

    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await expect(page.locator(TOOLBAR)).toHaveCount(0);
  });

  // The `focusin` backstop is covered in tests/unit/attach.test.ts instead. It
  // only matters when the observer never reports a field, and there is no honest
  // way to suppress a real `IntersectionObserver` from inside the page — a test
  // here could not tell the backstop's toolbar from the observer's.
});

/**
 * `pagehide` is not a teardown signal.
 *
 * The content script used to stop the whole engine on the first `pagehide`, once
 * and for good. But Firefox also fires it when a page goes into the back/forward
 * cache, and coming back restores that same document *without* re-running content
 * scripts — so the engine was already stopped and the toolbar never returned. No
 * error, no log, and only a reload fixed it. This is the shape of the bug that
 * the toolbar went missing in the first place.
 *
 * Dispatching the event directly rather than driving real history is deliberate:
 * whether a browser actually uses its back/forward cache in automation is not
 * something a test should depend on, and the listener is what regressed.
 */
test('the toolbar survives a pagehide, as it would a back/forward restore', async ({ page }) => {
  await expect(page.locator(TOOLBAR)).toHaveCount(1);

  await page.evaluate(() => {
    window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
  });

  await expect(page.locator(TOOLBAR)).toHaveCount(1);
  await expect(page.locator(`${TOOLBAR} [role="toolbar"]`)).toBeVisible();

  // And it is still live, not just still in the DOM.
  await page.locator(REVIEW_FIELD).fill('still working');
  await page.locator(REVIEW_FIELD).evaluate((el) => {
    (el as HTMLTextAreaElement).setSelectionRange(0, 5);
  });
  await page.locator(`${TOOLBAR} button[data-command="bold"]`).click();

  await expect(page.locator(REVIEW_FIELD)).toHaveValue('<b>still</b> working');
});
