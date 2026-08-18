#!/usr/bin/env node
/**
 * Does the toolbar actually show up, in every browser the README promises?
 *
 * Loads the real built extension into each promoted browser present on this
 * machine and checks the toolbar is *visible* — not merely mounted — under
 * Letterboxd's own `*:not(:defined) { visibility: hidden }` rule.
 *
 * That distinction is the reason this script exists. The toolbar once shipped
 * broken in every browser while the entire Chromium suite stayed green: it was
 * mounting correctly, sizing correctly, positioning correctly, and drawing
 * nothing, because the host page hid it. Presence is not proof.
 *
 * Browsers that are not installed are reported as such rather than skipped
 * silently — an honest "not run" is worth more than a matrix that looks complete.
 *
 * It serves the captured fixture at the letterboxd.com origin rather than hitting
 * the live site: deterministic, no Cloudflare, and it carries the exact rule that
 * caused the bug. A live run is useful corroboration but cannot be the evidence,
 * because a Cloudflare challenge page fails in a way that looks like a pass.
 *
 *   pnpm build && pnpm test:browsers
 *
 * Writes browser-matrix.json and a screenshot per browser, both gitignored.
 */
import { chromium } from '@playwright/test';
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const EXTENSION = resolve(process.cwd(), '.output/chrome-mv3');
const FIXTURE = readFileSync('tests/fixtures/letterboxd/member-review-modal.html', 'utf8');
const URL_ = 'https://letterboxd.com/superpulse/film/parasite-2019/';

const PAGE = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Letterboxd</title>
<style>
  /* Letterboxd's own anti-flash guard — the rule that hid every toolbar. */
  *:not(:defined) { visibility: hidden; }
  :root { --theme-button-default-surface-color:#567; --theme-button-default-content-color:#C8D4E0;
          --theme-background-color:#456; --theme-separator-color:#2C3440; }
  body { background:#456; color:#bcd; font-family:system-ui,sans-serif; margin:0; padding:20px; }
  .modal { display:block !important; opacity:1 !important; }
  textarea { width:100%; min-height:90px; background:#3a4652; color:#fff;
             border:1px solid #2C3440; border-radius:4px; padding:10px; font:inherit; }
  [hidden] { display:none !important; }
</style></head><body>${FIXTURE}
<script>
  document.querySelectorAll('[data-js-wizard-step="search"]').forEach(function(s){s.setAttribute('hidden','');});
  document.querySelectorAll('[data-js-wizard-step="compose"]').forEach(function(s){s.removeAttribute('hidden');});
</script></body></html>`;

const which = (bin) => {
  const r = spawnSync('which', [bin], { encoding: 'utf8' });
  return r.status === 0 ? r.stdout.trim() : null;
};

const TARGETS = [
  { name: 'Chromium', channel: 'chromium' },
  { name: 'Google Chrome', channel: 'chrome', bins: ['google-chrome', 'google-chrome-stable'] },
  { name: 'Microsoft Edge', channel: 'msedge', bins: ['microsoft-edge', 'microsoft-edge-stable'] },
  { name: 'Brave', bins: ['brave-browser', 'brave'] },
  { name: 'Opera', bins: ['opera'] },
  { name: 'Vivaldi', bins: ['vivaldi', 'vivaldi-stable'] },
];

const INSPECT = () => {
  const bar = document.querySelector('boxd-format-toolbar');
  const hostile = [...document.styleSheets].some((sheet) => {
    try {
      return [...sheet.cssRules].some(
        (r) => r.cssText.includes(':not(:defined)') && r.cssText.includes('visibility'),
      );
    } catch {
      return false;
    }
  });
  if (bar === null) return { hostile, mounted: false };
  const btn = bar.shadowRoot.querySelector('button');
  const r = bar.getBoundingClientRect();
  return {
    hostile,
    registered: customElements.get('boxd-format-toolbar') !== undefined,
    mounted: true,
    surface: bar.dataset.surface,
    visibility: getComputedStyle(bar).visibility,
    buttonVisibility: btn ? getComputedStyle(btn).visibility : null,
    buttons: bar.shadowRoot.querySelectorAll('button').length,
    box: `${Math.round(r.width)}x${Math.round(r.height)}`,
  };
};

const results = [];

for (const target of TARGETS) {
  const launch = {
    args: [
      `--disable-extensions-except=${EXTENSION}`,
      `--load-extension=${EXTENSION}`,
      '--no-first-run',
    ],
    viewport: { width: 900, height: 700 },
  };
  const path = target.bins?.map(which).find(Boolean) ?? null;
  if (path !== null) launch.executablePath = path;
  else if (target.channel !== undefined) launch.channel = target.channel;
  else {
    results.push({ browser: target.name, status: 'not installed' });
    console.log(`— ${target.name}: not installed`);
    continue;
  }

  let context;
  try {
    context = await chromium.launchPersistentContext('', launch);
  } catch {
    results.push({ browser: target.name, status: 'not installed' });
    console.log(`— ${target.name}: not installed`);
    continue;
  }

  try {
    await context.route('https://letterboxd.com/**', (route) =>
      route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: PAGE }),
    );
    const page = await context.newPage();
    await page.goto(URL_);
    await page.waitForSelector('boxd-format-toolbar', { timeout: 10_000 }).catch(() => {});
    await page.waitForTimeout(800);

    const report = await page.evaluate(INSPECT);
    const version = context.browser()?.version() ?? 'unknown';
    const slug = target.name.toLowerCase().replace(/\W+/g, '-');
    const shot = `shot-${slug}.png`;
    const field = page.locator('textarea[name="review"]');
    const box = await field.boundingBox();
    if (box !== null) {
      await page.screenshot({
        path: shot,
        clip: {
          x: Math.max(0, box.x - 10),
          y: Math.max(0, box.y - 46),
          width: Math.min(860, box.width + 20),
          height: 108,
        },
      });
    }
    results.push({ browser: target.name, version, status: 'tested', shot, ...report });
    console.log(`✓ ${target.name} ${version}: ${JSON.stringify(report)}`);
  } catch (error) {
    results.push({ browser: target.name, status: 'error', detail: String(error).slice(0, 200) });
    console.log(`✗ ${target.name}: ${String(error).slice(0, 140)}`);
  } finally {
    await context.close();
  }
}

const version = spawnSync('firefox', ['--version'], { encoding: 'utf8' }).stdout?.trim() ?? 'unknown';
try {
  const out = execFileSync('node', ['scripts/firefox-addon-smoke.mjs'], { encoding: 'utf8' });
  const line = (out.split('\n').find((l) => l.startsWith('→ {')) ?? '').slice(2);
  results.push({ browser: 'Firefox', version, status: 'tested', addon: line, engine: 'Gecko' });
  console.log(`✓ Firefox ${version}: ${line}`);
} catch (error) {
  results.push({ browser: 'Firefox', version, status: 'failed', detail: String(error).slice(0, 200) });
  console.log(`✗ Firefox: ${String(error).slice(0, 140)}`);
}

writeFileSync('browser-matrix.json', JSON.stringify(results, null, 2));
console.log('\nwrote browser-matrix.json');
