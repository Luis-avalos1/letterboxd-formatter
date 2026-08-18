/**
 * The toolbar, preview, linter and counters attached to a single composer.
 *
 * One instance owns one `<textarea>`. Everything it creates lives inside a
 * shadow root so Letterboxd's stylesheet cannot reach it and ours cannot reach
 * the page.
 */

import { COMMANDS, type CommandId, type CommandSpec } from '../core/commands';
import { lint, worstSeverity, type LintFinding } from '../core/markup/lint';
import { renderPreview, textContent, type PreviewNode } from '../core/markup/render';
import {
  activeFamilies,
  insertLink,
  toggleInline,
  toggleQuote,
  type TransformResult,
} from '../core/markup/transform';
import { formatBinding, isMacPlatform, matchesBinding, toAriaKeyshortcuts } from '../core/shortcuts';
import type { Settings } from '../core/settings';
import { describeAge, discardDraft, draftKey, loadDraft, saveDraft } from '../platform/drafts';
import { convertPaste } from '../platform/paste';
import { applyTransform, readState } from '../platform/textarea';
import type { ResolvedSurface } from '../surfaces/registry';
import { toolbarAnchor } from '../surfaces/registry';
import { createIcon, type IconName } from './icons';
import { adoptStyles } from './styles';

/** Recomputing lint and the preview on every keystroke is wasted work. */
const IDLE_MS = 120;

/** Drafts are saved less often than the UI refreshes; storage writes are not free. */
const DRAFT_SAVE_MS = 1500;

const BAR_TAG = 'boxd-format-toolbar';
const PANEL_TAG = 'boxd-format-panels';

export interface ComposerOptions {
  readonly field: HTMLTextAreaElement;
  readonly surface: ResolvedSurface;
  readonly settings: Settings;
}

export class Composer {
  private readonly field: HTMLTextAreaElement;
  private readonly surface: ResolvedSurface;
  private settings: Settings;
  private readonly isMac = isMacPlatform();

  /**
   * Two hosts, above and below the field.
   *
   * The toolbar belongs above the composer, but the preview and lint panels
   * belong below it — mounting everything in one host above the field means
   * opening the preview shoves the textarea down the page while you are typing
   * in it. Two shadow roots is a small price for not moving the thing the user
   * is looking at.
   */
  private readonly barHost: HTMLElement;
  private readonly root: ShadowRoot;
  private readonly panelHost: HTMLElement;
  private readonly panelRoot: ShadowRoot;
  private readonly bar: HTMLDivElement;
  private readonly buttons = new Map<CommandId, HTMLButtonElement>();
  private readonly announcer: HTMLElement;

  private previewButton: HTMLButtonElement | null = null;
  private previewPanel: HTMLElement | null = null;
  private issuesButton: HTMLButtonElement | null = null;
  private lintPanel: HTMLElement | null = null;
  private linkPanel: HTMLElement | null = null;
  private linkInput: HTMLInputElement | null = null;
  private counter: HTMLElement | null = null;

  private findings: readonly LintFinding[] = [];
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private draftTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly draftKey: string;
  private restoreBar: HTMLElement | null = null;
  private disposed = false;
  private readonly cleanups: Array<() => void> = [];

  constructor(options: ComposerOptions) {
    this.field = options.field;
    this.surface = options.surface;
    this.settings = options.settings;

    this.barHost = hostElement(BAR_TAG);
    this.barHost.dataset.surface = this.surface.descriptor.id;
    this.root = this.barHost.attachShadow({ mode: 'open' });
    adoptStyles(this.root);

    this.panelHost = hostElement(PANEL_TAG);
    this.panelRoot = this.panelHost.attachShadow({ mode: 'open' });
    adoptStyles(this.panelRoot);

    this.bar = document.createElement('div');
    this.bar.className = 'bar';
    this.bar.setAttribute('role', 'toolbar');
    this.bar.setAttribute('aria-label', 'Text formatting');
    this.bar.setAttribute('aria-orientation', 'horizontal');

    this.announcer = document.createElement('div');
    this.announcer.className = 'sr-only';
    this.announcer.setAttribute('role', 'status');
    this.announcer.setAttribute('aria-live', 'polite');

    this.draftKey = draftKey(this.surface.descriptor.id, this.field);

    this.build();
    this.mount();
    this.wireField();
    this.refresh();
    void this.offerDraft();
  }

