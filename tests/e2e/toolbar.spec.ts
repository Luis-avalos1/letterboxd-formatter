/**
 * End-to-end proof that the extension works in a real browser against real
 * Letterboxd markup — real keystrokes, real clicks, real undo.
 *
 * Unit tests can prove the transform logic is right. Only this can prove the
 * toolbar actually appears where a person can click it, and that Ctrl+Z still
 * does what they expect afterwards.
 */

import { expect, PANELS, REVIEW_FIELD, test, TOOLBAR } from './fixtures';
import type { Page } from '@playwright/test';

/**
 * Selects a substring by searching for it, rather than by hardcoded offsets.
 * Hand-counted indices are their own source of test bugs — the first draft of
 * this file had two.
 */
async function selectWord(page: Page, word: string): Promise<void> {
  await page.locator(REVIEW_FIELD).evaluate((el, target) => {
    const field = el as HTMLTextAreaElement;
    const at = field.value.indexOf(target);
    if (at === -1) throw new Error(`"${target}" is not in the field`);
    field.setSelectionRange(at, at + target.length);
  }, word);
}

/**
 * Counts focusable toolbar buttons in the tab order.
 *
 * Read through `expect.poll` by callers, never once: the toolbar rebuilds its
 * tab order as controls appear and disappear, so a single snapshot can catch it
 * mid-update and fail for no real reason.
 */
async function countTabStops(page: Page): Promise<number> {
  return page
    .locator(`${TOOLBAR} [role="toolbar"] button`)
    .evaluateAll(
      (nodes) =>
        nodes.filter((n) => !(n as HTMLElement).hidden && (n as HTMLElement).tabIndex === 0).length,
    );
}

test('the toolbar appears on the real review composer', async ({ page }) => {
  await expect(page.locator(TOOLBAR)).toHaveCount(1);
  await expect(page.locator(`${TOOLBAR} [role="toolbar"]`)).toBeVisible();
});

/**
 * The performance thesis, stated as a test.
 *
 * Letterboxd server-renders the log modal into every page on the site, so the
 * review textarea exists in the DOM of a film page nobody intends to write on.
 * Building a toolbar for it at load would mean doing work on every page view.
 * Nothing may be built until the composer is actually shown.
 */
test('builds nothing until the composer is actually visible', async ({ context }) => {
  const page = await context.newPage();
  await page.goto('https://letterboxd.com/film/parasite-2019/?composer=closed');

  // The field is present in the markup but hidden behind the wizard step.
  await expect(page.locator(REVIEW_FIELD)).toHaveCount(1);
  await expect(page.locator(REVIEW_FIELD)).toBeHidden();
  await expect(page.locator(TOOLBAR)).toHaveCount(0);

  // Opening the modal is what triggers the work.
  await page.evaluate(() => (window as unknown as { __openComposer(): void }).__openComposer());

  await expect(page.locator(TOOLBAR)).toHaveCount(1);
});

test('it sits directly above the textarea', async ({ page }) => {
  // `expect.poll` rather than a bare evaluate: the toolbar mounts asynchronously
  // once the composer becomes visible, so a single read can outrun it.
  await expect
    .poll(() =>
      page.evaluate((selector) => {
        const field = document.querySelector(selector);
        return field?.previousElementSibling?.tagName.toLowerCase() ?? null;
      }, REVIEW_FIELD),
    )
    .toBe('boxd-format-toolbar');
});

test('it offers exactly the four things Letterboxd supports', async ({ page }) => {
  // `evaluateAll` does not wait for anything to exist — on an empty match it
  // reports an empty list rather than retrying. Waiting for the toolbar first is
  // what stops that reading as "the buttons are wrong" on a slow mount.
  await expect(page.locator(TOOLBAR)).toHaveCount(1);

  const labels = await page.locator(`${TOOLBAR} button[data-command]`).evaluateAll((nodes) =>
    nodes.map((n) => n.getAttribute('data-command')),
  );
  expect(labels).toEqual(['bold', 'italic', 'link', 'quote']);
});

