import { describe, expect, it } from 'vitest';

import { decodeEntities, renderPreview, textContent, toHtml } from '../../src/core/markup/render';

const html = (source: string): string => toHtml(renderPreview(source));

describe('paragraphs and line breaks', () => {
  it('wraps a single line in a paragraph', () => {
    expect(html('Hello.')).toBe('<p>Hello.</p>');
  });

  it('starts a new paragraph at a blank line', () => {
    expect(html('One.\n\nTwo.')).toBe('<p>One.</p><p>Two.</p>');
  });

  it('turns a single newline into a line break', () => {
    expect(html('One.\nTwo.')).toBe('<p>One.<br>Two.</p>');
  });

  it('collapses runs of blank lines into one paragraph break', () => {
    expect(html('One.\n\n\n\nTwo.')).toBe('<p>One.</p><p>Two.</p>');
  });

  it('tolerates whitespace-only lines between paragraphs', () => {
    expect(html('One.\n   \nTwo.')).toBe('<p>One.</p><p>Two.</p>');
  });

  it('drops trailing whitespace-only paragraphs', () => {
    expect(html('Only.\n\n   ')).toBe('<p>Only.</p>');
  });

  it('renders empty input as nothing', () => {
    expect(html('')).toBe('');
  });
});

describe('inline formatting', () => {
  it('keeps the supported tags', () => {
    expect(html('a <b>bold</b> and <i>italic</i>')).toBe(
      '<p>a <b>bold</b> and <i>italic</i></p>',
    );
  });

  it('keeps <strong> and <em> as written', () => {
    expect(html('<strong>x</strong> <em>y</em>')).toBe('<p><strong>x</strong> <em>y</em></p>');
  });

  it('nests correctly', () => {
    expect(html('<b>bold <i>and italic</i></b>')).toBe('<p><b>bold <i>and italic</i></b></p>');
  });

  it('renders links with their href', () => {
    expect(html('<a href="https://letterboxd.com/">lb</a>')).toBe(
      '<p><a href="https://letterboxd.com/">lb</a></p>',
    );
  });

  it('respects an explicit <br>', () => {
    expect(html('one<br>two')).toBe('<p>one<br>two</p>');
  });
});

describe('what Letterboxd will throw away', () => {
  it('drops unsupported tags but keeps their text', () => {
    expect(html('a <u>underlined</u> word')).toBe('<p>a underlined word</p>');
    expect(html('<h2>Heading</h2>')).toBe('<p>Heading</p>');
  });

  it('drops an unclosed tag rather than formatting the rest of the review', () => {
    expect(html('start <b>never closed')).toBe('<p>start never closed</p>');
  });

  it('drops a stray closing tag', () => {
    expect(html('text</i> more')).toBe('<p>text more</p>');
  });

  it('leaves a lone < as literal text', () => {
    expect(html('2 < 3 and 5 > 4')).toBe('<p>2 &lt; 3 and 5 &gt; 4</p>');
  });

  it('does not treat markdown as formatting', () => {
    expect(html('**not bold**')).toBe('<p>**not bold**</p>');
  });
});

describe('link safety', () => {
  it('refuses javascript: URLs, keeping the text', () => {
    expect(html('<a href="javascript:alert(1)">click</a>')).toBe('<p>click</p>');
  });

  it('refuses schemes obfuscated with control characters', () => {
    expect(html('<a href="java\tscript:alert(1)">click</a>')).toBe('<p>click</p>');
    expect(html('<a href="java\nscript:alert(1)">click</a>')).toBe('<p>click</p>');
  });

  it('refuses data: URLs', () => {
    expect(html('<a href="data:text/html,<script>">x</a>')).toBe('<p>x</p>');
  });

  it('allows relative Letterboxd links', () => {
    expect(html('<a href="/film/parasite-2019/">Parasite</a>')).toBe(
      '<p><a href="/film/parasite-2019/">Parasite</a></p>',
    );
  });

  it('allows mailto:', () => {
    expect(html('<a href="mailto:a@b.test">mail</a>')).toBe(
      '<p><a href="mailto:a@b.test">mail</a></p>',
    );
  });

  it('drops an <a> with no href', () => {
    expect(html('<a>bare</a>')).toBe('<p>bare</p>');
  });

  it('drops attributes that are not on the allowlist', () => {
    expect(html('<a href="https://x.test" onclick="steal()" target="_blank">x</a>')).toBe(
      '<p><a href="https://x.test">x</a></p>',
    );
  });
});

describe('blockquotes', () => {
  it('renders as a block containing a paragraph', () => {
    expect(html('<blockquote>Quoted.</blockquote>')).toBe(
      '<blockquote><p>Quoted.</p></blockquote>',
    );
  });

  it('separates surrounding prose into its own paragraphs', () => {
    expect(html('Before.\n<blockquote>Mid.</blockquote>\nAfter.')).toBe(
      '<p>Before.</p><blockquote><p>Mid.</p></blockquote><p>After.</p>',
    );
  });

  it('paragraphises multi-paragraph quotes', () => {
    expect(html('<blockquote>One.\n\nTwo.</blockquote>')).toBe(
      '<blockquote><p>One.</p><p>Two.</p></blockquote>',
    );
  });

  it('keeps inline formatting inside a quote', () => {
    expect(html('<blockquote>a <b>b</b></blockquote>')).toBe(
      '<blockquote><p>a <b>b</b></p></blockquote>',
    );
  });
});

describe('entities', () => {
  it('decodes named and numeric entities', () => {
    expect(decodeEntities('a &amp; b &#65; &#x42;')).toBe('a & b A B');
  });

  it('leaves unknown entities alone', () => {
    expect(decodeEntities('&notanentity;')).toBe('&notanentity;');
  });

  it('re-escapes on output so text round-trips safely', () => {
    expect(html('AT&amp;T')).toBe('<p>AT&amp;T</p>');
  });
});

describe('textContent', () => {
  it('reports what a reader would see', () => {
    expect(textContent(renderPreview('One <b>two</b>.\n\nThree.'))).toBe('One two.\nThree.\n');
  });
});

describe('robustness', () => {
  it('never emits a tag outside the whitelist', () => {
    const nasty = [
      '<script>alert(1)</script>',
      '<img src=x onerror=alert(1)>',
      '<iframe src="https://evil.test"></iframe>',
      '<svg><use href="#x"/></svg>',
      '<b><i>unbalanced</b></i>',
      '<<b>>weird<</b>>',
    ].join('\n\n');
    const out = html(nasty);
    for (const tag of ['script', 'img', 'iframe', 'svg', 'use']) {
      expect(out).not.toContain(`<${tag}`);
    }
  });

  it('handles deep nesting without blowing the stack', () => {
    const depth = 200;
    const source = '<b>'.repeat(depth) + 'x' + '</b>'.repeat(depth);
    expect(() => html(source)).not.toThrow();
  });
});
