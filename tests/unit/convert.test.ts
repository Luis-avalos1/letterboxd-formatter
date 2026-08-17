import { describe, expect, it } from 'vitest';

import { looksLikeMarkdown, markdownToLetterboxd } from '../../src/core/markup/convert';

describe('markdownToLetterboxd', () => {
  it('converts bold', () => {
    expect(markdownToLetterboxd('a **bold** word')).toBe('a <b>bold</b> word');
  });

  it('converts italics', () => {
    expect(markdownToLetterboxd('a *soft* word')).toBe('a <i>soft</i> word');
  });

  it('converts links', () => {
    expect(markdownToLetterboxd('[Parasite](https://letterboxd.com/film/parasite-2019/)')).toBe(
      '<a href="https://letterboxd.com/film/parasite-2019/">Parasite</a>',
    );
  });

  it('converts headings to bold, since Letterboxd has none', () => {
    expect(markdownToLetterboxd('## Verdict')).toBe('<b>Verdict</b>');
  });

  it('converts bullets to a bullet character', () => {
    expect(markdownToLetterboxd('- one\n- two')).toBe('• one\n• two');
  });

  it('handles a whole drafted review', () => {
    const draft = [
      '## First thoughts',
      '',
      'A **quietly devastating** film about *class*.',
      '',
      'See also [Burning](https://letterboxd.com/film/burning-2018/).',
    ].join('\n');

    expect(markdownToLetterboxd(draft)).toBe(
      [
        '<b>First thoughts</b>',
        '',
        'A <b>quietly devastating</b> film about <i>class</i>.',
        '',
        'See also <a href="https://letterboxd.com/film/burning-2018/">Burning</a>.',
      ].join('\n'),
    );
  });

  it('leaves prose without Markdown untouched', () => {
    const prose = 'Just a normal review with no special punctuation.';
    expect(markdownToLetterboxd(prose)).toBe(prose);
  });

  it('leaves existing Letterboxd markup untouched', () => {
    const already = 'A <b>fine</b> film with <a href="https://x.test">a link</a>.';
    expect(markdownToLetterboxd(already)).toBe(already);
  });

  it('does not corrupt text when bold and italic markers overlap', () => {
    // The earlier, longer match wins; the result must still be valid markup
    // rather than interleaved tags.
    const result = markdownToLetterboxd('**a *b* c**');
    expect(result).toContain('<b>');
    expect(result.match(/<b>/g)?.length).toBe(result.match(/<\/b>/g)?.length);
  });

  it('terminates on adversarial input', () => {
    expect(() => markdownToLetterboxd('*'.repeat(200))).not.toThrow();
    expect(() => markdownToLetterboxd('['.repeat(200))).not.toThrow();
  });
});

describe('looksLikeMarkdown', () => {
  it('recognises Markdown', () => {
    expect(looksLikeMarkdown('**bold**')).toBe(true);
    expect(looksLikeMarkdown('# heading')).toBe(true);
  });

  it('does not fire on ordinary prose', () => {
    expect(looksLikeMarkdown('A review about a film.')).toBe(false);
    expect(looksLikeMarkdown('Rated 5* out of 5')).toBe(false);
  });
});