  // -------------------------------------------------------------------------
  // construction
  // -------------------------------------------------------------------------

  private build(): void {
    const wanted = new Set(this.settings.toolbar.buttons);
    for (const spec of COMMANDS) {
      if (!wanted.has(spec.id)) continue;
      const button = this.createCommandButton(spec);
      this.buttons.set(spec.id, button);
      this.bar.append(button);
    }

    if (this.has('preview') && this.settings.preview.enabled) {
      this.bar.append(separator());
      this.previewButton = this.createToggleButton('preview', 'Preview', 'Show a preview');
      this.previewButton.addEventListener('click', () => this.togglePreview());
      this.bar.append(this.previewButton);
    }

    const spacer = document.createElement('span');
    spacer.className = 'spacer';
    this.bar.append(spacer);

    const meta = document.createElement('span');
    meta.className = 'meta';

    if (this.has('lint') && this.settings.lint.enabled) {
      this.issuesButton = document.createElement('button');
      this.issuesButton.type = 'button';
      this.issuesButton.className = 'issues';
      this.issuesButton.hidden = true;
      this.issuesButton.setAttribute('aria-expanded', 'false');
      // Named up front, not only once findings exist: a control that is briefly
      // in the accessibility tree without a name is a control screen readers
      // announce as "button".
      this.issuesButton.setAttribute('aria-label', 'Formatting issues');
      this.issuesButton.append(createIcon('warning'));
      const label = document.createElement('span');
      label.className = 'issues-label';
      this.issuesButton.append(label);
      this.issuesButton.addEventListener('click', () => this.toggleLint());
      meta.append(this.issuesButton);
    }

    if (this.has('counter') && this.settings.counters.enabled) {
      this.counter = document.createElement('span');
      this.counter.className = 'count';
      meta.append(this.counter);
    }

    if (meta.childElementCount > 0) this.bar.append(meta);

    this.root.append(this.bar);

    // The link editor stays with the toolbar — it is a control, and it is what
    // the Link button just opened. The read-only panels go below the field.
    if (this.buttons.has('link')) {
      this.linkPanel = this.buildLinkPanel();
      this.root.append(this.linkPanel);
    }
    if (this.previewButton !== null) {
      this.previewPanel = panel('preview');
      this.panelRoot.append(this.previewPanel);
    }
    if (this.issuesButton !== null) {
      this.lintPanel = panel('lint');
      this.panelRoot.append(this.lintPanel);
    }
    this.root.append(this.announcer);

    this.setupRovingFocus();
  }

  private createCommandButton(spec: CommandSpec): HTMLButtonElement {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.command = spec.id;
    button.setAttribute('aria-pressed', 'false');
    button.append(createIcon(spec.id as IconName));

    const binding = this.bindingFor(spec.id);
    const hint = binding === '' ? '' : ` (${formatBinding(binding, this.isMac)})`;
    button.setAttribute('aria-label', `${spec.label}${hint}`);
    button.title = `${spec.description}${hint}`;

    button.addEventListener('click', (event) => {
      event.preventDefault();
      this.run(spec.id);
    });
    // Keep the caret where it is: focusing the button would otherwise blur the
    // textarea and, in some engines, collapse the selection we are about to act on.
    button.addEventListener('mousedown', (event) => event.preventDefault());

    return button;
  }

  private createToggleButton(icon: IconName, label: string, title: string): HTMLButtonElement {
    const button = document.createElement('button');
    button.type = 'button';
    button.setAttribute('aria-pressed', 'false');
    button.title = title;
    button.append(createIcon(icon));
    const text = document.createElement('span');
    text.textContent = label;
    button.append(text);
    button.addEventListener('mousedown', (event) => event.preventDefault());
    return button;
  }

