#!/usr/bin/env node
/**
 * Loads the real Firefox build as a real temporary add-on, in the real Firefox
 * on this machine, and checks that a toolbar appears.
 *
 * This exists because of issue #1: the toolbar was reported missing on Firefox,
 * and nothing in CI could confirm or deny it. tests/e2e/gecko.spec.ts covers the
 * content script's behaviour in Gecko, but it injects the script into the page,
 * because Playwright cannot install an extension into Firefox. So the one thing
 * it cannot check is the thing a temporary add-on actually does: get registered
 * from a manifest and injected by the browser. That is what this covers.
 *
 * It is deliberately not part of `pnpm check`, which is meant to run anywhere:
 * this needs a Firefox, and a machine without one is not a broken build. CI runs
 * it as its own step.
 *
 *   pnpm build:firefox && pnpm test:firefox:addon
 *
 * Match patterns cannot carry a port, so the harness serves the fixtures at
 * `http://localhost/*` (any port) rather than at letterboxd.com, and patches the
 * copied manifest accordingly. Everything else — the manifest, the bundle, the
 * add-on install path — is exactly what ships.
 */

import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { globSync } from 'node:fs';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { resolve } from 'node:path';

const ROOT = process.cwd();
const BUILD = resolve(ROOT, '.output/firefox-mv3');
const WEB_EXT = resolve(ROOT, 'node_modules/.bin/web-ext');
const TIMEOUT_MS = 90_000;

const fail = (message) => {
  console.error(`\n✖ ${message}`);
  process.exit(1);
};

/**
 * Any Firefox will do, and CI has no system one.
 *
 * A developer's own Firefox is the most faithful target, so it wins. Playwright
 * downloads a real Firefox build for its own use, and web-ext installs a
 * temporary add-on into it perfectly well, so CI gets this check for the cost of
 * a browser it may already be fetching — no system package, no third-party
 * action, nothing to keep in step with a Firefox release.
 */
function findFirefox() {
  if (process.env.FIREFOX_BINARY !== undefined) return process.env.FIREFOX_BINARY;

  const onPath = spawnSync('which', ['firefox'], { encoding: 'utf8' });
  if (onPath.status === 0) return onPath.stdout.trim();

  const [playwright] = globSync(
    resolve(homedir(), '.cache/ms-playwright/firefox-*/firefox/firefox'),
  ).sort();
  if (playwright !== undefined) return playwright;

  return null;
}

if (!existsSync(BUILD)) fail(`no Firefox build at ${BUILD} — run \`pnpm build:firefox\` first`);
if (!existsSync(WEB_EXT)) fail('web-ext is not installed');

const FIREFOX = findFirefox();
if (FIREFOX === null) {
  fail(
    'no Firefox found. Install one, run `pnpm exec playwright install firefox`,\n' +
      '  or point FIREFOX_BINARY at a binary.',
  );
}

// --- the page under test ----------------------------------------------------

const fixture = readFileSync(
  resolve(ROOT, 'tests/fixtures/letterboxd/member-review-modal.html'),
  'utf8',
);

/**
 * The probe runs in the extension's own content-script sandbox, so it reports
 * what the content script did rather than what the page can see of it.
 */
const PROBE = `
(() => {
  const send = (kind, detail) =>
    fetch(REPORT_URL, { method: 'POST', body: JSON.stringify({ kind, detail }) }).catch(() => {});
  for (const level of ['warn', 'error']) {
    const original = console[level];
    console[level] = (...args) => {
      send('console.' + level, args.map(String).join(' '));
      return original.apply(console, args);
    };
  }
  send('running', location.pathname);
  const settle = () => {
    const bar = document.querySelector('boxd-format-toolbar');
    send('result', {
      toolbars: document.querySelectorAll('boxd-format-toolbar').length,
      panels: document.querySelectorAll('boxd-format-panels').length,
      buttons: bar && bar.shadowRoot ? bar.shadowRoot.querySelectorAll('button').length : 0,
      styled: (() => {
        const button = bar && bar.shadowRoot && bar.shadowRoot.querySelector('button');
        return button ? getComputedStyle(button).height : null;
      })(),
      // Built and positioned is not the same as visible: the toolbar shipped
      // once in exactly that state, hidden by the page's own stylesheet.
      visible: bar ? getComputedStyle(bar).visibility : null,
    });
  };
  if (document.readyState === 'complete') setTimeout(settle, 1500);
  else window.addEventListener('load', () => setTimeout(settle, 1500));
})();
`;

let contentScriptSeen = false;
const reports = [];

