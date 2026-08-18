import { loadSettings, onSettingsChanged } from '../core/settings';
import { startAttachEngine } from '../surfaces/attach';

/**
 * The one content script.
 *
 * Runs on every letterboxd.com page, but does almost nothing until a composer is
 * actually rendered — see `surfaces/attach.ts` for why that distinction matters.
 */
export default defineContentScript({
  matches: ['https://*.letterboxd.com/*'],
  runAt: 'document_idle',
  // The isolated world is the default and is left implicit: naming it emits a
  // `world` key that older Gecko builds reject outright. No page-world
  // injection, no remote code, nothing that would give a store reviewer pause.

  async main(ctx) {
    const settings = await loadSettings();
    // Reading storage is async, and the extension can be disabled or reloaded
    // while we wait. Starting observers on a dead context leaks them.
    if (ctx.isInvalid) return;

    const engine = startAttachEngine(settings);
    const unsubscribe = onSettingsChanged((next) => engine.update(next));

    // Tear down when the *extension context* dies — a dev reload, a disable, an
    // uninstall — which is the thing that can outlive us.
    //
    // This used to hang off `pagehide`, which was wrong in a way that produced
    // exactly the "toolbar just isn't there" report this fixes. `pagehide` is a
    // navigation event, not a teardown signal: it also fires when Firefox puts a
    // page into the back/forward cache. Going back to a Letterboxd page you had
    // navigated away from restores that same document *without* re-running
    // content scripts — so the engine had already stopped itself, permanently,
    // and no amount of opening the composer would bring the toolbar back. No
    // error, no log, nothing to see. Only a reload fixed it.
    ctx.onInvalidated(() => {
      unsubscribe();
      engine.stop();
    });
  },
});
