/**
 * The stylesheet fallback.
 *
 * Issue #1 named constructable stylesheets as a suspect for a Firefox-only
 * failure, and noted that the `<style>` path beneath them had never run
 * anywhere. It had not — and it could not have: the fallback was only reachable
 * when *constructing* a sheet threw, so an engine that could construct one but
 * not adopt it took the exception all the way out of the `Composer` constructor,
 * where the attach engine reads it as "cannot attach to this composer" and
 * silently builds nothing.
 *
 * jsdom is exactly that engine, which is what makes these tests possible at all.
 *
 * @vitest-environment jsdom
 */

import { describe, expect, it } from 'vitest';

import { adoptStyles, TOOLBAR_CSS } from '../../src/ui/styles';

const shadowRoot = (): ShadowRoot => document.createElement('div').attachShadow({ mode: 'open' });

describe('applying the toolbar stylesheet', () => {
  it('never throws, whatever the engine supports', () => {
    expect(() => adoptStyles(shadowRoot())).not.toThrow();
  });

  it('falls back to a <style> element when the sheet cannot be adopted', () => {
    const root = shadowRoot();
    adoptStyles(root);

    const style = root.querySelector('style');
    expect(style).not.toBeNull();
    expect(style?.textContent).toBe(TOOLBAR_CSS);
  });

  it('uses adoptedStyleSheets when the engine supports it', () => {
    const root = shadowRoot();
    // Give the root the one thing jsdom is missing.
    const adopted: CSSStyleSheet[] = [];
    Object.defineProperty(root, 'adoptedStyleSheets', {
      configurable: true,
      get: () => adopted,
      set: (sheets: CSSStyleSheet[]) => void adopted.splice(0, adopted.length, ...sheets),
    });

    adoptStyles(root);

    expect(adopted.length).toBe(1);
    // The cheaper path was taken, so no element was needed.
    expect(root.querySelector('style')).toBeNull();
  });
});
