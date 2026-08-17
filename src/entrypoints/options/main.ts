/**
 * Settings and diagnostics.
 *
 * The diagnostics section is not decoration. When Letterboxd changes its markup
 * — which is the failure mode that killed the previous generation of these
 * extensions — a user's first symptom is "the toolbar is gone", and they have no
 * way to tell us anything useful. This page turns that into a one-click report
 * containing exactly which selectors stopped resolving.
 */

import { COMMANDS, type CommandId } from '../../core/commands';
import {
  DEFAULT_SETTINGS,
  loadSettings,
  saveSettings,
  type Settings,
} from '../../core/settings';
import { formatBinding, isMacPlatform } from '../../core/shortcuts';
import { SURFACES } from '../../surfaces/registry';

const REPO = 'https://github.com/luisavalos/boxd-format';
const isMac = isMacPlatform();

let settings: Settings = DEFAULT_SETTINGS;

interface FeatureToggle {
  readonly key: string;
  readonly label: string;
  readonly description: string;
  readonly get: (s: Settings) => boolean;
  readonly set: (s: Settings, value: boolean) => Settings;
}

const FEATURES: readonly FeatureToggle[] = [
  {
    key: 'enabled',
    label: 'Enable Boxd Format',
    description: 'Turn everything off without uninstalling.',
    get: (s) => s.enabled,
    set: (s, v) => ({ ...s, enabled: v }),
  },
  {
    key: 'toolbar',
    label: 'Formatting toolbar',
    description: 'Bold, italic, link and quote buttons above each composer.',
    get: (s) => s.toolbar.enabled,
    set: (s, v) => ({ ...s, toolbar: { ...s.toolbar, enabled: v } }),
  },
  {
    key: 'shortcuts',
    label: 'Keyboard shortcuts',
    description: 'Apply formatting without leaving the keyboard.',
    get: (s) => s.shortcuts.enabled,
    set: (s, v) => ({ ...s, shortcuts: { ...s.shortcuts, enabled: v } }),
  },
  {
    key: 'preview',
    label: 'Live preview',
    description: 'See exactly what Letterboxd will publish before you post.',
    get: (s) => s.preview.enabled,
    set: (s, v) => ({ ...s, preview: { enabled: v } }),
  },
  {
    key: 'lint',
    label: 'Formatting warnings',
    description: 'Flag markup Letterboxd will silently strip, and offer to fix it.',
    get: (s) => s.lint.enabled,
    set: (s, v) => ({ ...s, lint: { enabled: v } }),
  },
  {
    key: 'paste',
    label: 'Convert pasted text',
    description: 'Turn Markdown and rich text pasted from other apps into Letterboxd markup.',
    get: (s) => s.paste.convert,
    set: (s, v) => ({ ...s, paste: { convert: v } }),
  },
  {
    key: 'drafts',
    label: 'Draft recovery',
    description: 'Keep a local copy of what you were writing, in case the modal closes on you.',
    get: (s) => s.drafts.enabled,
    set: (s, v) => ({ ...s, drafts: { ...s.drafts, enabled: v } }),
  },
  {
    key: 'counters',
    label: 'Word count',
    description: 'Show how long the review is as published.',
    get: (s) => s.counters.enabled,
    set: (s, v) => ({ ...s, counters: { enabled: v } }),
  },
  {
    key: 'filmSearch',
    label: 'Film search when linking',
    description:
      'Search Letterboxd for a film and insert a link to it. This is the only feature that makes a network request, and it goes to letterboxd.com using your existing session.',
    get: (s) => s.filmSearch.enabled,
    set: (s, v) => ({ ...s, filmSearch: { enabled: v } }),
  },
];

async function commit(next: Settings): Promise<void> {
  settings = next;
  await saveSettings(next);
}

function toast(message: string): void {
  const el = byId<HTMLDivElement>('toast');
  el.textContent = message;
  el.hidden = false;
  window.setTimeout(() => {
    el.hidden = true;
  }, 2200);
}

function byId<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (el === null) throw new Error(`missing #${id}`);
  return el as T;
}

// ---------------------------------------------------------------------------
// features
// ---------------------------------------------------------------------------

function renderFeatures(): void {
  const list = byId<HTMLUListElement>('feature-list');
  list.replaceChildren();

  for (const feature of FEATURES) {
    const row = document.createElement('li');
    const id = `feature-${feature.key}`;

    const label = document.createElement('label');
    label.htmlFor = id;
    label.textContent = feature.label;
    const desc = document.createElement('span');
    desc.className = 'desc';
    desc.textContent = feature.description;
    label.append(desc);

    const input = document.createElement('input');
    input.type = 'checkbox';
    input.id = id;
    input.checked = feature.get(settings);
    input.addEventListener('change', async () => {
      await commit(feature.set(settings, input.checked));
    });

    row.append(label, input);
    list.append(row);
  }
}

// ---------------------------------------------------------------------------
// markup style
// ---------------------------------------------------------------------------

function renderTagStyle(): void {
  const bold = byId<HTMLSelectElement>('tag-bold');
  const italic = byId<HTMLSelectElement>('tag-italic');
  bold.value = settings.tagStyle.bold;
  italic.value = settings.tagStyle.italic;

  bold.addEventListener('change', async () => {
    const value = bold.value === 'strong' ? 'strong' : 'b';
    await commit({ ...settings, tagStyle: { ...settings.tagStyle, bold: value } });
  });
  italic.addEventListener('change', async () => {
    const value = italic.value === 'em' ? 'em' : 'i';
    await commit({ ...settings, tagStyle: { ...settings.tagStyle, italic: value } });
  });
}

