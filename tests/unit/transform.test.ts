import { describe, expect, it } from 'vitest';
import fc from 'fast-check';

import {
  activeFamilies,
  applyEdits,
  encodeHref,
  insertLink,
  mapPosition,
  toggleInline,
  toggleQuote,
  type TextState,
} from '../../src/core/markup/transform';

/**
 * Test helper mirroring what a real textarea does: apply the edits, then report
 * the resulting text with the selection marked by `|` (or `[...]` for a range).
 * Asserting on this string catches selection bugs that assertions on text alone
 * would sail straight past.
 */
function render(state: TextState, result: ReturnType<typeof toggleInline>): string {
  const text = applyEdits(state.text, result.edits);
  const { selectionStart: s, selectionEnd: e } = result;
  return s === e
    ? `${text.slice(0, s)}|${text.slice(s)}`
    : `${text.slice(0, s)}[${text.slice(s, e)}]${text.slice(e)}`;
}

/** Builds a TextState from a marked string: `hello [world]` or `hel|lo`. */
function state(marked: string): TextState {
  const range = marked.indexOf('[');
  if (range !== -1) {
    const close = marked.indexOf(']');
    const text = marked.slice(0, range) + marked.slice(range + 1, close) + marked.slice(close + 1);
    return { text, selectionStart: range, selectionEnd: close - 1 };
  }
  const caret = marked.indexOf('|');
  const text = marked.slice(0, caret) + marked.slice(caret + 1);
  return { text, selectionStart: caret, selectionEnd: caret };
}

describe('toggleInline — bold', () => {
  it('wraps a selection and keeps the text selected inside the tags', () => {
    const s = state('hello [world]');
    expect(render(s, toggleInline(s, 'bold'))).toBe('hello <b>[world]</b>');
  });

  it('expands a bare caret to the surrounding word', () => {
    const s = state('hello wo|rld');
    expect(render(s, toggleInline(s, 'bold'))).toBe('hello <b>[world]</b>');
  });

  it('unwraps when the selection is already bold', () => {
    const s = state('hello <b>[world]</b>');
    expect(render(s, toggleInline(s, 'bold'))).toBe('hello [world]');
  });

  it('unwraps <strong> even though it emits <b>', () => {
    const s = state('hello <strong>wo|rld</strong>');
    expect(render(s, toggleInline(s, 'bold'))).toBe('hello wo|rld');
  });

  it('pushes leading and trailing whitespace outside the tags', () => {
    const s = state('hello[ world ]and more');
    expect(render(s, toggleInline(s, 'bold'))).toBe('hello <b>[world]</b> and more');
  });

  it('emits an empty tag pair with the caret between them in blank space', () => {
    const s = state('a |  b');
    expect(render(s, toggleInline(s, 'bold'))).toBe('a <b>|</b>  b');
  });

  it('honours a tag style preference of <strong>', () => {
    const s = state('[x]');
    const result = toggleInline(s, 'bold', { bold: 'strong', italic: 'em' });
    expect(applyEdits(s.text, result.edits)).toBe('<strong>x</strong>');
  });

  it('produces minimal edits — two insertions, not a full rewrite', () => {
    const s = state('a very long review indeed [word] and much more text after it');
    const result = toggleInline(s, 'bold');
    expect(result.edits).toHaveLength(2);
    expect(result.edits.every((e) => e.start === e.end)).toBe(true);
  });

  it('unwrapping deletes only the two tags', () => {
    const s = state('<b>[word]</b>');
    const result = toggleInline(s, 'bold');
    expect(result.edits).toEqual([
      { start: 0, end: 3, insert: '' },
      { start: 7, end: 11, insert: '' },
    ]);
  });
});

describe('toggleInline — italic', () => {
  it('nests inside bold rather than fighting it', () => {
    const s = state('<b>hello [world]</b>');
    expect(render(s, toggleInline(s, 'italic'))).toBe('<b>hello <i>[world]</i></b>');
  });

  it('toggles off the innermost matching pair', () => {
    const s = state('<b><i>wo|rd</i></b>');
    expect(render(s, toggleInline(s, 'italic'))).toBe('<b>wo|rd</b>');
  });
});

describe('toggleQuote', () => {
  it('grows the selection to whole lines before wrapping', () => {
    const s = state('li|ne one\nline two');
    expect(render(s, toggleQuote(s))).toBe('<blockquote>[line one]</blockquote>\nline two');
  });

  it('wraps a multi-line selection in a single blockquote', () => {
    const s = state('[first\nsecond]');
    expect(applyEdits(s.text, toggleQuote(s).edits)).toBe('<blockquote>first\nsecond</blockquote>');
  });

  it('unwraps an existing blockquote', () => {
    const s = state('<blockquote>qu|oted</blockquote>');
    expect(render(s, toggleQuote(s))).toBe('qu|oted');
  });
});

