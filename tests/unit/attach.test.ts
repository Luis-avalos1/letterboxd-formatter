/**
 * The attach engine's decisions, with visibility under the test's control.
 *
 * A real `IntersectionObserver` cannot be driven from a test — the whole point
 * of it is that the browser decides when to fire. Substituting one that reports
 * whatever it is currently observing, on demand, makes the engine's actual
 * decisions ("is this field being watched at all?") observable, which is where
 * its bugs live. It also models the property that matters here: an observer only
 * reports targets it is *still* observing, so a field the engine has stopped
 * watching is a field that can never come back on its own.
 *
 * @vitest-environment jsdom
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DEFAULT_SETTINGS, type Settings } from '../../src/core/settings';
import { startAttachEngine, type AttachEngine } from '../../src/surfaces/attach';

const fixture = readFileSync(
  resolve(process.cwd(), 'tests/fixtures/letterboxd/member-review-modal.html'),
  'utf8',
);

class FakeIntersectionObserver {
  static instances: FakeIntersectionObserver[] = [];

  readonly observed = new Set<Element>();

  constructor(private readonly callback: IntersectionObserverCallback) {
    FakeIntersectionObserver.instances.push(this);
  }

  observe(target: Element): void {
    this.observed.add(target);
  }

  unobserve(target: Element): void {
    this.observed.delete(target);
  }

  disconnect(): void {
    this.observed.clear();
  }

  takeRecords(): IntersectionObserverEntry[] {
    return [];
  }

  /**
   * Reports every target currently under observation as on screen.
   *
   * In a real browser `observe()` always delivers an initial record, so
   * re-observing a field that is already visible is enough to hear about it
   * again. Calling this after a change is the test's stand-in for that.
   */
  show(): void {
    const entries = [...this.observed].map((target) => ({ target, isIntersecting: true }));
    this.callback(
      entries as unknown as IntersectionObserverEntry[],
      this as unknown as IntersectionObserver,
    );
  }
}

const enabled = (value: boolean): Settings => ({ ...DEFAULT_SETTINGS, enabled: value });

let engine: AttachEngine | null = null;

const observer = (): FakeIntersectionObserver => {
  const instance = FakeIntersectionObserver.instances.at(-1);
  if (instance === undefined) throw new Error('the engine created no IntersectionObserver');
  return instance;
};

beforeEach(() => {
  FakeIntersectionObserver.instances = [];
  vi.stubGlobal('IntersectionObserver', FakeIntersectionObserver);
  document.body.innerHTML = fixture;
});

afterEach(() => {
  engine?.stop();
  engine = null;
  vi.unstubAllGlobals();
});

describe('attaching on visibility', () => {
  it('builds nothing for a composer that is never shown', () => {
    engine = startAttachEngine(enabled(true));
    expect(engine.count()).toBe(0);
  });

  it('builds a toolbar once the composer is on screen', () => {
    engine = startAttachEngine(enabled(true));
    observer().show();

    expect(engine.count()).toBe(1);
    expect(document.querySelectorAll('boxd-format-toolbar')).toHaveLength(1);
  });

  it('builds one toolbar per composer, not one per notification', () => {
    engine = startAttachEngine(enabled(true));
    observer().show();
    observer().show();

    expect(engine.count()).toBe(1);
  });
});

/**
 * The master switch has to be reversible.
 *
 * Both of these failed before the fix that accompanies them, and both failed the
 * same way: the engine kept a field in its `pending` set after it had stopped
 * observing it, and `consider` refuses to re-observe anything it believes is
 * already pending. The field became permanently invisible to the engine, so the
 * toolbar stayed gone until the page was reloaded — indistinguishable, to
 * someone looking at a browser, from the extension being broken on that page.
 */
describe('turning the extension off and on again', () => {
  it('brings the toolbar back for a composer that is still on screen', () => {
    engine = startAttachEngine(enabled(true));
    observer().show();
    expect(engine.count()).toBe(1);

    engine.update(enabled(false));
    expect(engine.count()).toBe(0);
    expect(document.querySelectorAll('boxd-format-toolbar')).toHaveLength(0);

    engine.update(enabled(true));
    observer().show();

    expect(engine.count()).toBe(1);
    expect(document.querySelectorAll('boxd-format-toolbar')).toHaveLength(1);
  });

  it('picks up a composer that became visible while it was switched off', () => {
    engine = startAttachEngine(enabled(false));
    // Declined, and no longer watched: the engine must not conclude it is still
    // waiting to hear about this field.
    observer().show();
    expect(engine.count()).toBe(0);

    engine.update(enabled(true));
    observer().show();

    expect(engine.count()).toBe(1);
  });
});

/**
 * The `focusin` backstop, tested where it is actually reachable.
 *
 * It exists for the case where the observer never reports a field at all, which
 * is precisely the case a browser test cannot construct: there is no way to
 * suppress a real `IntersectionObserver` from inside the page, so any toolbar
 * that appeared there might be the observer's rather than the backstop's. Here
 * the observer is ours and stays silent unless told otherwise.
 */
describe('the focus backstop', () => {
  it('attaches to a field that the observer never reports', () => {
    engine = startAttachEngine(enabled(true));
    const field = document.querySelector('textarea[name="review"]') as HTMLTextAreaElement;

    // Note the absence of `observer().show()`.
    expect(engine.count()).toBe(0);

    field.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));

    expect(engine.count()).toBe(1);
    expect(document.querySelectorAll('boxd-format-toolbar')).toHaveLength(1);
  });

  it('does not build a second toolbar when the observer then reports it', () => {
    engine = startAttachEngine(enabled(true));
    const field = document.querySelector('textarea[name="review"]') as HTMLTextAreaElement;

    field.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    observer().show();

    expect(engine.count()).toBe(1);
  });
});

describe('teardown', () => {
  it('removes every toolbar it built', () => {
    engine = startAttachEngine(enabled(true));
    observer().show();
    expect(document.querySelectorAll('boxd-format-toolbar')).toHaveLength(1);

    engine.stop();
    engine = null;

    expect(document.querySelectorAll('boxd-format-toolbar')).toHaveLength(0);
    expect(document.querySelectorAll('boxd-format-panels')).toHaveLength(0);
  });
});
