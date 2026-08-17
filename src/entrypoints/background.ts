import { migrateSettings } from '../core/settings';

/**
 * The background script does almost nothing on purpose.
 *
 * Every feature lives in the content script, where the user actually is. The
 * only job here is migrating stored settings when the extension updates, which
 * has to happen somewhere that runs exactly once per update rather than once per
 * page load.
 */
export default defineBackground(() => {
  browser.runtime.onInstalled.addListener(async (details) => {
    if (details.reason !== 'install' && details.reason !== 'update') return;
    try {
      await migrateSettings();
    } catch (error) {
      console.error('[boxd-format] settings migration failed', error);
    }
  });
});
