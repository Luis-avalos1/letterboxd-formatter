/**
 * Warns about text that will not publish the way it looks.
 *
 * This is the feature that addresses the actual complaint behind "my review
 * rendered wrong". Letterboxd fails silently: it strips what it does not
 * understand and shows you the result only after you post. Every rule here
 * catches a specific way people lose formatting, and where a mechanical fix
 * exists it ships with one.
 */

import { isKnownTag, isProvisionalTag } from './tags';
import { parseAttributes, scan } from './scan';
import type { Edit } from './transform';

export type LintSeverity = 'error' | 'warning' | 'info';

export type LintRule =
  | 'unsupported-tag'
  | 'unclosed-tag'
  | 'stray-closing-tag'
  | 'provisional-tag'
  | 'smart-quotes-in-href'
  | 'empty-link'
  | 'markdown-bold'
  | 'markdown-italic'
  | 'markdown-link'
  | 'markdown-heading'
  | 'markdown-list';

export interface LintFinding {
  readonly rule: LintRule;
  readonly severity: LintSeverity;
  /** Written for a person mid-review, not for a developer. */
  readonly message: string;
  readonly start: number;
  readonly end: number;
  /** Present when the problem can be corrected mechanically. */
  readonly fix?: { readonly label: string; readonly edits: readonly Edit[] };
}

export function lint(source: string): LintFinding[] {
  const findings: LintFinding[] = [
    ...tagFindings(source),
    ...markdownFindings(source),
  ];
  return findings.sort((a, b) => a.start - b.start || a.end - b.end);
}

// ---------------------------------------------------------------------------
// tag problems
// ---------------------------------------------------------------------------

function tagFindings(source: string): LintFinding[] {
  const { tokens, pairs, unmatchedOpen, unmatchedClose } = scan(source);
  const findings: LintFinding[] = [];

  for (const token of tokens) {
    if (token.known) {
      if (isProvisionalTag(token.name) && token.kind !== 'close') {
        findings.push({
          rule: 'provisional-tag',
          severity: 'info',
          message: `Letterboxd styles <${token.name}> but does not document it — it may not survive posting.`,
          start: token.start,
          end: token.end,
        });
      }
      continue;
    }
    if (token.kind === 'close') continue; // reported once, on the opening tag

    findings.push({
      rule: 'unsupported-tag',
      severity: 'warning',
      message: `Letterboxd will remove <${token.name}>. The text inside it stays, the formatting does not.`,
      start: token.start,
      end: token.end,
    });
  }

  for (const token of unmatchedOpen) {
    findings.push({
      rule: 'unclosed-tag',
      severity: 'error',
      message: `<${token.name}> is never closed, so Letterboxd will drop it.`,
      start: token.start,
      end: token.end,
      fix: {
        label: `Add </${token.name}>`,
        edits: [{ start: source.length, end: source.length, insert: `</${token.name}>` }],
      },
    });
  }

  for (const token of unmatchedClose) {
    findings.push({
      rule: 'stray-closing-tag',
      severity: 'error',
      message: `</${token.name}> has no opening tag.`,
      start: token.start,
      end: token.end,
      fix: {
        label: `Remove </${token.name}>`,
        edits: [{ start: token.start, end: token.end, insert: '' }],
      },
    });
  }

  for (const pair of pairs) {
    if (pair.name !== 'a') continue;
    const attrs = parseAttributes(pair.open.attrs);
    const href = attrs.get('href');

    if (href === undefined || href.trim() === '') {
      findings.push({
        rule: 'empty-link',
        severity: 'error',
        message: 'This link has no address, so it will render as plain text.',
        start: pair.open.start,
        end: pair.open.end,
      });
      continue;
    }

    if (hasSmartQuotes(pair.open.attrs)) {
      findings.push({
        rule: 'smart-quotes-in-href',
        severity: 'error',
        message:
          'This link uses curly quotes. Letterboxd only recognises straight quotes, so the link will break.',
        start: pair.open.start,
        end: pair.open.end,
        fix: {
          label: 'Use straight quotes',
          edits: [
            {
              start: pair.open.start,
              end: pair.open.end,
              insert: `<a href="${stripSmartQuotes(href)}">`,
            },
          ],
        },
      });
    }
  }

  return findings;
}