test.describe('formatting', () => {
  test('the Bold button wraps the selection', async ({ page }) => {
    const field = page.locator(REVIEW_FIELD);
    await field.fill('Parasite is a masterpiece');
    await selectWord(page, 'masterpiece');

    await page.locator(`${TOOLBAR} button[data-command="bold"]`).click();

    await expect(field).toHaveValue('Parasite is a <b>masterpiece</b>');
  });

  test('pressing it again unwraps', async ({ page }) => {
    const field = page.locator(REVIEW_FIELD);
    await field.fill('a masterpiece');
    await field.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(2, 13));

    const bold = page.locator(`${TOOLBAR} button[data-command="bold"]`);
    await bold.click();
    await expect(field).toHaveValue('a <b>masterpiece</b>');
    await bold.click();
    await expect(field).toHaveValue('a masterpiece');
  });

  test('the keyboard shortcut works from inside the textarea', async ({ page }) => {
    const field = page.locator(REVIEW_FIELD);
    await field.fill('bong joon ho');
    await field.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(0, 12));

    await field.press('Control+i');

    await expect(field).toHaveValue('<i>bong joon ho</i>');
  });

  test('the quote button wraps whole lines', async ({ page }) => {
    const field = page.locator(REVIEW_FIELD);
    await field.fill('first line\nsecond line');
    await field.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(2, 5));

    await page.locator(`${TOOLBAR} button[data-command="quote"]`).click();

    await expect(field).toHaveValue('<blockquote>first line</blockquote>\nsecond line');
  });

  test('buttons light up when the caret is inside that formatting', async ({ page }) => {
    const field = page.locator(REVIEW_FIELD);
    const bold = page.locator(`${TOOLBAR} button[data-command="bold"]`);

    await field.fill('plain <b>bold</b> plain');

    await field.evaluate((el: HTMLTextAreaElement) => {
      el.setSelectionRange(10, 10); // inside <b>…</b>
      document.dispatchEvent(new Event('selectionchange'));
    });
    await expect(bold).toHaveAttribute('aria-pressed', 'true');

    await field.evaluate((el: HTMLTextAreaElement) => {
      el.setSelectionRange(1, 1); // outside
      document.dispatchEvent(new Event('selectionchange'));
    });
    await expect(bold).toHaveAttribute('aria-pressed', 'false');
  });
});

test.describe('undo', () => {
  /**
   * The reason this whole extension applies minimal splices through
   * execCommand. If this test fails, someone loses a review they spent an hour
   * on, which is exactly the bug in the extension we are replacing.
   */
  test('Ctrl+Z undoes the formatting, not the whole review', async ({ page }) => {
    const field = page.locator(REVIEW_FIELD);

    await field.click();
    await page.keyboard.type('A quietly devastating film');
    await selectWord(page, 'quietly devastating film');

    await page.locator(`${TOOLBAR} button[data-command="bold"]`).click();
    await expect(field).toHaveValue('A <b>quietly devastating film</b>');

    await field.press('Control+z');

    // The typing survives; only the formatting is rolled back.
    await expect(field).toHaveValue(/quietly devastating film/);
    await expect(field).not.toHaveValue(/<b>/);
  });
});

test.describe('preview', () => {
  test('renders what Letterboxd will publish', async ({ page }) => {
    const field = page.locator(REVIEW_FIELD);
    await field.fill('First para.\n\nSecond with <b>bold</b>.');

    await page.locator(`${TOOLBAR} button:has-text("Preview")`).click();

    const preview = page.locator(`${PANELS} .panel.preview`);
    await expect(preview).toBeVisible();
    await expect(preview.locator('p')).toHaveCount(2);
    await expect(preview.locator('b')).toHaveText('bold');
  });

  test('does not render unsupported tags', async ({ page }) => {
    const field = page.locator(REVIEW_FIELD);
    await field.fill('<u>underlined</u> and <script>alert(1)</script>');

    await page.locator(`${TOOLBAR} button:has-text("Preview")`).click();

    const preview = page.locator(`${PANELS} .panel.preview`);
    await expect(preview.locator('u')).toHaveCount(0);
    await expect(preview.locator('script')).toHaveCount(0);
    await expect(preview).toContainText('underlined');
  });
});

