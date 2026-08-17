import { defineConfig, devices } from '@playwright/test';

/**
 * Config for the drift watchdog only. Separate from the main config because
 * these tests hit production Letterboxd rather than a fixture, so they must
 * never run as part of an ordinary `pnpm test:e2e`.
 */
export default defineConfig({
  testDir: 'tests/watch',
  workers: 1,
  // Cloudflare rate-limits; one retry distinguishes a blip from a real change.
  retries: 2,
  timeout: 60_000,
  reporter: [['list'], ['json', { outputFile: 'drift-report.json' }]],
  use: {
    ...devices['Desktop Chrome'],
    channel: 'chromium',
    // Look like a person, because we are checking what a person would see.
    locale: 'en-US',
    timezoneId: 'America/Los_Angeles',
  },
});