const SMART_QUOTES = /[“”‘’]/;

function hasSmartQuotes(attrSource: string): boolean {
  return SMART_QUOTES.test(attrSource);
}

function stripSmartQuotes(value: string): string {
  return value.replace(new RegExp(SMART_QUOTES.source, 'g'), '').trim();
}

// ---------------------------------------------------------------------------
// markdown that will publish as literal punctuation
// ---------------------------------------------------------------------------

interface MarkdownRule {
  readonly rule: LintRule;
  readonly severity: LintSeverity;
  readonly pattern: RegExp;
  readonly message: string;
  readonly fixLabel: string;
  readonly replace: (match: RegExpExecArray) => string;
}

const MARKDOWN_RULES: readonly MarkdownRule[] = [
  {
    rule: 'markdown-bold',
    severity: 'warning',
    pattern: /\*\*([^*\n]+)\*\*/g,
    message: 'Letterboxd does not read Markdown. This will publish with the asterisks visible.',
    fixLabel: 'Convert to <b>',
    replace: (m) => `<b>${m[1] as string}</b>`,
  },
  {
    rule: 'markdown-italic',
    severity: 'info',
    pattern: /(?<![\w*])\*([^*\n]+)\*(?![\w*])/g,
    message: 'Letterboxd does not read Markdown. This will publish with the asterisks visible.',
    fixLabel: 'Convert to <i>',
    replace: (m) => `<i>${m[1] as string}</i>`,
  },
  {
    rule: 'markdown-link',
    severity: 'warning',
    pattern: /\[([^\]\n]+)\]\(\s*([^)\s]+)\s*\)/g,
    message: 'Letterboxd does not read Markdown links. This will publish as literal brackets.',
    fixLabel: 'Convert to <a>',
    replace: (m) => `<a href="${m[2] as string}">${m[1] as string}</a>`,
  },
  {
    rule: 'markdown-heading',
    severity: 'warning',
    pattern: /^(#{1,6})[ \t]+(.+)$/gm,
    message: 'Letterboxd has no headings. The hashes will publish as text.',
    fixLabel: 'Convert to bold',
    replace: (m) => `<b>${m[2] as string}</b>`,
  },
  {
    rule: 'markdown-list',
    severity: 'info',
    pattern: /^[ \t]*[-*+][ \t]+(.+)$/gm,
    message: 'Letterboxd has no bullet lists. This line will publish with the dash as written.',
    fixLabel: 'Use a bullet character',
    replace: (m) => `• ${m[1] as string}`,
  },
];

function markdownFindings(source: string): LintFinding[] {
  const findings: LintFinding[] = [];
  // Ranges already inside a tag are not prose; `<a href="a*b*c">` is not italics.
  const tagRanges = scan(source).tokens.map((t) => [t.start, t.end] as const);
  const insideTag = (at: number): boolean => tagRanges.some(([s, e]) => at >= s && at < e);

  for (const rule of MARKDOWN_RULES) {
    const pattern = new RegExp(rule.pattern.source, rule.pattern.flags);
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(source)) !== null) {
      if (match[0] === '') {
        pattern.lastIndex += 1;
        continue;
      }
      if (insideTag(match.index)) continue;
      findings.push({
        rule: rule.rule,
        severity: rule.severity,
        message: rule.message,
        start: match.index,
        end: match.index + match[0].length,
        fix: {
          label: rule.fixLabel,
          edits: [
            { start: match.index, end: match.index + match[0].length, insert: rule.replace(match) },
          ],
        },
      });
    }
  }
  return findings;
}

/** Convenience for the UI: the worst severity present, or null when clean. */
export function worstSeverity(findings: readonly LintFinding[]): LintSeverity | null {
  let worst: LintSeverity | null = null;
  for (const finding of findings) {
    if (finding.severity === 'error') return 'error';
    if (finding.severity === 'warning') worst = 'warning';
    else if (worst === null) worst = 'info';
  }
  return worst;
}

export { isKnownTag };
