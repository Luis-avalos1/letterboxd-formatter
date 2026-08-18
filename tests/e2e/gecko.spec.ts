/**
 * Gecko coverage.
 *
 * Issue #1 was reported on Firefox, and at the time every one of the 31 E2E
 * tests ran in Chromium. "Works on Firefox" was an assumption with nothing
 * behind it, so the report could not be confirmed or dismissed without a person
 * driving a browser by hand.
 *
 * **What this covers.** The built `firefox-mv3` content script, verbatim, running
 * in a real Gecko page against real Letterboxd markup: settings loading, the
 * attach engine's observers, shadow-root construction and styling, and a command
 * editing the field. That is the class of failure this issue was about — the
 * shadow-root styling test in particular exists because constructable
 * stylesheets were a named suspect.
 *
 * **What this does not cover**, and why. Playwright cannot install an extension
 * into Firefox, so the script is injected into the page rather than loaded from
 * a manifest. Manifest registration, match patterns and the real `browser.*`
 * APIs are therefore stubbed or absent here. `pnpm test:firefox:addon` drives the
 * real add-on in a real Firefox and covers exactly that gap.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, firefox, test as base, type Page } from '@playwright/test';

import {
  FILM_URL,
  isMemberReviewPath,
  MEMBER_REVIEW_MODAL_FIXTURE,
  MEMBER_REVIEW_URL,
  pageFor,
  PANELS,
  REVIEW_FIELD,
  REVIEW_MODAL_FIXTURE,
  TOOLBAR,
} from './fixtures';

/**
 * The Firefox build's content script, exactly as shipped. Reading the artifact
 * rather than importing the source is the whole point: a bundler or target
 * setting that breaks on Gecko has to be able to fail this test.
 */
const CONTENT_SCRIPT = readFileSync(
  resolve(process.cwd(), '.output/firefox-mv3/content-scripts/content.js'),
  'utf8',
);

/**
 * A `browser.storage` good enough for the content script: promise-returning,
 * per-area, and it fires `onChanged`. Settings are read once at startup, so a
 * shim that resolved to nothing would still let a broken load path pass.
 */
const STORAGE_SHIM = (): void => {
  const store = new Map<string, unknown>();
  const listeners = new Set<(changes: unknown, area: string) => void>();

  const area = (name: string) => ({
    get: async (key: string) => {
      const value = store.get(`${name}:${key}`);
      return value === undefined ? {} : { [key]: value };
    },
    set: async (items: Record<string, unknown>) => {
      for (const [key, value] of Object.entries(items)) {
        store.set(`${name}:${key}`, value);
        for (const listener of listeners) listener({ [key]: { newValue: value } }, name);
      }
    },
    remove: async (key: string) => void store.delete(`${name}:${key}`),
  });

  (globalThis as unknown as { browser: unknown }).browser = {
    runtime: { id: 'boxd-format@test' },
    storage: {
      sync: area('sync'),
      local: area('local'),
      onChanged: {
        addListener: (l: (changes: unknown, area: string) => void) => void listeners.add(l),
        removeListener: (l: (changes: unknown, area: string) => void) => void listeners.delete(l),
      },
    },
  };
};

const test = base.extend<{ open: (url: string) => Promise<Page> }>({
  // eslint-disable-next-line no-empty-pattern -- Playwright's fixture signature
  open: async ({}, use) => {
    const browser = await firefox.launch();
    const context = await browser.newContext();

    await context.route('https://letterboxd.com/**', async (route) => {
      const url = route.request().url();
      const fixture = isMemberReviewPath(url) ? MEMBER_REVIEW_MODAL_FIXTURE : REVIEW_MODAL_FIXTURE;
      await route.fulfill({
        status: 200,
        contentType: 'text/html; charset=utf-8',
        body: pageFor(fixture, !url.includes('composer=closed')),
      });
    });

    await use(async (url: string) => {
      const page = await context.newPage();
      await page.addInitScript(STORAGE_SHIM);
      await page.goto(url);
      // `document_idle` equivalent: the document is loaded before we inject.
      await page.addScriptTag({ content: CONTENT_SCRIPT });
      return page;
    });

    await context.close();
    await browser.close();
  },
});

test('the toolbar attaches in Gecko', async ({ open }) => {
  const page = await open(FILM_URL);

  await expect(page.locator(TOOLBAR)).toHaveCount(1);
  await expect(page.locator(`${TOOLBAR} [role="toolbar"]`)).toBeVisible();
  await expect(page.locator(PANELS)).toHaveCount(1);
  await expect(page.locator(`${TOOLBAR} button[data-command="bold"]`)).toBeVisible();
});

test('the toolbar attaches on a member review page in Gecko', async ({ open }) => {
  const page = await open(MEMBER_REVIEW_URL);

  await expect(page.locator(TOOLBAR)).toHaveCount(1);
  await expect(page.locator(`${TOOLBAR} [role="toolbar"]`)).toBeVisible();
});

test('nothing is built until the composer is visible', async ({ open }) => {
  const page = await open(`${FILM_URL}?composer=closed`);

  await expect(page.locator(REVIEW_FIELD)).toBeHidden();
  await expect(page.locator(TOOLBAR)).toHaveCount(0);

  await page.evaluate(() => (window as unknown as { __openComposer(): void }).__openComposer());

  await expect(page.locator(TOOLBAR)).toHaveCount(1);
});

/**
 * The suspect that issue #1 named: constructable stylesheets. `adoptedStyleSheets`
 * has been supported since Firefox 101, but the `<style>` fallback beneath it had
 * never run anywhere, so either path failing would have looked the same — an
 * unstyled or invisible toolbar.
 *
 * Asserting a computed value rather than the presence of a stylesheet is
 * deliberate: it passes whichever of the two paths Gecko took, and fails if the
 * styles did not actually reach the button.
 */
test('the shadow root is really styled in Gecko', async ({ open }) => {
  const page = await open(FILM_URL);
  await expect(page.locator(TOOLBAR)).toHaveCount(1);

  const styling = await page.evaluate(() => {
    const host = document.querySelector('boxd-format-toolbar');
    const root = host?.shadowRoot;
    const button = root?.querySelector('button');
    if (root == null || button == null) return null;
    return {
      adopted: root.adoptedStyleSheets.length,
      styleElements: root.querySelectorAll('style').length,
      background: getComputedStyle(button).backgroundColor,
      height: getComputedStyle(button).height,
    };
  });

  expect(styling).not.toBeNull();
  // One of the two paths must have run — but not necessarily a particular one.
  expect((styling?.adopted ?? 0) + (styling?.styleElements ?? 0)).toBeGreaterThan(0);
  // And it must have landed: an unstyled button is transparent and auto-height.
  expect(styling?.background).not.toBe('rgba(0, 0, 0, 0)');
  expect(styling?.height).toBe('28px');
});

test('a command edits the field in Gecko', async ({ open }) => {
  const page = await open(FILM_URL);
  await expect(page.locator(TOOLBAR)).toHaveCount(1);

  await page.locator(REVIEW_FIELD).fill('a masterpiece');
  await page.locator(REVIEW_FIELD).evaluate((el) => {
    const field = el as HTMLTextAreaElement;
    field.setSelectionRange(2, field.value.length);
  });
  await page.locator(`${TOOLBAR} button[data-command="bold"]`).click();

  await expect(page.locator(REVIEW_FIELD)).toHaveValue('a <b>masterpiece</b>');
});
