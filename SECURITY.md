# Security Policy

## Reporting a vulnerability

Please report security issues privately through GitHub's
[security advisory form](https://github.com/Luis-avalos1/letterboxd-formatter/security/advisories/new)
rather than as a public issue.

Expect an initial response within a week.

## Design notes relevant to security

The extension is deliberately small in what it can reach.

- **No `innerHTML`, anywhere.** The preview is built with `createElement` and
  `textContent` from a data tree the renderer produces. There is no HTML string
  concatenation on any path that handles user text, and therefore no HTML
  sanitiser to keep patched.
- **Attribute allowlist.** Only `href` on `<a>` survives, and only with an
  `http:`, `https:`, `mailto:`, root-relative or fragment target. Schemes are
  checked after stripping control characters, so `java\tscript:` does not slip
  through.
- **Isolated world only.** No code is injected into the page's JavaScript
  context, and no page script can reach the extension.
- **No remote code and no `eval`.** Everything shipped is in the package.
- **Clipboard HTML is parsed inert.** `DOMParser` with `text/html` does not run
  scripts or load resources, and only `nodeName`, `textContent` and `href` are
  ever read from the result.
