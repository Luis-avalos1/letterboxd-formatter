/**
 * Converts text from elsewhere into Letterboxd's markup.
 *
 * People draft reviews in Notion, Obsidian, Google Docs and Apple Notes, then
 * paste them into Letterboxd and lose every bit of formatting — Markdown
 * publishes with the asterisks showing, rich text arrives as plain prose. This
 * module is the fix.
 *
 * The Markdown path deliberately reuses the linter rather than reimplementing
 * the patterns: the linter already knows what Markdown looks like and what it
 * should become, and one definition cannot drift from the other.
 */

import { lint, type LintRule } from './lint';
import { applyEdits, type Edit } from './transform';

const MARKDOWN_RULES: ReadonlySet<LintRule> = new Set<LintRule>([
  'markdown-bold',
  'markdown-italic',
  'markdown-link',
  'markdown-heading',
  'markdown-list',
]);

/** Nested constructs need more than one pass; three is far past any real case. */
const MAX_PASSES = 3;

export function markdownToLetterboxd(source: string): string {
  let text = source;
  for (let pass = 0; pass < MAX_PASSES; pass += 1) {
    const edits = withoutOverlaps(
      lint(text)
        .filter((finding) => MARKDOWN_RULES.has(finding.rule) && finding.fix !== undefined)
        .flatMap((finding) => finding.fix?.edits ?? []),
    );
    if (edits.length === 0) break;
    text = applyEdits(text, edits);
  }
  return text;
}

/**
 * `**a *b* c**` produces a bold fix and an italic fix that overlap. Applying
 * both would corrupt the text, so the earlier, longer match wins.
 */
function withoutOverlaps(edits: readonly Edit[]): Edit[] {
  const sorted = [...edits].sort((a, b) => a.start - b.start || b.end - a.end);
  const kept: Edit[] = [];
  let consumedTo = -1;
  for (const edit of sorted) {
    if (edit.start < consumedTo) continue;
    kept.push(edit);
    consumedTo = edit.end;
  }
  return kept;
}

/** True when a string looks like it was meant to be Markdown. */
export function looksLikeMarkdown(source: string): boolean {
  return lint(source).some((finding) => MARKDOWN_RULES.has(finding.rule));
}
