/**
 * Enforces the content-script size budget.
 *
 * The content script runs on every letterboxd.com page view, so its size is a
 * cost every user pays whether or not they ever write a review. A budget that
 * only exists in a README is a budget that quietly triples over a year; this
 * makes exceeding it a build failure that has to be argued for.
 *
 * Deliberately hand-rolled rather than pulling in size-limit: it is fifteen
 * lines of gzip, and a build tool that itself needs maintaining is at odds with
 * the point of this project.
 */

import { gzipSync } from 'node:zlib';
import { readFileSync, statSync } from 'node:fs';

const BUDGETS = [
  { path: '.output/chrome-mv3/content-scripts/content.js', gzip: 20 * 1024 },
  { path: '.output/firefox-mv3/content-scripts/content.js', gzip: 20 * 1024 },
];

const kb = (bytes) => `${(bytes / 1024).toFixed(1)} kB`;

let failed = false;

for (const budget of BUDGETS) {
  let raw;
  try {
    statSync(budget.path);
    raw = readFileSync(budget.path);
  } catch {
    console.error(`✖ ${budget.path} is missing — run a build first`);
    failed = true;
    continue;
  }

  const gzipped = gzipSync(raw, { level: 9 }).length;
  const pct = Math.round((gzipped / budget.gzip) * 100);
  const line = `${budget.path}: ${kb(gzipped)} gzipped of ${kb(budget.gzip)} (${pct}%)`;

  if (gzipped > budget.gzip) {
    console.error(`✖ over budget — ${line}`);
    failed = true;
  } else {
    console.log(`✔ ${line}`);
  }
}

process.exit(failed ? 1 : 0);
