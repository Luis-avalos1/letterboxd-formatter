import { defineConfig } from 'wxt';

// https://wxt.dev/api/config.html
export default defineConfig({
  srcDir: 'src',
  outDir: '.output',
  // Stated explicitly: with a custom `srcDir`, WXT does not infer this, and a
  // silently-uncopied public directory means an extension with no icons.
  publicDir: 'src/public',

  manifest: ({ browser }) => ({
    name: 'Boxd Format',
    short_name: 'Boxd Format',
    description:
      'Formatting toolbar, live preview and draft recovery for Letterboxd reviews, lists, comments and bios.',
    homepage_url: 'https://github.com/Luis-avalos1/letterboxd-formatter',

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
              id: 'boxd-format@luis-avalos1.github.io',
              // 140 rather than the older 128 ESR: AMO requires
              // `data_collection_permissions` on new extensions, and that key
              // only exists from Firefox 140. 140 is itself an ESR, so this
              // costs no currently-supported release.
              strict_min_version: '140.0',
              // AMO requires every new extension to declare what it collects.
              // `none` is the literal truth here: no analytics, no telemetry, no
              // network requests at all in the default configuration.
              data_collection_permissions: { required: ['none'] },
            },
            // Android got `data_collection_permissions` two releases later than
            // desktop, so the two minimums differ.
            gecko_android: { strict_min_version: '142.0' },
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