describe('insertLink', () => {
  it('wraps the selection', () => {
    const s = state('see [this film]');
    const result = insertLink(s, { href: 'https://letterboxd.com/film/parasite-2019/' });
    expect(applyEdits(s.text, result.edits)).toBe(
      'see <a href="https://letterboxd.com/film/parasite-2019/">this film</a>',
    );
  });

  it('inserts a placeholder and selects it when there is no selection', () => {
    const s = state('see |');
    const result = insertLink(s, { href: 'https://example.com' });
    expect(render(s, result)).toBe('see <a href="https://example.com">[link text]</a>');
  });

  it('rewrites the href of a link the caret is already inside', () => {
    const s = state('<a href="https://old.example">te|xt</a>');
    const result = insertLink(s, { href: 'https://new.example' });
    expect(applyEdits(s.text, result.edits)).toBe('<a href="https://new.example">text</a>');
  });

  it('percent-encodes quotes so the attribute cannot be broken out of', () => {
    expect(encodeHref('https://x.test/?q="hi"')).toBe('https://x.test/?q=%22hi%22');
    expect(encodeHref('https://x.test/?q=“smart”')).toBe('https://x.test/?q=%22smart%22');
  });

  it('uses explicit link text when given, overriding the selection', () => {
    const s = state('[old]');
    const result = insertLink(s, { href: 'https://e.test', text: 'new' });
    expect(applyEdits(s.text, result.edits)).toBe('<a href="https://e.test">new</a>');
  });
});

describe('activeFamilies', () => {
  it('reports every family enclosing the caret', () => {
    const s = state('<b><i>wo|rd</i></b>');
    expect([...activeFamilies(s)].sort()).toEqual(['bold', 'italic']);
  });

  it('reports nothing outside any tag', () => {
    const s = state('<b>word</b> plai|n');
    expect([...activeFamilies(s)]).toEqual([]);
  });

  it('ignores tags Letterboxd does not know about', () => {
    const s = state('<marquee>wo|rd</marquee>');
    expect([...activeFamilies(s)]).toEqual([]);
  });
});

describe('invariants', () => {
  const anyText = fc.string({ maxLength: 120 });

  it('wrap then unwrap returns the original text and selection', () => {
    fc.assert(
      fc.property(anyText, fc.nat(), fc.nat(), (text, a, b) => {
        const start = Math.min(a % (text.length + 1), b % (text.length + 1));
        const end = Math.max(a % (text.length + 1), b % (text.length + 1));
        const original: TextState = { text, selectionStart: start, selectionEnd: end };

        const wrapped = toggleInline(original, 'bold');
        const wrappedState: TextState = {
          text: applyEdits(text, wrapped.edits),
          selectionStart: wrapped.selectionStart,
          selectionEnd: wrapped.selectionEnd,
        };

        const unwrapped = toggleInline(wrappedState, 'bold');
        expect(applyEdits(wrappedState.text, unwrapped.edits)).toBe(text);
      }),
      { numRuns: 400 },
    );
  });

  it('never produces a selection outside the resulting text', () => {
    fc.assert(
      fc.property(anyText, fc.nat(), (text, a) => {
        const at = a % (text.length + 1);
        const s: TextState = { text, selectionStart: at, selectionEnd: at };
        for (const result of [toggleInline(s, 'bold'), toggleInline(s, 'italic'), toggleQuote(s)]) {
          const out = applyEdits(text, result.edits);
          expect(result.selectionStart).toBeGreaterThanOrEqual(0);
          expect(result.selectionEnd).toBeLessThanOrEqual(out.length);
          expect(result.selectionStart).toBeLessThanOrEqual(result.selectionEnd);
        }
      }),
      { numRuns: 400 },
    );
  });

  it('mapPosition agrees with applyEdits about where text ended up', () => {
    fc.assert(
      fc.property(anyText, fc.nat(), (text, a) => {
        const at = a % (text.length + 1);
        const s: TextState = { text, selectionStart: at, selectionEnd: at };
        const result = toggleInline(s, 'bold');
        const out = applyEdits(text, result.edits);
        expect(mapPosition(text.length, result.edits)).toBe(out.length);
      }),
      { numRuns: 200 },
    );
  });
});
