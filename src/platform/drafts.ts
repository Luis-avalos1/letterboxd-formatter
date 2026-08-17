/**
 * Local draft recovery.
 *
 * Letterboxd's review composer is a modal. Click the backdrop, hit Escape, or
 * follow a link by accident and an hour of writing is gone with no confirmation
 * and no recovery. This keeps a local copy so that never costs anything.
 *
 * Deliberate limits:
 *   - `storage.local`, never `sync`. Draft reviews are private writing and have
 *     no business being replicated to a Google or Mozilla account.
 *   - Drafts expire, and the store is capped. An extension that accumulates
 *     everything its user ever typed, forever, is a liability rather than a
 *     feature.
 *   - A draft is only ever *offered*, never silently restored. Overwriting what
 *     someone is looking at is worse than losing what they are not.
 */

const STORAGE_KEY = 'drafts';
const MAX_DRAFTS = 40;
const MIN_LENGTH = 12; // below this there is nothing worth recovering

export interface Draft {
  readonly key: string;
  readonly text: string;
  /** Epoch milliseconds. */
  readonly savedAt: number;
  /** Where it came from, for the restore prompt. */
  readonly label: string;
}

type DraftMap = Record<string, Draft>;

/**
 * Identifies a composer across page loads.
 *
 * Built from the surface plus the page's own identifiers rather than from
 * anything about the DOM, so it survives a Letterboxd redesign — and so two
 * different films never share a draft.
 */
export function draftKey(surfaceId: string, field: HTMLTextAreaElement): string {
  const form = field.closest('form');
  const viewingId =
    form?.querySelector<HTMLInputElement>('input[name="viewingId"]')?.value ?? '';
  const path = location.pathname.replace(/\/+$/, '');
  return [surfaceId, viewingId === '' ? path : `viewing:${viewingId}`].join('|');
}

async function readAll(): Promise<DraftMap> {
  try {
    const bag = await browser.storage.local.get(STORAGE_KEY);
    const value = bag[STORAGE_KEY];
    return value !== null && typeof value === 'object' ? (value as DraftMap) : {};
  } catch {
    return {};
  }
}

async function writeAll(drafts: DraftMap): Promise<void> {
  try {
    await browser.storage.local.set({ [STORAGE_KEY]: drafts });
  } catch {
    // Storage full or unavailable: a lost draft is not worth an exception that
    // would break the toolbar the user is actively typing into.
  }
}

/** Drops expired and surplus drafts, oldest first. */
function prune(drafts: DraftMap, ttlDays: number, now: number): DraftMap {
  const cutoff = now - ttlDays * 24 * 60 * 60 * 1000;
  const live = Object.values(drafts)
    .filter((draft) => draft.savedAt >= cutoff)
    .sort((a, b) => b.savedAt - a.savedAt)
    .slice(0, MAX_DRAFTS);
  return Object.fromEntries(live.map((draft) => [draft.key, draft]));
}

export async function saveDraft(
  key: string,
  text: string,
  label: string,
  ttlDays: number,
): Promise<void> {
  const drafts = await readAll();
  const now = Date.now();

  if (text.trim().length < MIN_LENGTH) {
    delete drafts[key];
  } else {
    drafts[key] = { key, text, savedAt: now, label };
  }

  await writeAll(prune(drafts, ttlDays, now));
}

export async function loadDraft(key: string, ttlDays: number): Promise<Draft | null> {
  const drafts = await readAll();
  const draft = drafts[key];
  if (draft === undefined) return null;
  const cutoff = Date.now() - ttlDays * 24 * 60 * 60 * 1000;
  return draft.savedAt >= cutoff ? draft : null;
}

export async function discardDraft(key: string): Promise<void> {
  const drafts = await readAll();
  if (drafts[key] === undefined) return;
  delete drafts[key];
  await writeAll(drafts);
}

/** "3 minutes ago" — plain words, for the restore prompt. */
export function describeAge(savedAt: number, now = Date.now()): string {
  const seconds = Math.max(0, Math.round((now - savedAt) / 1000));
  if (seconds < 60) return 'moments ago';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? '' : 's'} ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? '' : 's'} ago`;
  const days = Math.round(hours / 24);
  return `${days} day${days === 1 ? '' : 's'} ago`;
}