// ---------------------------------------------------------------------------
// shortcuts
// ---------------------------------------------------------------------------

function renderShortcuts(): void {
  const list = byId<HTMLUListElement>('shortcut-list');
  list.replaceChildren();

  for (const command of COMMANDS) {
    const row = document.createElement('li');

    const label = document.createElement('label');
    label.textContent = command.label;

    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'shortcut';
    button.textContent = display(command.id);
    label.htmlFor = `shortcut-${command.id}`;
    button.id = `shortcut-${command.id}`;

    button.addEventListener('click', () => startRecording(button, command.id));

    row.append(label, button);
    list.append(row);
  }
}

function display(id: CommandId): string {
  const binding = settings.shortcuts.bindings[id] ?? '';
  return binding === '' ? 'None' : formatBinding(binding, isMac);
}

/**
 * Captures the next chord the user presses.
 *
 * Escape cancels, Backspace clears. A bare modifier is ignored so that holding
 * Ctrl on the way to Ctrl+B does not register as the binding.
 */
function startRecording(button: HTMLButtonElement, id: CommandId): void {
  button.dataset.recording = 'true';
  button.textContent = 'Press keys…';

  const finish = (): void => {
    delete button.dataset.recording;
    button.textContent = display(id);
    window.removeEventListener('keydown', onKey, true);
    button.removeEventListener('blur', finish);
  };

  const onKey = async (event: KeyboardEvent): Promise<void> => {
    event.preventDefault();
    event.stopPropagation();

    if (event.key === 'Escape') {
      finish();
      return;
    }
    if (event.key === 'Backspace' || event.key === 'Delete') {
      await setBinding(id, '');
      finish();
      return;
    }
    if (['Control', 'Meta', 'Alt', 'Shift'].includes(event.key)) return;

    const parts: string[] = [];
    if (isMac ? event.metaKey : event.ctrlKey) parts.push('Mod');
    if (isMac && event.ctrlKey) parts.push('Ctrl');
    if (event.altKey) parts.push('Alt');
    if (event.shiftKey) parts.push('Shift');
    parts.push(event.key.length === 1 ? event.key.toUpperCase() : event.key);

    await setBinding(id, parts.join('+'));
    finish();
  };

  window.addEventListener('keydown', onKey, true);
  button.addEventListener('blur', finish);
}

async function setBinding(id: CommandId, binding: string): Promise<void> {
  await commit({
    ...settings,
    shortcuts: {
      ...settings.shortcuts,
      bindings: { ...settings.shortcuts.bindings, [id]: binding },
    },
  });
}

// ---------------------------------------------------------------------------
// diagnostics
// ---------------------------------------------------------------------------

function renderDiagnostics(): void {
  const container = byId<HTMLDivElement>('diagnostics');
  container.replaceChildren();

  for (const surface of SURFACES) {
    const row = document.createElement('div');
    row.className = 'row';

    const name = document.createElement('span');
    name.className = 'name';
    name.textContent = surface.label;

    const selector = document.createElement('span');
    selector.className = 'selector';
    selector.textContent = surface.match[0] ?? '';

    const badge = document.createElement('span');
    badge.className = `badge ${surface.verified ? 'verified' : 'unverified'}`;
    badge.textContent = surface.verified ? 'verified' : 'unconfirmed';
    if (surface.note !== undefined) badge.title = surface.note;

    row.append(name, selector, badge);
    container.append(row);
  }
}

/** Opens a pre-filled issue so a bug report arrives with the facts already in it. */
function reportBrokenSurface(): void {
  const manifest = browser.runtime.getManifest();
  const body = [
    '### What stopped working',
    '',
    '<!-- Which Letterboxd page, and what you expected to see -->',
    '',
    '### Environment',
    '',
    `- Boxd Format: ${manifest.version}`,
    `- Browser: ${navigator.userAgent}`,
    '',
    '### Surfaces this build knows about',
    '',
    ...SURFACES.map(
      (s) => `- \`${s.id}\` — ${s.verified ? 'verified' : 'unconfirmed'} — \`${s.match[0]}\``,
    ),
    '',
  ].join('\n');

  const url = new URL(`${REPO}/issues/new`);
  url.searchParams.set('title', 'Broken on Letterboxd: ');
  url.searchParams.set('labels', 'breakage');
  url.searchParams.set('body', body);
  window.open(url.toString(), '_blank', 'noopener');
}

async function exportSettings(): Promise<void> {
  await navigator.clipboard.writeText(JSON.stringify(settings, null, 2));
  toast('Settings copied to the clipboard');
}

// ---------------------------------------------------------------------------

async function init(): Promise<void> {
  settings = await loadSettings();

  renderFeatures();
  renderTagStyle();
  renderShortcuts();
  renderDiagnostics();

  byId<HTMLButtonElement>('report').addEventListener('click', reportBrokenSurface);
  byId<HTMLButtonElement>('export').addEventListener('click', () => void exportSettings());
  byId<HTMLButtonElement>('reset').addEventListener('click', async () => {
    await commit(DEFAULT_SETTINGS);
    renderFeatures();
    renderTagStyle();
    renderShortcuts();
    toast('Settings reset');
  });

  const manifest = browser.runtime.getManifest();
  byId<HTMLParagraphElement>('version').textContent = `Version ${manifest.version} · MIT licensed`;
}

void init();
