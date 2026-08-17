/**
 * Runs the surface registry against real Letterboxd HTML.
 *
 * The fixture is a verbatim capture, not a hand-written approximation — a
 * hand-written fixture only ever proves that our selectors match our own idea of
 * the page, which is exactly the assumption that broke the previous generation
 * of these extensions.
 *
 * @vitest-environment jsdom
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';

import {
  GENERIC_SURFACE,
  probeSurfaces,
  resolveSurface,
  SURFACES,
  toolbarAnchor,
} from '../../src/surfaces/registry';

// Resolved from the project root: under the jsdom environment `import.meta.url`
// is an http: URL, not a file: one.
const fixture = readFileSync(
  resolve(process.cwd(), 'tests/fixtures/letterboxd/review-modal.html'),
  'utf8',
);

beforeEach(() => {
  document.body.innerHTML = fixture;
});

describe('the review composer in real Letterboxd markup', () => {
  it('is found by the registry', () => {
    const field = document.querySelector('textarea');
    expect(field).not.toBeNull();
    const resolved = resolveSurface(field as Element);
    expect(resolved?.descriptor.id).toBe('review');
  });

  it('is found by the most durable selector, not a fragile one', () => {
    const field = document.querySelector('textarea') as HTMLTextAreaElement;
    // `name="review"` is a server-side form contract; the id and classes are
    // presentation and can churn.
    expect(resolveSurface(field)?.matchedSelector).toBe('textarea[name="review"]');
  });

  it('is not reached through the generic fallback', () => {
    const field = document.querySelector('textarea') as HTMLTextAreaElement;
    expect(resolveSurface(field)?.viaFallback).toBe(false);
  });

  it('has somewhere to mount a toolbar', () => {
    const field = document.querySelector('textarea') as HTMLTextAreaElement;
    const anchor = toolbarAnchor(field);
    expect(anchor).not.toBeNull();
    expect(anchor?.parent.contains(field)).toBe(true);
  });
});

describe('resilience to Letterboxd changing things', () => {
  it('still resolves when the id is renamed', () => {
    const field = document.querySelector('textarea') as HTMLTextAreaElement;
    field.id = 'something-else-entirely';
    expect(resolveSurface(field)?.descriptor.id).toBe('review');
  });

  it('still resolves when every class is stripped', () => {
    const field = document.querySelector('textarea') as HTMLTextAreaElement;
    field.className = '';
    field.closest('.js-reviewfields')?.setAttribute('class', 'redesigned');
    expect(resolveSurface(field)?.descriptor.id).toBe('review');
  });

  it('still resolves when the name changes but the form is recognisable', () => {
    const field = document.querySelector('textarea') as HTMLTextAreaElement;
    field.name = 'reviewBody';
    field.id = '';
    field.className = '';
    // `form.js-diary-entry-form textarea` is the last ranked selector and still
    // catches it — the ranking is doing its job.
    expect(resolveSurface(field)?.descriptor.id).toBe('review');
  });

  it('falls back to a generic toolbar when a redesign invalidates every selector', () => {
    const field = document.querySelector('textarea') as HTMLTextAreaElement;
    field.name = 'reviewBody';
    field.id = '';
    field.className = '';
    field.closest('form')?.setAttribute('class', 'composer-v3');
    field.closest('.js-reviewfields')?.setAttribute('class', 'composer-v3-body');

    const resolved = resolveSurface(field);
    expect(resolved?.descriptor).toBe(GENERIC_SURFACE);
    expect(resolved?.viaFallback).toBe(true);
  });

  it('gives up on fields that are clearly not composers', () => {
    document.body.innerHTML = '<textarea name="csrfPayload"></textarea>';
    expect(resolveSurface(document.querySelector('textarea') as Element)).toBeNull();
  });

  it('leaves read-only and disabled fields alone', () => {
    const field = document.querySelector('textarea') as HTMLTextAreaElement;
    field.readOnly = true;
    expect(resolveSurface(field)).toBeNull();
    field.readOnly = false;
    field.disabled = true;
    expect(resolveSurface(field)).toBeNull();
  });

  it('ignores inputs that are not textareas', () => {
    expect(resolveSurface(document.querySelector('#frm-tags') as Element)).toBeNull();
  });
});

describe('drift probe', () => {
  it('reports the review surface as resolved against real markup', () => {
    const review = probeSurfaces(document).find((p) => p.id === 'review');
    expect(review?.resolvedBy).toBe('textarea[name="review"]');
    expect(review?.count).toBeGreaterThan(0);
  });

  it('reports one row per registered surface', () => {
    expect(probeSurfaces(document)).toHaveLength(SURFACES.length);
  });

  it('reports unresolved surfaces rather than pretending they matched', () => {
    const comment = probeSurfaces(document).find((p) => p.id === 'comment');
    expect(comment?.resolvedBy).toBeNull();
    expect(comment?.count).toBe(0);
  });
});

describe('registry hygiene', () => {
  it('has no duplicate surface ids', () => {
    const ids = SURFACES.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('uses only selectors the browser can parse', () => {
    for (const descriptor of [...SURFACES, GENERIC_SURFACE]) {
      for (const selector of descriptor.match) {
        expect(() => document.querySelector(selector)).not.toThrow();
      }
    }
  });

  it('documents why every unverified surface is unverified', () => {
    for (const descriptor of SURFACES) {
      if (!descriptor.verified) expect(descriptor.note).toBeTruthy();
    }
  });
});
