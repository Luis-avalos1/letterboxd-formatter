import { defineConfig } from 'wxt';

// https://wxt.dev/api/config.html
export default defineConfig({
  srcDir: 'src',
  outDir: '.output',

  manifest: ({ browser }) => ({
    name: 'Boxd Format',
    short_name: 'Boxd Format',
    description:
      'Formatting toolbar, live preview and draft recovery for Letterboxd reviews, lists, comments and bios.',
    homepage_url: 'https://github.com/luisavalos/boxd-format',

    // Deliberately minimal. Anything more invites a store review question we
    // would have no good answer to.
    permissions: ['storage'],
    host_permissions: ['https://*.letterboxd.com/*'],

    // Firefox refuses to install an unsigned add-on without a stable id, and an
    // id cannot be changed later without orphaning the listing. Set it now.
    ...(browser === 'firefox'
      ? {
          browser_specific_settings: {
            gecko: {
              id: 'boxd-format@luisavalos.dev',
              strict_min_version: '128.0',
            },
          },
        }
      : {}),
  }),

  // MV3 everywhere. Firefox has supported MV3 background event pages since 109
  // and we target 128 ESR, so there is no reason to keep an MV2 branch alive.
  manifestVersion: 3,

  vite: () => ({
    build: {
      // The content script is the hot path; keep it readable in stack traces
      // without shipping full sourcemaps to users.
      target: 'chrome111',
    },
  }),
});
