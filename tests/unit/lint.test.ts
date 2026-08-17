import { describe, expect, it } from 'vitest';

import { lint, worstSeverity, type LintRule } from '../../src/core/markup/lint';
import { applyEdits } from '../../src/core/markup/transform';

const rules = (source: string): LintRule[] => lint(source).map((f) => f.rule);

/** Applies the first offered fix for `rule`, so we test the fix, not just the flag. */
function applyFix(source: string, rule: LintRule): string {
  const finding = lint(source).find((f) => f.rule === rule);
  if (finding?.fix === undefined) throw new Error(`no fix offered for ${rule}`);
  return applyEdits(source, finding.fix.edits);
}

describe('clean input', () => {
  it('reports nothing for plain prose', () => {
    expect(lint('A perfectly ordinary review about a film.')).toEqual([]);
  });

  it('reports nothing for correct markup', () => {
    expect(
      lint('A <b>great</b> film. <a href="https://letterboxd.com/">See more</a>.'),
    ).toEqual([]);
  });

  it('does not flag arithmetic as tags', () => {
    expect(lint('I rated it 4 < 5 but > 3.')).toEqual([]);
  });
});

describe('tag problems', () => {
  it('flags tags Letterboxd will strip', () => {
    expect(rules('<u>underlined</u>')).toEqual(['unsupported-tag']);
    expect(rules('<h1>Title</h1>')).toEqual(['unsupported-tag']);
  });

  it('flags an unclosed tag and offers to close it', () => {
    expect(rules('<b>never closed')).toEqual(['unclosed-tag']);
    expect(applyFix('<b>never closed', 'unclosed-tag')).toBe('<b>never closed</b>');
  });

  it('flags a stray closing tag and offers to remove it', () => {
    expect(rules('text</b>')).toEqual(['stray-closing-tag']);
    expect(applyFix('text</b>', 'stray-closing-tag')).toBe('text');
  });

  it('flags crossed tags as unclosed', () => {
    expect(rules('<b><i>x</b></i>')).toContain('unclosed-tag');
  });

  it('flags <code> as undocumented rather than staying silent', () => {
    expect(rules('<code>x</code>')).toEqual(['provisional-tag']);
  });
});

describe('link problems', () => {
  it('flags curly quotes and rewrites them straight', () => {
    const source = '<a href=“https://letterboxd.com/”>link</a>';
    expect(rules(source)).toContain('smart-quotes-in-href');
    expect(applyFix(source, 'smart-quotes-in-href')).toBe(
      '<a href="https://letterboxd.com/">link</a>',
    );
  });

  it('flags a link with no address', () => {
    expect(rules('<a>bare</a>')).toEqual(['empty-link']);
    expect(rules('<a href="">bare</a>')).toEqual(['empty-link']);
  });

  it('leaves correct links alone', () => {
    expect(lint('<a href="/film/parasite-2019/">Parasite</a>')).toEqual([]);
  });
});

describe('markdown that will not render', () => {
  it('flags bold and converts it', () => {
    expect(rules('this is **important**')).toContain('markdown-bold');
    expect(applyFix('this is **important**', 'markdown-bold')).toBe('this is <b>important</b>');
  });

  it('flags italics and converts them', () => {
    expect(rules('a *sigh* moment')).toContain('markdown-italic');
    expect(applyFix('a *sigh* moment', 'markdown-italic')).toBe('a <i>sigh</i> moment');
  });

  it('flags markdown links and converts them', () => {
    const source = 'see [Parasite](https://letterboxd.com/film/parasite-2019/)';
    expect(rules(source)).toContain('markdown-link');
    expect(applyFix(source, 'markdown-link')).toBe(
      'see <a href="https://letterboxd.com/film/parasite-2019/">Parasite</a>',
    );
  });

  it('flags headings and converts them to bold', () => {
    expect(applyFix('## Thoughts', 'markdown-heading')).toBe('<b>Thoughts</b>');
  });

  it('flags bullet lists and offers a real bullet character', () => {
    expect(applyFix('- one', 'markdown-list')).toBe('• one');
  });

  it('does not mistake asterisks inside a tag for markdown', () => {
    expect(rules('<a href="https://x.test/a*b*c">link</a>')).toEqual([]);
  });

  it('does not flag a lone asterisk', () => {
    expect(lint('rated 5* out of 5')).toEqual([]);
  });

  it('does not flag multiplication', () => {
    expect(lint('2 * 3 = 6')).toEqual([]);
  });
});

describe('findings', () => {
  it('are ordered by position', () => {
    const findings = lint('<u>a</u> then **b** then <i>c');
    const starts = findings.map((f) => f.start);
    expect(starts).toEqual([...starts].sort((a, b) => a - b));
  });

  it('point at the offending span', () => {
    const source = 'ok <u>bad</u>';
    const finding = lint(source).find((f) => f.rule === 'unsupported-tag');
    expect(source.slice(finding?.start, finding?.end)).toBe('<u>');
  });

  it('summarise to the worst severity present', () => {
    expect(worstSeverity(lint('clean text'))).toBeNull();
    expect(worstSeverity(lint('**bold**'))).toBe('warning');
    expect(worstSeverity(lint('<b>unclosed'))).toBe('error');
  });
});
