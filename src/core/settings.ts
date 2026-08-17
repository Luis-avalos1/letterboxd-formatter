/**
 * Settings schema, defaults, and migration.
 *
 * The merge and migrate functions are pure so they can be tested without a
 * browser; only `loadSettings`/`saveSettings` touch storage.
 *
 * Storage strategy: preferences go in `sync` so they follow the user between
 * machines, with a silent fallback to `local` when sync is unavailable (Firefox
 * without an account, or a user who has disabled it). Losing a preference is
 * annoying; failing to load the toolbar because sync errored would be much worse.
 */

import { COMMAND_IDS, isCommandId, type CommandId } from './commands';

export const SETTINGS_VERSION = 1;

export interface Settings {
  readonly version: number;
  /** Master switch. When false the content script attaches nothing at all. */
  readonly enabled: boolean;
  readonly toolbar: {
    readonly enabled: boolean;
    /** Buttons shown, in order. */
    readonly buttons: readonly CommandId[];
  };
  readonly shortcuts: {
    readonly enabled: boolean;
    /** Command id → binding string, e.g. `Mod+B`. */
    readonly bindings: Readonly<Record<string, string>>;
  };
  /** Which concrete tags to emit. Some people prefer `<strong>` to `<b>`. */
  readonly tagStyle: {
    readonly bold: 'b' | 'strong';
    readonly italic: 'i' | 'em';
  };
  readonly preview: { readonly enabled: boolean };
  readonly lint: { readonly enabled: boolean };
  readonly paste: { readonly convert: boolean };
  readonly drafts: {
    readonly enabled: boolean;
    readonly ttlDays: number;
  };
  readonly counters: { readonly enabled: boolean };
  /** Opt-in: the only feature that makes a network request. */
  readonly filmSearch: { readonly enabled: boolean };
}

export const DEFAULT_SETTINGS: Settings = {
  version: SETTINGS_VERSION,
  enabled: true,
  toolbar: { enabled: true, buttons: ['bold', 'italic', 'link', 'quote'] },
  shortcuts: {
    enabled: true,
    bindings: { bold: 'Mod+B', italic: 'Mod+I', link: 'Mod+K', quote: 'Mod+Shift+.' },
  },
  tagStyle: { bold: 'b', italic: 'i' },
  preview: { enabled: true },
  lint: { enabled: true },
  paste: { convert: true },
  drafts: { enabled: true, ttlDays: 14 },
  counters: { enabled: true },
  filmSearch: { enabled: false },
};

const STORAGE_KEY = 'settings';

/**
 * Merges stored values over the defaults, discarding anything malformed.
 *
 * Stored settings are untrusted input: they may come from a much older version,
 * a hand-edited sync record, or a half-finished write. A bad value must degrade
 * to the default, never throw — a settings parse error that breaks the toolbar
 * would be indistinguishable to the user from the extension being broken.
 */
export function mergeSettings(stored: unknown): Settings {
  if (stored === null || typeof stored !== 'object') return DEFAULT_SETTINGS;
  const raw = stored as Record<string, unknown>;

  return {
    version: SETTINGS_VERSION,
    enabled: bool(raw.enabled, DEFAULT_SETTINGS.enabled),
    toolbar: {
      enabled: bool(sub(raw.toolbar)?.enabled, DEFAULT_SETTINGS.toolbar.enabled),
      buttons: commandList(sub(raw.toolbar)?.buttons, DEFAULT_SETTINGS.toolbar.buttons),
    },
    shortcuts: {
      enabled: bool(sub(raw.shortcuts)?.enabled, DEFAULT_SETTINGS.shortcuts.enabled),
      bindings: bindings(sub(raw.shortcuts)?.bindings),
    },
    tagStyle: {
      bold: oneOf(sub(raw.tagStyle)?.bold, ['b', 'strong'], DEFAULT_SETTINGS.tagStyle.bold),
      italic: oneOf(sub(raw.tagStyle)?.italic, ['i', 'em'], DEFAULT_SETTINGS.tagStyle.italic),
    },
    preview: { enabled: bool(sub(raw.preview)?.enabled, DEFAULT_SETTINGS.preview.enabled) },
    lint: { enabled: bool(sub(raw.lint)?.enabled, DEFAULT_SETTINGS.lint.enabled) },
    paste: { convert: bool(sub(raw.paste)?.convert, DEFAULT_SETTINGS.paste.convert) },
    drafts: {
      enabled: bool(sub(raw.drafts)?.enabled, DEFAULT_SETTINGS.drafts.enabled),
      ttlDays: clampInt(sub(raw.drafts)?.ttlDays, 1, 365, DEFAULT_SETTINGS.drafts.ttlDays),
    },
    counters: { enabled: bool(sub(raw.counters)?.enabled, DEFAULT_SETTINGS.counters.enabled) },
    filmSearch: {
      enabled: bool(sub(raw.filmSearch)?.enabled, DEFAULT_SETTINGS.filmSearch.enabled),
    },
  };
}

function sub(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' ? (value as Record<string, unknown>) : undefined;
}

function bool(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value)
    ? (value as T)
    : fallback;
}

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.round(value)));
}

function commandList(value: unknown, fallback: readonly CommandId[]): readonly CommandId[] {
  if (!Array.isArray(value)) return fallback;
  const seen = new Set<CommandId>();
  for (const entry of value) if (isCommandId(entry)) seen.add(entry);
  return seen.size > 0 ? [...seen] : fallback;
}

function bindings(value: unknown): Readonly<Record<string, string>> {
  const result: Record<string, string> = { ...DEFAULT_SETTINGS.shortcuts.bindings };
  const raw = sub(value);
  if (raw === undefined) return result;
  for (const id of COMMAND_IDS) {
    const binding = raw[id];
    // An empty string is meaningful: it means "this command has no shortcut".
    if (typeof binding === 'string') result[id] = binding;
  }
  return result;
}

// ---------------------------------------------------------------------------
// storage
// ---------------------------------------------------------------------------

type Area = 'sync' | 'local';

async function readFrom(area: Area): Promise<unknown> {
  const bag = await browser.storage[area].get(STORAGE_KEY);
  return bag[STORAGE_KEY];
}

export async function loadSettings(): Promise<Settings> {
  try {
    const synced = await readFrom('sync');
    if (synced !== undefined) return mergeSettings(synced);
  } catch {
    // sync unavailable — fall through to local
  }
  try {
    return mergeSettings(await readFrom('local'));
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export async function saveSettings(settings: Settings): Promise<void> {
  const payload = { [STORAGE_KEY]: settings };
  try {
    await browser.storage.sync.set(payload);
  } catch {
    await browser.storage.local.set(payload);
  }
}

/** Re-reads, re-validates and rewrites settings. Runs once per install/update. */
export async function migrateSettings(): Promise<Settings> {
  const settings = await loadSettings();
  await saveSettings(settings);
  return settings;
}

/**
 * Calls `listener` whenever settings change in any tab, so an open composer
 * picks up a preference change without a reload.
 */
export function onSettingsChanged(listener: (settings: Settings) => void): () => void {
  const handler = (
    changes: Record<string, { newValue?: unknown }>,
    area: string,
  ): void => {
    if (area !== 'sync' && area !== 'local') return;
    const change = changes[STORAGE_KEY];
    if (change === undefined) return;
    listener(mergeSettings(change.newValue));
  };
  browser.storage.onChanged.addListener(handler);
  return () => browser.storage.onChanged.removeListener(handler);
}
