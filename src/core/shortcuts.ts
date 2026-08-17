/**
 * Keyboard shortcut parsing and matching. Pure, so the fiddly parts are testable.
 *
 * Bindings are written as `Mod+Shift+B`, where `Mod` is Cmd on macOS and Ctrl
 * everywhere else — the same convention CodeMirror and ProseMirror use. Storing
 * `Mod` rather than a resolved modifier means a synced preference behaves
 * correctly on a Mac and a PC without translation.
 */

export interface ShortcutChord {
  readonly mod: boolean;
  readonly ctrl: boolean;
  readonly alt: boolean;
  readonly shift: boolean;
  /** Uppercased for letters, verbatim otherwise. */
  readonly key: string;
}

export function isMacPlatform(nav: { platform?: string; userAgent?: string } = navigator): boolean {
  const source = `${nav.platform ?? ''} ${nav.userAgent ?? ''}`;
  return /mac|iphone|ipad|ipod/i.test(source);
}

export function parseBinding(binding: string): ShortcutChord | null {
  const parts = binding
    .split('+')
    .map((part) => part.trim())
    .filter((part) => part !== '');
  if (parts.length === 0) return null;

  const key = parts[parts.length - 1] as string;
  const modifiers = parts.slice(0, -1).map((part) => part.toLowerCase());

  // A binding that is nothing but modifiers can never fire.
  if (['mod', 'ctrl', 'control', 'alt', 'option', 'shift', 'cmd', 'meta'].includes(key.toLowerCase())) {
    return null;
  }

  return {
    mod: modifiers.includes('mod'),
    ctrl: modifiers.includes('ctrl') || modifiers.includes('control'),
    alt: modifiers.includes('alt') || modifiers.includes('option'),
    shift: modifiers.includes('shift'),
    key: normalizeKey(key),
  };
}

function normalizeKey(key: string): string {
  return key.length === 1 ? key.toUpperCase() : key;
}

export interface KeyboardEventLike {
  readonly key: string;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly altKey: boolean;
  readonly shiftKey: boolean;
}

export function matchesBinding(
  event: KeyboardEventLike,
  binding: string,
  isMac: boolean,
): boolean {
  const chord = parseBinding(binding);
  if (chord === null) return false;

  const primary = isMac ? event.metaKey : event.ctrlKey;
  // On macOS Ctrl is a separate modifier from Cmd; elsewhere `Mod` *is* Ctrl, so
  // requiring Ctrl to be off would make every Mod binding unmatchable.
  const secondary = isMac ? event.ctrlKey : false;

  if (chord.mod !== primary) return false;
  if (chord.ctrl !== secondary) return false;
  if (chord.alt !== event.altKey) return false;
  if (chord.shift !== event.shiftKey) return false;

  return normalizeKey(event.key) === chord.key;
}

/** Human-readable form for tooltips: `⌘B` on macOS, `Ctrl+B` elsewhere. */
export function formatBinding(binding: string, isMac: boolean): string {
  const chord = parseBinding(binding);
  if (chord === null) return '';

  const parts: string[] = [];
  if (isMac) {
    if (chord.ctrl) parts.push('⌃');
    if (chord.alt) parts.push('⌥');
    if (chord.shift) parts.push('⇧');
    if (chord.mod) parts.push('⌘');
    return parts.join('') + displayKey(chord.key);
  }

  if (chord.mod || chord.ctrl) parts.push('Ctrl');
  if (chord.alt) parts.push('Alt');
  if (chord.shift) parts.push('Shift');
  parts.push(displayKey(chord.key));
  return parts.join('+');
}

function displayKey(key: string): string {
  const named: Record<string, string> = { '.': '.', ',': ',', ' ': 'Space' };
  return named[key] ?? key;
}

/**
 * The `aria-keyshortcuts` form, which has its own grammar: space-separated
 * modifier names, `Meta` and `Control` spelled out.
 *
 * This attribute goes on the textarea itself rather than on the toolbar, which
 * is deliberate — it is the element assistive technology is focused on when the
 * shortcuts are live, and unlike an `aria-controls` IDREF it works across the
 * shadow-root boundary the toolbar lives behind.
 */
export function toAriaKeyshortcuts(binding: string, isMac: boolean): string {
  const chord = parseBinding(binding);
  if (chord === null) return '';
  const parts: string[] = [];
  if (chord.mod) parts.push(isMac ? 'Meta' : 'Control');
  if (chord.ctrl) parts.push('Control');
  if (chord.alt) parts.push('Alt');
  if (chord.shift) parts.push('Shift');
  parts.push(chord.key);
  return parts.join('+');
}
