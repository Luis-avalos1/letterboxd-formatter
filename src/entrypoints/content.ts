import { loadSettings, onSettingsChanged } from '../core/settings';
import { startAttachEngine } from '../surfaces/attach';

/**
 * The one content script.
 *
 * Runs on every letterboxd.com page, but does almost nothing until a composer
 * becomes visible — see `surfaces/attach.ts` for why that distinction matters.
 */
export default defineContentScript({
  matches: ['https://*.letterboxd.com/*'],
  runAt: 'document_idle',
  // The isolated world is the default and is left implicit: naming it emits a
  // `world` key that older Gecko builds reject outright. No page-world
  // injection, no remote code, nothing that would give a store reviewer pause.

  async main() {
    const settings = await loadSettings();
    const engine = startAttachEngine(settings);

    const unsubscribe = onSettingsChanged((next) => engine.update(next));

    // Extension reloads during development, and disable/uninstall in production,
    // both invalidate the context; tear down rather than leaking observers into
    // a page that outlives us.
    window.addEventListener(
      'pagehide',
      () => {
        unsubscribe();
        engine.stop();
      },
      { once: true },
    );
  },
});