  private buildLinkPanel(): HTMLElement {
    const el = panel('link');

    const row = document.createElement('div');
    row.className = 'bar';

    const input = document.createElement('input');
    input.type = 'url';
    input.placeholder = 'https://…';
    input.setAttribute('aria-label', 'Link address');
    input.style.cssText =
      'flex:1 1 auto;min-width:0;height:28px;padding:0 8px;border:1px solid var(--bf-separator);' +
      'border-radius:var(--bf-radius);background:var(--bf-surface);color:var(--bf-content-strong);font:inherit;';
    this.linkInput = input;

    const apply = document.createElement('button');
    apply.type = 'button';
    apply.textContent = 'Add link';

    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.textContent = 'Cancel';

    apply.addEventListener('click', () => this.commitLink());
    cancel.addEventListener('click', () => this.closeLinkPanel());
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        this.commitLink();
      } else if (event.key === 'Escape') {
        event.preventDefault();
        this.closeLinkPanel();
      }
    });

    row.append(input, apply, cancel);
    el.append(row);
    return el;
  }

  private mount(): void {
    const anchor = toolbarAnchor(this.field);
    if (anchor === null) return;
    anchor.parent.insertBefore(this.barHost, anchor.before);
    anchor.parent.insertBefore(this.panelHost, this.field.nextSibling);
  }

  // -------------------------------------------------------------------------
  // field wiring
  // -------------------------------------------------------------------------

  private wireField(): void {
    this.listen(this.field, 'input', () => this.scheduleRefresh());
    this.listen(this.field, 'keydown', (event) => this.onKeyDown(event as KeyboardEvent));

    // `change` is not redundant with `input`. When Letterboxd hydrates the modal
    // to edit an *existing* review it assigns `reviewTextarea.value` directly and
    // dispatches `change` — never `input`. Listening only for `input` would leave
    // the preview, linter and counter showing an empty review every time someone
    // edits one they already wrote.
    this.listen(this.field, 'change', () => this.scheduleRefresh(0));
    this.listen(this.field, 'paste', (event) => this.onPaste(event as ClipboardEvent));

    if (this.has('draft') && this.settings.drafts.enabled) {
      this.listen(this.field, 'input', () => this.scheduleDraftSave());
      // Posting the review is the one moment we know the draft is spent.
      const form = this.field.closest('form');
      if (form !== null) {
        this.listen(form, 'submit', () => void discardDraft(this.draftKey));
      }
    }

    // `selectionchange` on the element itself is not universally supported yet,
    // so we take the document-level event and filter.
    const onSelectionChange = (): void => {
      if (document.activeElement === this.field) this.updateActiveStates();
    };
    document.addEventListener('selectionchange', onSelectionChange);
    this.cleanups.push(() => document.removeEventListener('selectionchange', onSelectionChange));

    this.applyKeyboardHints();
  }

  /**
   * Advertises the shortcuts on the textarea itself.
   *
   * The toolbar lives in a shadow root, so an `aria-controls` IDREF pointing
   * back at the field could not resolve. Putting `aria-keyshortcuts` on the
   * field instead puts the information exactly where a screen-reader user is
   * when the shortcuts are live, and works across the boundary.
   */
  private applyKeyboardHints(): void {
    if (!this.settings.shortcuts.enabled) {
      this.field.removeAttribute('aria-keyshortcuts');
      return;
    }
    const shortcuts = [...this.buttons.keys()]
      .map((id) => toAriaKeyshortcuts(this.bindingFor(id), this.isMac))
      .filter((value) => value !== '');
    if (shortcuts.length > 0) {
      this.field.setAttribute('aria-keyshortcuts', shortcuts.join(' '));
      this.cleanups.push(() => this.field.removeAttribute('aria-keyshortcuts'));
    }
  }

  private onKeyDown(event: KeyboardEvent): void {
    if (!this.settings.shortcuts.enabled || event.isComposing) return;

    for (const id of this.buttons.keys()) {
      const binding = this.bindingFor(id);
      if (binding === '' || !matchesBinding(event, binding, this.isMac)) continue;
      event.preventDefault();
      event.stopPropagation();
      this.run(id);
      return;
    }
  }

  // -------------------------------------------------------------------------
  // commands
  // -------------------------------------------------------------------------

  private run(id: CommandId): void {
    const state = readState(this.field);
    let result: TransformResult;

    switch (id) {
      case 'bold':
        result = toggleInline(state, 'bold', this.settings.tagStyle);
        break;
      case 'italic':
        result = toggleInline(state, 'italic', this.settings.tagStyle);
        break;
      case 'quote':
        result = toggleQuote(state);
        break;
      case 'link':
        this.openLinkPanel();
        return;
    }

    applyTransform(this.field, result);
    this.announce(`${labelFor(id)} applied`);
    this.scheduleRefresh(0);
  }

  private openLinkPanel(): void {
    if (this.linkPanel === null || this.linkInput === null) return;

    const state = readState(this.field);
    const selected = state.text.slice(state.selectionStart, state.selectionEnd).trim();
    // If the selection is itself a URL, it is almost certainly the destination
    // rather than the label.
    this.linkInput.value = looksLikeUrl(selected) ? selected : '';

    this.linkPanel.hidden = false;
    this.linkInput.focus();
    this.linkInput.select();
  }

  private closeLinkPanel(): void {
    if (this.linkPanel === null) return;
    this.linkPanel.hidden = true;
    this.field.focus({ preventScroll: true });
  }

  private commitLink(): void {
    if (this.linkInput === null) return;
    const href = this.linkInput.value.trim();
    if (href === '') {
      this.closeLinkPanel();
      return;
    }

    const state = readState(this.field);
    const selected = state.text.slice(state.selectionStart, state.selectionEnd).trim();
    // Selection was the URL: use it as the destination and let the user type a label.
    const spec = looksLikeUrl(selected) && selected === href ? { href } : { href };

    this.closeLinkPanel();
    applyTransform(this.field, insertLink(readState(this.field), spec));
    this.announce('Link added');
    this.scheduleRefresh(0);
  }

  // -------------------------------------------------------------------------
  // panels
  // -------------------------------------------------------------------------

  private togglePreview(): void {
    if (this.previewPanel === null || this.previewButton === null) return;
    const showing = this.previewPanel.hidden;
    this.previewPanel.hidden = !showing;
    this.previewButton.setAttribute('aria-pressed', String(showing));
    if (showing) this.renderPreviewPanel();
  }

  private toggleLint(): void {
    if (this.lintPanel === null || this.issuesButton === null) return;
    const showing = this.lintPanel.hidden;
    this.lintPanel.hidden = !showing;
    this.issuesButton.setAttribute('aria-expanded', String(showing));
  }

  private renderPreviewPanel(): void {
    if (this.previewPanel === null || this.previewPanel.hidden) return;
    this.previewPanel.replaceChildren();

    const source = this.field.value;
    if (source.trim() === '') {
      const empty = document.createElement('p');
      empty.className = 'empty';
      empty.textContent = 'Nothing to preview yet.';
      this.previewPanel.append(empty);
      return;
    }

    this.previewPanel.append(buildPreviewDom(renderPreview(source), this.previewPanel.ownerDocument));
  }

  private renderLintPanel(): void {
    if (this.lintPanel === null) return;
    this.lintPanel.replaceChildren();

    for (const finding of this.findings) {
      const row = document.createElement('div');
      row.className = 'finding';
      row.dataset.severity = finding.severity;

      const dot = document.createElement('span');
      dot.className = 'dot';

      const message = document.createElement('span');
      message.className = 'message';
      message.textContent = finding.message;

      row.append(dot, message);

      if (finding.fix !== undefined) {
        const fix = document.createElement('button');
        fix.type = 'button';
        fix.textContent = finding.fix.label;
        fix.addEventListener('mousedown', (event) => event.preventDefault());
        fix.addEventListener('click', () => this.applyFix(finding));
        row.append(fix);
      }

      this.lintPanel.append(row);
    }
  }

  private applyFix(finding: LintFinding): void {
    if (finding.fix === undefined) return;
    const edits = finding.fix.edits;
    const last = edits[edits.length - 1];
    const caret = last === undefined ? this.field.selectionStart : last.start + last.insert.length;
    applyTransform(this.field, { edits, selectionStart: caret, selectionEnd: caret });
    this.announce(finding.fix.label);
    this.scheduleRefresh(0);
  }

  // -------------------------------------------------------------------------
  // paste
  // -------------------------------------------------------------------------

  /**
   * Converts pasted rich text or Markdown, and otherwise stays out of the way.
   *
   * Only calls `preventDefault` when it has something better to insert, so an
   * ordinary paste keeps the browser's own behaviour — including its undo entry.
   */
  private onPaste(event: ClipboardEvent): void {
    if (!this.settings.paste.convert || event.clipboardData === null) return;

    let converted: string | null = null;
    try {
      converted = convertPaste(event.clipboardData);
    } catch (error) {
      console.error('[boxd-format] paste conversion failed; pasting as-is', error);
      return;
    }
    if (converted === null) return;

    event.preventDefault();
    const state = readState(this.field);
    const caret = state.selectionStart + converted.length;
    applyTransform(this.field, {
      edits: [{ start: state.selectionStart, end: state.selectionEnd, insert: converted }],
      selectionStart: caret,
      selectionEnd: caret,
    });
    this.announce('Pasted text converted to Letterboxd formatting');
    this.scheduleRefresh(0);
  }

  // -------------------------------------------------------------------------
  // drafts
  // -------------------------------------------------------------------------

  private scheduleDraftSave(): void {
    if (this.draftTimer !== null) clearTimeout(this.draftTimer);
    this.draftTimer = setTimeout(() => {
      this.draftTimer = null;
      void saveDraft(
        this.draftKey,
        this.field.value,
        this.surface.descriptor.label,
        this.settings.drafts.ttlDays,
      );
    }, DRAFT_SAVE_MS);
  }

  /**
   * Offers to restore a saved draft — never restores one automatically.
   *
   * Only when the field is genuinely empty, so this can't clobber a review
   * Letterboxd has already loaded for editing.
   */
  private async offerDraft(): Promise<void> {
    if (!this.has('draft') || !this.settings.drafts.enabled) return;
    if (this.field.value.trim() !== '') return;

    const draft = await loadDraft(this.draftKey, this.settings.drafts.ttlDays);
    if (draft === null || this.disposed) return;
    if (this.field.value.trim() !== '') return; // something arrived while we waited

    const bar = document.createElement('div');
    bar.className = 'panel restore';
    bar.hidden = false;

    const row = document.createElement('div');
    row.className = 'bar';

    const message = document.createElement('span');
    message.className = 'message';
    message.textContent = `You have an unsaved draft from ${describeAge(draft.savedAt)}.`;

    const restore = document.createElement('button');
    restore.type = 'button';
    restore.textContent = 'Restore';

    const discard = document.createElement('button');
    discard.type = 'button';
    discard.textContent = 'Discard';

    restore.addEventListener('click', () => {
      applyTransform(this.field, {
        edits: [{ start: 0, end: this.field.value.length, insert: draft.text }],
        selectionStart: draft.text.length,
        selectionEnd: draft.text.length,
      });
      this.dismissRestoreBar();
      this.announce('Draft restored');
      this.scheduleRefresh(0);
    });

    discard.addEventListener('click', () => {
      void discardDraft(this.draftKey);
      this.dismissRestoreBar();
    });

    const spacer = document.createElement('span');
    spacer.className = 'spacer';

    row.append(message, spacer, restore, discard);
    bar.append(row);
    this.panelRoot.prepend(bar);
    this.restoreBar = bar;
  }

  private dismissRestoreBar(): void {
    this.restoreBar?.remove();
    this.restoreBar = null;
  }

  // -------------------------------------------------------------------------
  // refresh
  // -------------------------------------------------------------------------

  private scheduleRefresh(delay = IDLE_MS): void {
    if (this.idleTimer !== null) clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null;
      this.refresh();
    }, delay);
  }

  private refresh(): void {
    if (this.disposed) return;
    this.updateActiveStates();
    this.updateLint();
    this.updateCounter();
    this.renderPreviewPanel();
  }

  private updateActiveStates(): void {
    const families = activeFamilies(readState(this.field));
    for (const [id, button] of this.buttons) {
      const spec = COMMANDS.find((c) => c.id === id);
      if (spec === undefined) continue;
      button.setAttribute('aria-pressed', String(families.has(spec.family)));
    }
  }

  private updateLint(): void {
    if (this.issuesButton === null) return;
    this.findings = this.settings.lint.enabled ? lint(this.field.value) : [];

    const severity = worstSeverity(this.findings);
    if (severity === null) {
      this.issuesButton.hidden = true;
      if (this.lintPanel !== null) this.lintPanel.hidden = true;
      this.issuesButton.setAttribute('aria-expanded', 'false');
      this.refreshRovingFocus();
      return;
    }

    const count = this.findings.length;
    this.issuesButton.hidden = false;
    this.issuesButton.dataset.severity = severity;
    const label = this.issuesButton.querySelector('.issues-label');
    if (label !== null) label.textContent = String(count);
    this.issuesButton.setAttribute(
      'aria-label',
      `${count} formatting ${count === 1 ? 'issue' : 'issues'}`,
    );
    this.renderLintPanel();
    this.refreshRovingFocus();
  }

  private updateCounter(): void {
    if (this.counter === null) return;
    const visible = textContent(renderPreview(this.field.value)).trim();
    const words = visible === '' ? 0 : visible.split(/\s+/).length;
    this.counter.textContent = `${words} ${words === 1 ? 'word' : 'words'}`;
    this.counter.title = `${visible.length} characters as published`;
  }

  private announce(message: string): void {
    this.announcer.textContent = message;
  }

  // -------------------------------------------------------------------------
  // keyboard navigation within the toolbar (ARIA toolbar pattern)
  // -------------------------------------------------------------------------

  private setupRovingFocus(): void {
    const focusables = (): HTMLButtonElement[] =>
      [...this.bar.querySelectorAll('button')].filter((b) => !b.hidden);

    const setIndex = (index: number): void => {
      const items = focusables();
      items.forEach((item, i) => {
        item.tabIndex = i === index ? 0 : -1;
      });
      items[index]?.focus();
    };

    this.refreshRovingFocus();

    this.listen(this.bar, 'keydown', (event) => {
      const key = (event as KeyboardEvent).key;
      const current = focusables();
      const active = this.root.activeElement;
      const index = current.findIndex((item) => item === active);
      if (index === -1) return;

      let next: number | null = null;
      if (key === 'ArrowRight') next = (index + 1) % current.length;
      else if (key === 'ArrowLeft') next = (index - 1 + current.length) % current.length;
      else if (key === 'Home') next = 0;
      else if (key === 'End') next = current.length - 1;
      if (next === null) return;

      event.preventDefault();
      setIndex(next);
    });
  }

  /**
   * Keeps the toolbar to exactly one Tab stop.
   *
   * Every control is taken out of the tab order except the first visible one;
   * arrow keys move between them. This has to be recomputed whenever a control's
   * visibility changes — the issues badge appears and disappears as the user
   * types, and a hidden button left at `tabIndex = 0` silently adds a second tab
   * stop on the way to the textarea.
   */
  private refreshRovingFocus(): void {
    const all = [...this.bar.querySelectorAll('button')];
    let first = true;
    for (const button of all) {
      if (button.hidden) {
        button.tabIndex = -1;
        continue;
      }
      button.tabIndex = first ? 0 : -1;
      first = false;
    }
  }

  // -------------------------------------------------------------------------
  // lifecycle
  // -------------------------------------------------------------------------

  updateSettings(settings: Settings): void {
    this.settings = settings;
    this.applyKeyboardHints();
    this.refresh();
  }

  destroy(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.idleTimer !== null) clearTimeout(this.idleTimer);
    if (this.draftTimer !== null) clearTimeout(this.draftTimer);
    for (const cleanup of this.cleanups.splice(0)) cleanup();
    this.barHost.remove();
    this.panelHost.remove();
  }

  private listen<K extends string>(
    target: EventTarget,
    type: K,
    handler: (event: Event) => void,
  ): void {
    target.addEventListener(type, handler);
    this.cleanups.push(() => target.removeEventListener(type, handler));
  }

  private has(feature: 'preview' | 'lint' | 'counter' | 'draft' | 'toolbar'): boolean {
    return this.surface.descriptor.features.includes(feature);
  }

  private bindingFor(id: CommandId): string {
    return this.settings.shortcuts.bindings[id] ?? '';
  }
}

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