const page = (port) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>boxd-format add-on smoke test</title>
<style>
  /* Letterboxd's own anti-flash guard, reproduced because it once hid every
     toolbar we mounted. See tests/e2e/fixtures.ts. */
  *:not(:defined) { visibility: hidden; }

  body { background:#14181c; color:#9ab; font-family:system-ui, sans-serif; margin:0; padding:24px; }
  .modal { display:block !important; opacity:1 !important; }
  textarea { width:100%; min-height:140px; }
  [hidden] { display:none !important; }
</style></head>
<body>${fixture}
<script>
  document.querySelectorAll('[data-js-wizard-step="compose"]').forEach(function (step) {
    step.removeAttribute('hidden');
  });
  // web-ext installs the temporary add-on *after* Firefox has opened the start
  // URL, so the first load has no content script. Reload until the server says
  // the content script has checked in.
  (function poll() {
    fetch('http://localhost:${port}/status')
      .then(function (r) { return r.json(); })
      .then(function (s) { if (!s.ready) setTimeout(function () { location.reload(); }, 1200); })
      .catch(function () { setTimeout(poll, 1200); });
  })();
</script>
</body></html>`;

// --- harness ----------------------------------------------------------------

const workdir = mkdtempSync(resolve(tmpdir(), 'boxd-format-ff-'));
const extensionDir = resolve(workdir, 'extension');
const profileDir = resolve(workdir, 'profile');

let server;
let firefox;

const cleanup = () => {
  try {
    firefox?.kill('SIGKILL');
  } catch {
    /* already gone */
  }
  try {
    server?.close();
  } catch {
    /* already closed */
  }
  try {
    // Firefox may still be flushing its profile cache as we tear down; a
    // leftover temp directory is not worth failing a passing run over.
    rmSync(workdir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  } catch {
    /* the OS will reclaim it */
  }
};
process.on('exit', cleanup);
process.on('SIGINT', () => process.exit(130));

const started = await new Promise((ready) => {
  server = createServer((req, res) => {
    if (req.url.startsWith('/status')) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ready: contentScriptSeen }));
      return;
    }
    if (req.url.startsWith('/report')) {
      let body = '';
      req.on('data', (chunk) => (body += chunk));
      req.on('end', () => {
        try {
          const report = JSON.parse(body);
          reports.push(report);
          if (report.kind === 'running') contentScriptSeen = true;
        } catch {
          /* ignore malformed */
        }
        res.writeHead(204).end();
      });
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(page(server.address().port));
  });
  server.listen(0, '127.0.0.1', () => ready(server.address().port));
});

const port = started;
const reportUrl = `http://localhost:${port}/report`;

// --- the extension, as built, with only the match patterns repointed ---------

cpSync(BUILD, extensionDir, { recursive: true });
const manifest = JSON.parse(readFileSync(resolve(extensionDir, 'manifest.json'), 'utf8'));
manifest.host_permissions = ['http://localhost/*'];
for (const script of manifest.content_scripts) script.matches = ['http://localhost/*'];
manifest.content_scripts.unshift({
  matches: ['http://localhost/*'],
  run_at: 'document_start',
  js: ['smoke-probe.js'],
});
writeFileSync(resolve(extensionDir, 'manifest.json'), JSON.stringify(manifest, null, 2));
writeFileSync(
  resolve(extensionDir, 'smoke-probe.js'),
  `const REPORT_URL = ${JSON.stringify(reportUrl)};\n${PROBE}`,
);

console.log(`→ serving fixtures on http://localhost:${port}/`);
console.log(`→ installing ${extensionDir} as a temporary add-on in ${FIREFOX}`);

firefox = spawn(
  WEB_EXT,
  [
    'run',
    '--source-dir',
    extensionDir,
    '--firefox',
    FIREFOX,
    '--start-url',
    `http://localhost:${port}/`,
    '--no-input',
    '--no-reload',
    '--profile-create-if-missing',
    '--firefox-profile',
    profileDir,
    '--keep-profile-changes',
  ],
  { env: { ...process.env, MOZ_HEADLESS: '1' }, stdio: ['ignore', 'pipe', 'pipe'] },
);

let firefoxOutput = '';
firefox.stdout.on('data', (chunk) => (firefoxOutput += chunk));
firefox.stderr.on('data', (chunk) => (firefoxOutput += chunk));

const result = await new Promise((settle) => {
  const deadline = setTimeout(() => settle(null), TIMEOUT_MS);
  const poll = setInterval(() => {
    const found = reports.find((r) => r.kind === 'result');
    if (found === undefined) return;
    clearInterval(poll);
    clearTimeout(deadline);
    settle(found.detail);
  }, 250);
});

const problems = reports.filter((r) => r.kind.startsWith('console.'));
for (const problem of problems) console.error(`  extension logged: ${problem.detail}`);

if (result === null) {
  console.error(firefoxOutput.split('\n').slice(-15).join('\n'));
  fail(
    contentScriptSeen
      ? 'the content script ran but never reported a result'
      : 'the content script never ran — the add-on did not register or did not match',
  );
}

console.log(`→ ${JSON.stringify(result)}`);

if (result.toolbars !== 1) fail(`expected exactly one toolbar, saw ${result.toolbars}`);
if (result.panels !== 1) fail(`expected exactly one panel host, saw ${result.panels}`);
if (result.buttons < 1) fail('the toolbar mounted but built no buttons');
if (result.styled !== '28px') fail(`the shadow root is unstyled (button height ${result.styled})`);
if (result.visible !== 'visible') fail(`the toolbar mounted but is ${result.visible}`);
if (problems.length > 0) fail('the extension logged a warning or error');

console.log('\n✔ the real add-on attaches a styled toolbar in Firefox');
// Firefox and the server are both still up; `cleanup` runs on exit.
process.exit(0);
