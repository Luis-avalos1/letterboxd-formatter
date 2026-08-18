# Boxd Format

A formatting toolbar for Letterboxd that works on every browser and is built to
keep working.

![The toolbar, preview and formatting warnings on a Letterboxd review](docs/screenshot.png)

Letterboxd's web composer is a bare `<textarea>`. The site renders four HTML tags
and nothing else, it never tells you when it has thrown your formatting away, and
its own help centre notes that toolbars are a feature of the *native apps*. So on
the web you hand-type `<b>` and hope.

Extensions have filled that gap before. They keep dying — Letterboxd changed its
log modal in December 2024 and the incumbent has been broken ever since, with a
Firefox build two years behind its Chrome one. This is a replacement built around
that failure mode rather than in spite of it.

## What it does

- **Toolbar and shortcuts** for the four things Letterboxd actually supports:
  bold, italic, link, blockquote. Buttons light up when the caret is inside that
  formatting, and toggle it back off.
- **A preview that is not an approximation.** It applies Letterboxd's own rules —
  blank line becomes a paragraph, single newline becomes a `<br>`, unsupported
  tags vanish — so what you see is what publishes.
- **Warnings before you post.** Markdown that would publish with the asterisks
  showing, an unclosed `<b>`, curly quotes in an `href` that will break the link.
  Each one comes with a one-click fix.
- **Paste from anywhere.** Rich text from Docs or Notion, or a Markdown draft,
  converted to Letterboxd markup instead of arriving stripped.
- **Draft recovery.** The composer is a modal; click the backdrop and an hour of
  writing is gone. Drafts are kept locally and *offered* back, never silently
  restored.
- **Undo that behaves.** Formatting applies as a minimal splice through the
  browser's own editing API, so Ctrl+Z steps back through your formatting instead
  of erasing the review.

## Install

Store listings are pending first release. To run it now:

```bash
pnpm install
pnpm build          # Chromium → .output/chrome-mv3
pnpm build:firefox  # Firefox  → .output/firefox-mv3
```

- **Chrome, Edge, Brave, Opera, Vivaldi** — `chrome://extensions` → Developer
  mode → *Load unpacked* → `.output/chrome-mv3`
- **Firefox** — `about:debugging#/runtime/this-firefox` → *Load Temporary Add-on*
  → `.output/firefox-mv3/manifest.json`

Safari is not supported and is not planned.

## Privacy

The extension makes **no network requests at all**. It has no analytics, no
telemetry and no remote code. Its permissions are `storage` and a single host
permission for `letterboxd.com`.

Settings sync through your browser account; drafts are stored locally only and
never synced, because unfinished writing is nobody else's business. See
[PRIVACY.md](PRIVACY.md).

## How it is built to survive Letterboxd

Every extension of this kind eventually meets a redesign. Three decisions decide
whether it survives one:

**All DOM knowledge lives in one file.** `src/surfaces/registry.ts` is a
declarative table of ranked selectors. Everything else — transforms, preview,
linting — is pure functions over `(text, selectionStart, selectionEnd)` that have
never heard of Letterboxd. A redesign is a data edit, not a refactor.

**Selectors are ranked by durability, with a fallback below them.**
`textarea[name="review"]` is a server-side form contract and outranks
`#frm-review`, which outranks any class-based guess. If every selector for every
surface misses, a generic pass still attaches a toolbar to any plausible
composer. A redesign should cost button *placement*, never the button.

**CI checks the real site every week.** `.github/workflows/drift-watch.yml` loads
live Letterboxd, runs the registry against it, and opens an issue when a selector
stops resolving — using the same code path the extension uses. The incumbent
broke in December 2024 and found out from one-star reviews. We find out on a
Monday.

It also does nothing until you need it. Letterboxd server-renders the log modal
into *every* page on the site, so building a toolbar at load would mean work on
every page view. Attachment waits until the composer is actually _rendered_ — an
unopened modal has no layout at all, so nothing gets built. Note "rendered", not
"on screen": a composer below the fold still gets its toolbar, because waiting for
someone to scroll to it means the toolbar is missing exactly when they go looking.

## Development

```bash
pnpm dev            # Chromium, with hot reload
pnpm dev:firefox
pnpm test           # unit tests, including against captured Letterboxd markup
pnpm test:e2e       # real Chromium and real Gecko, real keystrokes, real undo
pnpm check          # everything CI runs
```

`pnpm test:drift` runs the watchdog against production Letterboxd. It is excluded
from the normal suite, and treats a Cloudflare challenge as inconclusive rather
than as a failure.

### Testing on Firefox

Playwright cannot install an extension into Firefox, so Firefox is covered in two
pieces that together add up to what Chromium gets from one:

- `tests/e2e/gecko.spec.ts` runs the built `firefox-mv3` content script in a real
  Gecko page — attachment, shadow-root styling, editing. Everything except how
  the script got there.
- `pnpm test:firefox:addon` covers exactly that remainder: it installs the built
  extension into a real Firefox as a temporary add-on, the way `about:debugging`
  does, and checks that a styled toolbar appears. It uses the system Firefox if
  there is one and Playwright's otherwise, so CI needs no system browser.

Run the second after `pnpm build:firefox`; it reads the built artifact, not the
source.

### Checking every promoted browser

`pnpm test:browsers` loads the built extension into each browser this README
promises that is actually installed, and checks the toolbar is **visible** — not
merely mounted — under Letterboxd's own
`*:not(:defined) { visibility: hidden }` rule. Browsers that are not installed
are reported as "not run" rather than skipped quietly.

That distinction is the point. The toolbar once shipped broken in every browser
while the whole suite stayed green: it mounted, sized and positioned correctly,
and drew nothing, because the host page hid it. Presence is not proof.

### Layout

| Path | Contains |
|---|---|
| `src/core/` | Pure logic. No DOM, no browser APIs. Fully unit-tested. |
| `src/surfaces/` | The only code that knows Letterboxd's markup. |
| `src/platform/` | Browser-facing adapters: textarea edits, clipboard, drafts. |
| `src/ui/` | The shadow-DOM toolbar, preview and warnings. |
| `tests/fixtures/` | Verbatim captures of real Letterboxd pages. |

Fixtures are captures, never hand-written. A hand-written fixture only proves the
selectors match our idea of the page — which is exactly the assumption that
breaks.

## Not yet shipped

**Film search when linking** — pick a film from Letterboxd's own autocomplete and
insert a link to it. It is designed but not built: the endpoint it needs can only
be exercised from a signed-in session, and shipping unverified network code in an
extension that otherwise makes no requests is not a trade worth making.

## Contributing

Bug reports about breakage are most useful when they come from the extension's
own options page: **Settings → Diagnostics → Report a broken surface** fills in
which selectors resolved and which did not.

## Licence

MIT. Not affiliated with or endorsed by Letterboxd.