/**
 * Creates a shadow-root host that the page cannot hide.
 *
 * These are custom element tag names, chosen so Letterboxd's broad selectors have
 * nothing to match. What that reasoning missed is that an *unregistered* custom
 * element is not invisible to page CSS — it is exactly what `:defined` selects
 * against, and Letterboxd ships the usual anti-flash guard:
 *
 *     *:not(:defined) { visibility: hidden }
 *
 * We never call `customElements.define`, so every toolbar on the real site
 * matched that rule and was hidden. `visibility` inherits, so the entire shadow
 * tree went with it: a toolbar correctly built, correctly sized, correctly
 * positioned, drawing nothing. No error, nothing in the console, and invisible to
 * any test whose fixture page lacks Letterboxd's stylesheet — which is how this
 * shipped.
 *
 * Both declarations are inline rather than in the shadow stylesheet on purpose. A
 * `:host` rule lives in the inner tree and loses to the outer document's normal
 * declarations, which is precisely the contest we need to win; an inline style
 * beats any author rule that is not `!important`.
 */
function hostElement(tag: string): HTMLElement {
  const host = document.createElement(tag);
  host.style.display = 'block';
  host.style.visibility = 'visible';
  return host;
}

function separator(): HTMLElement {
  const el = document.createElement('span');
  el.className = 'sep';
  el.setAttribute('role', 'separator');
  el.setAttribute('aria-orientation', 'vertical');
  return el;
}

