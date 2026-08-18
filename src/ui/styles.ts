/**
 * The toolbar's stylesheet, adopted into a shadow root.
 *
 * Two decisions worth explaining, because both are load-bearing:
 *
 * **Shadow DOM.** Letterboxd's stylesheet is broad — it styles bare `button`,
 * `.field`, and much else. In the light DOM our toolbar would inherit all of it
 * and would break every time they restyled a form. A shadow root makes that
 * entire class of future breakage impossible. The cost is that IDREF-based ARIA
 * (`aria-controls` pointing at the page's textarea) cannot cross the boundary;
 * we recover the accessibility that actually matters by putting
 * `aria-keyshortcuts` and a description directly on the textarea, in the light
 * DOM, where assistive technology is already focused.
 *
 * **Letterboxd's own design tokens.** CSS custom properties *do* inherit through
 * a shadow boundary, and the site publishes 103 of them (`--theme-button-*`,
 * `--theme-separator-color`, …). Consuming those instead of hardcoding hex
 * values means the toolbar looks native by construction and follows any future
 * reskin or light theme for free. Every one has a hardcoded fallback, so if
 * Letterboxd renames a token we get a slightly-off colour rather than an
 * invisible toolbar.
 */

export const TOOLBAR_CSS = `
:host {
  --bf-gap: 2px;
  --bf-radius: 4px;
  --bf-surface: var(--theme-button-default-surface-color, #2c3440);
  --bf-surface-hover: var(--theme-button-default-hover-surface-color, #384250);
  --bf-content: var(--theme-button-default-content-color, #9ab);
  --bf-content-strong: var(--theme-body-high-contrast-content-color, #fff);
  --bf-accent: var(--theme-brand-green-surface-color, #00e054);
  --bf-separator: var(--theme-separator-color, #456);
  --bf-background: var(--theme-background-color, #14181c);
  --bf-muted: var(--theme-body-low-contrast-content-color, #678);
  --bf-danger: #ff5c5c;
  --bf-warning: #f5b83d;

  display: block;
  /* Belt and braces against a host page hiding unregistered custom elements —
     see hostElement() in ui/composer.ts. The inline style is what actually wins
     that fight; this covers anything inside the shadow tree that inherited a
     hidden value before the host was mounted. */
  visibility: visible;
  margin: 0 0 6px;
  font-family: inherit;
  font-size: 13px;
  line-height: 1.4;
  color: var(--bf-content);
  color-scheme: inherit;
}

* { box-sizing: border-box; }

.bar {
  display: flex;
  align-items: center;
  gap: var(--bf-gap);
  flex-wrap: wrap;
}

button {
  appearance: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  min-width: 30px;
  height: 28px;
  padding: 0 7px;
  margin: 0;
  border: 1px solid transparent;
  border-radius: var(--bf-radius);
  background: var(--bf-surface);
  color: var(--bf-content);
  font: inherit;
  cursor: pointer;
  transition: background-color 120ms ease, color 120ms ease;
}

button:hover { background: var(--bf-surface-hover); color: var(--bf-content-strong); }

/* A visible focus ring is not optional — this toolbar is keyboard-navigable by
   design and the host page cannot be relied on to provide one. */
button:focus-visible {
  outline: 2px solid var(--bf-accent);
  outline-offset: 1px;
  color: var(--bf-content-strong);
}

button[aria-pressed='true'] {
  background: var(--bf-surface-hover);
  color: var(--bf-content-strong);
  box-shadow: inset 0 -2px 0 var(--bf-accent);
}

.sep {
  width: 1px;
  height: 18px;
  margin: 0 4px;
  background: var(--bf-separator);
}

.spacer { flex: 1 1 auto; }

.meta {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  color: var(--bf-muted);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.issues { color: var(--bf-warning); }
.issues[data-severity='error'] { color: var(--bf-danger); }
.issues[hidden] { display: none; }

/* --- panels ------------------------------------------------------------- */

.panel {
  margin-top: 6px;
  padding: 10px 12px;
  border: 1px solid var(--bf-separator);
  border-radius: var(--bf-radius);
  background: var(--bf-background);
}
.panel[hidden] { display: none; }

.preview {
  max-height: 40vh;
  overflow-y: auto;
  color: var(--bf-content);
}
.preview p { margin: 0 0 0.85em; }
.preview p:last-child { margin-bottom: 0; }
.preview a { color: var(--theme-body-link-content-color, #40bcf4); }
.preview blockquote {
  margin: 0 0 0.85em;
  padding-left: 1em;
  border-left: 1px solid var(--bf-separator);
  color: var(--bf-content-strong);
}
.preview blockquote:last-child { margin-bottom: 0; }
.preview blockquote p:last-child { margin-bottom: 0; }
.preview .empty { color: var(--bf-muted); font-style: italic; }

.lint { display: flex; flex-direction: column; gap: 8px; }

.restore { border-color: var(--bf-accent); }
.restore .message { color: var(--bf-content-strong); }

.finding {
  display: flex;
  align-items: baseline;
  gap: 8px;
}
.finding .dot {
  flex: 0 0 auto;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--bf-warning);
  transform: translateY(-1px);
}
.finding[data-severity='error'] .dot { background: var(--bf-danger); }
.finding[data-severity='info'] .dot { background: var(--bf-muted); }
.finding .message { flex: 1 1 auto; }
.finding button { height: 24px; font-size: 12px; }

/* --- accessibility ------------------------------------------------------- */

.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  margin: -1px;
  padding: 0;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
  border: 0;
}

@media (prefers-reduced-motion: reduce) {
  button { transition: none; }
}

@media (max-width: 480px) {
  .meta { display: none; }
}
`;

/**
 * Builds the stylesheet once per document and shares it across every toolbar on
 * the page. Constructed stylesheets are cheap to adopt but not free to parse, so
 * parsing it per composer would be wasteful on a page with several.
 */
const SHEETS = new WeakMap<Document, CSSStyleSheet>();

export function toolbarStyleSheet(doc: Document = document): CSSStyleSheet | null {
  const cached = SHEETS.get(doc);
  if (cached !== undefined) return cached;
  try {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(TOOLBAR_CSS);
    SHEETS.set(doc, sheet);
    return sheet;
  } catch {
    return null; // caller falls back to a <style> element
  }
}

/** Applies the stylesheet to a shadow root, however the engine allows. */
export function adoptStyles(root: ShadowRoot): void {
  const sheet = toolbarStyleSheet(root.ownerDocument);
  if (sheet !== null) {
    try {
      root.adoptedStyleSheets = [...root.adoptedStyleSheets, sheet];
      return;
    } catch {
      // Being able to *construct* a stylesheet does not guarantee being able to
      // adopt one: an engine can ship the constructor without
      // `ShadowRoot.adoptedStyleSheets`, and adoption across a document boundary
      // is rejected outright in some. Falling through costs one `<style>`
      // element; throwing here would take the whole toolbar down, since the
      // caller treats a failed `Composer` as a composer it cannot attach to.
    }
  }
  const style = root.ownerDocument.createElement('style');
  style.textContent = TOOLBAR_CSS;
  root.append(style);
}