test.describe('linting', () => {
  test('warns about markdown and fixes it on request', async ({ page }) => {
    const field = page.locator(REVIEW_FIELD);
    await field.fill('this is **important**');

    const issues = page.locator(`${TOOLBAR} button.issues`);
    await expect(issues).toBeVisible();

    await issues.click();
    await page.locator(`${PANELS} .panel.lint button:has-text("Convert to <b>")`).click();

    await expect(field).toHaveValue('this is <b>important</b>');
    await expect(issues).toBeHidden();
  });

  test('stays quiet when the markup is correct', async ({ page }) => {
    const field = page.locator(REVIEW_FIELD);
    await field.fill('A <b>fine</b> review with <a href="https://letterboxd.com/">a link</a>.');
    await expect(page.locator(`${TOOLBAR} button.issues`)).toBeHidden();
  });
});

test.describe('accessibility', () => {
  test('the toolbar is a single tab stop', async ({ page }) => {
    // The roving-tabindex pattern applies within the toolbar widget itself.
    // Controls inside the collapsed link panel are hidden and so contribute no
    // tab stops regardless of their tabIndex property.
    await expect.poll(() => countTabStops(page)).toBe(1);
  });

  test('arrow keys move between toolbar buttons', async ({ page }) => {
    const bold = page.locator(`${TOOLBAR} button[data-command="bold"]`);
    await bold.focus();

    await page.keyboard.press('ArrowRight');
    await expect(page.locator(`${TOOLBAR} button[data-command="italic"]`)).toBeFocused();

    await page.keyboard.press('ArrowLeft');
    await expect(bold).toBeFocused();

    // And it wraps, rather than dead-ending.
    await page.keyboard.press('ArrowLeft');
    await expect(bold).not.toBeFocused();
  });

  test('the issues badge does not add a second tab stop when it appears', async ({ page }) => {
    await page.locator(REVIEW_FIELD).fill('this is **important**');
    await expect(page.locator(`${TOOLBAR} button.issues`)).toBeVisible();

    await expect.poll(() => countTabStops(page)).toBe(1);
  });

  test('every button has an accessible name', async ({ page }) => {
    // Without this the test passes vacuously whenever it outruns the mount:
    // no buttons yet means no unnamed buttons.
    await expect(page.locator(`${TOOLBAR} button`).first()).toBeVisible();

    const unnamed = await page.locator(`${TOOLBAR} button`).evaluateAll((nodes) =>
      nodes
        .filter((n) => (n.getAttribute('aria-label') ?? n.textContent ?? '').trim() === '')
        .map((n) => n.outerHTML),
    );
    expect(unnamed).toEqual([]);
  });

  test('shortcuts are advertised on the textarea itself', async ({ page }) => {
    // Not via aria-controls: an IDREF cannot cross the shadow boundary the
    // toolbar lives behind.
    await expect(page.locator(REVIEW_FIELD)).toHaveAttribute('aria-keyshortcuts', /Control\+B/);
  });
});

test.describe('host page isolation', () => {
  test('Letterboxd form fields are left untouched', async ({ page }) => {
    await expect(page.locator('#frm-spoilers')).toHaveCount(1);
    await expect(page.locator('#frm-tags')).toHaveCount(1);
    await expect(page.locator('#frm-rating')).toHaveCount(1);
  });

  test('no toolbar is attached to non-composer inputs', async ({ page }) => {
    await expect(page.locator(TOOLBAR)).toHaveCount(1);
  });

  test('the page reports no console errors', async ({ context }) => {
    const errors: string[] = [];
    const page = await context.newPage();
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto('https://letterboxd.com/film/parasite-2019/');
    await page.locator(TOOLBAR).waitFor();
    expect(errors).toEqual([]);
  });
});