function panel(kind: string): HTMLElement {
  const el = document.createElement('div');
  el.className = `panel ${kind}`;
  el.hidden = true;
  return el;
}

function labelFor(id: CommandId): string {
  return COMMANDS.find((c) => c.id === id)?.label ?? id;
}

function looksLikeUrl(value: string): boolean {
  if (value === '' || /\s/.test(value)) return false;
  return /^(https?:\/\/|mailto:|\/)/i.test(value) || /^[\w-]+(\.[\w-]+)+(\/|$)/.test(value);
}

/**
 * Turns the renderer's data tree into DOM.
 *
 * Deliberately boring: `createElement`, `textContent`, and an attribute
 * allowlist already enforced upstream. There is no `innerHTML` in this
 * extension, which is why it needs no HTML sanitiser as a dependency.
 */
export function buildPreviewDom(nodes: readonly PreviewNode[], doc: Document): DocumentFragment {
  const fragment = doc.createDocumentFragment();
  for (const node of nodes) {
    if (node.type === 'text') {
      fragment.append(doc.createTextNode(node.value));
      continue;
    }
    const element = doc.createElement(node.tag);
    for (const [name, value] of Object.entries(node.attrs)) {
      element.setAttribute(name, value);
    }
    if (node.tag === 'a') {
      element.setAttribute('rel', 'nofollow noopener');
      element.setAttribute('target', '_blank');
    }
    element.append(buildPreviewDom(node.children, doc));
    fragment.append(element);
  }
  return fragment;
}
