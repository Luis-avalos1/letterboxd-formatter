# Privacy Policy

**Boxd Format collects nothing.**

There is no analytics, no telemetry, no crash reporting, no remote configuration
and no remote code. No data leaves your browser.

## What is stored, and where

| Data | Where | Why | Synced? |
|---|---|---|---|
| Your settings | `browser.storage.sync` | So preferences follow you between machines | Yes, through your browser account |
| Review drafts | `browser.storage.local` | So an accidentally-closed modal does not cost you an hour of writing | **No — never** |

Drafts are deliberately excluded from sync. Unfinished writing is private, and
replicating it to a Google or Mozilla account is not a trade-off worth making for
convenience. Drafts expire after 14 days by default, are capped in number, and
can be turned off entirely in the extension's settings.

## Network requests

The extension makes **no network requests** in its default configuration.

One optional feature, **film search when linking**, is off by default. If you
turn it on, searching for a film sends your search term to `letterboxd.com` —
the same request the site's own search box makes, using the session you are
already signed in with. Nothing is sent anywhere else, and nothing is sent unless
you actively use that feature.

## Permissions

| Permission | Why it is needed |
|---|---|
| `storage` | To save your settings and drafts, as described above |
| `https://*.letterboxd.com/*` | To add the toolbar to Letterboxd's text fields |

The extension requests no other permissions. It cannot read your other tabs, your
browsing history, or any site other than Letterboxd.

## Your data

Everything is on your own machine. Removing the extension removes all of it. You
can also clear it at any time from the extension's settings page.

## Contact

Questions or concerns: open an issue at
<https://github.com/luisavalos/boxd-format/issues>.

*Last updated: 2026-08-16*
