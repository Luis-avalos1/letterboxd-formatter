/**
 * The two features that touch the world outside the textarea: the clipboard and
 * persistent storage. Both are easy to get subtly wrong in ways unit tests
 * cannot see, so they get driven through a real browser.
 */

import { expect, PANELS, REVIEW_FIELD, test, TOOLBAR } from './fixtures';
import type { Page } from '@playwright/test';

/**
 * Fires a paste with real clipboard flavours.
 *
 * Playwright cannot write `text/html` to the system clipboard, so the event is
 * constructed directly — which is exactly what the browser dispatches, so the
 * handler under test cannot tell the difference.
 */
async function paste(page: Page, flavours: { html?: string; text?: string }): Promise<void> {
  await page.locator(REVIEW_FIELD).evaluate((el, data) => {
    const transfer = new DataTransfer();
    if (data.html !== undefined) transfer.setData('text/html', data.html);
    if (data.text !== undefined) transfer.setData('text/plain', data.text);
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true, cancelable: true }));
  }, flavours);
}

test.describe('pasting', () => {
  test('rich text keeps its formatting', async ({ page }) => {
    const field = page.locator(REVIEW_FIELD);
    await field.click();
    await paste(page, {
      html: '<p>A <strong>quietly devastating</strong> film about <em>class</em>.</p>',
      text: 'A quietly devastating film about class.',
    });

    await expect(field).toHaveValue('A <b>quietly devastating</b> film about <i>class</i>.');
  });

  test('links survive, with their address', async ({ page }) => {
    const field = page.locator(REVIEW_FIELD);
    await field.click();
    await paste(page, {
      html: '<p>See <a href="https://letterboxd.com/film/burning-2018/">Burning</a>.</p>',
      text: 'See Burning.',
    });

    await expect(field).toHaveValue(
      'See <a href="https://letterboxd.com/film/burning-2018/">Burning</a>.',
    );
  });

  test('dangerous links are reduced to their text', async ({ page }) => {
    const field = page.locator(REVIEW_FIELD);
    await field.click();
    await paste(page, {
      html: '<p><b>hi</b> <a href="javascript:alert(1)">click me</a></p>',
      text: 'hi click me',
    });

    await expect(field).toHaveValue('<b>hi</b> click me');
    await expect(field).not.toHaveValue(/javascript:/);
  });

  test('markdown drafted elsewhere is converted', async ({ page }) => {
    const field = page.locator(REVIEW_FIELD);
    await field.click();
    await paste(page, { text: 'A **quietly devastating** film.' });

    await expect(field).toHaveValue('A <b>quietly devastating</b> film.');
  });

  test('plain prose is left to the browser', async ({ page }) => {
    const field = page.locator(REVIEW_FIELD);
    await field.click();
    // No preventDefault means the browser inserts it; the value staying empty
    // here proves we did not intercept, because the synthetic event carries no
    // default paste action.
    await paste(page, { text: 'Just an ordinary sentence.' });

    await expect(field).toHaveValue('');
  });

  test('unsupported tags are dropped but their words survive', async ({ page }) => {
    const field = page.locator(REVIEW_FIELD);
    await field.click();
    await paste(page, {
      html: '<h2>Verdict</h2><p><u>Underlined</u> and <b>bold</b>.</p>',
      text: 'Verdict Underlined and bold.',
    });

    const value = await field.inputValue();
    expect(value).toContain('<b>bold</b>');
    expect(value).toContain('Underlined');
    expect(value).not.toContain('<u>');
    expect(value).not.toContain('<h2>');
  });
});

test.describe('draft recovery', () => {
  test('offers to restore what was being written, and does not restore it uninvited', async ({
    context,
  }) => {
    const first = await context.newPage();
    await first.goto('https://letterboxd.com/film/parasite-2019/');
    await first.locator(TOOLBAR).waitFor();
    await first
      .locator(REVIEW_FIELD)
      .fill('An hour of writing that the modal is about to swallow.');
    // Autosave is debounced; give it room.
    await first.waitForTimeout(2200);
    await first.close();

    const second = await context.newPage();
    await second.goto('https://letterboxd.com/film/parasite-2019/');
    await second.locator(TOOLBAR).waitFor();

    const restore = second.locator(`${PANELS} .restore`);
    await expect(restore).toBeVisible();
    // Crucially: offered, not applied.
    await expect(second.locator(REVIEW_FIELD)).toHaveValue('');

    await restore.locator('button:has-text("Restore")').click();
    await expect(second.locator(REVIEW_FIELD)).toHaveValue(
      'An hour of writing that the modal is about to swallow.',
    );
    await expect(restore).toBeHidden();
    await second.close();
  });

  test('discarding a draft means it stays gone', async ({ context }) => {
    const first = await context.newPage();
    await first.goto('https://letterboxd.com/film/parasite-2019/');
    await first.locator(TOOLBAR).waitFor();
    await first.locator(REVIEW_FIELD).fill('Something I will change my mind about.');
    await first.waitForTimeout(2200);
    await first.close();

    const second = await context.newPage();
    await second.goto('https://letterboxd.com/film/parasite-2019/');
    await second.locator(`${PANELS} .restore button:has-text("Discard")`).click();
    await second.close();

    const third = await context.newPage();
    await third.goto('https://letterboxd.com/film/parasite-2019/');
    await third.locator(TOOLBAR).waitFor();
    await third.waitForTimeout(500);
    await expect(third.locator(`${PANELS} .restore`)).toHaveCount(0);
    await third.close();
  });

  test('nothing is offered when there is nothing worth recovering', async ({ context }) => {
    const first = await context.newPage();
    await first.goto('https://letterboxd.com/film/parasite-2019/');
    await first.locator(TOOLBAR).waitFor();
    await first.locator(REVIEW_FIELD).fill('nope'); // below the minimum length
    await first.waitForTimeout(2200);
    await first.close();

    const second = await context.newPage();
    await second.goto('https://letterboxd.com/film/parasite-2019/');
    await second.locator(TOOLBAR).waitFor();
    await second.waitForTimeout(500);
    await expect(second.locator(`${PANELS} .restore`)).toHaveCount(0);
    await second.close();
  });
});
