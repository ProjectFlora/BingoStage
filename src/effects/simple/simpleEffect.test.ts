import { describe, expect, it } from 'vitest';
import { en } from '../../i18n/messages/en';
import type { EffectInstance, EffectResult } from '../types';
import { createSimpleEffect, SIMPLE_LAND_MS, simpleEffect } from './simpleEffect';

/** Just the parts of an element the effect uses, so the tests need no DOM. */
class FakeElement {
  className = '';
  textContent: string | null = '';
  hidden = false;
  parent: FakeElement | null = null;
  readonly children: FakeElement[] = [];
  readonly attributes = new Map<string, string>();
  readonly styles = new Map<string, string>();
  readonly style = { setProperty: (name: string, value: string) => this.styles.set(name, value) };

  constructor(
    readonly ownerDocument: FakeDocument,
    readonly tagName: string,
  ) {}

  append(child: FakeElement): void {
    child.parent = this;
    this.children.push(child);
  }

  remove(): void {
    const siblings = this.parent?.children;
    siblings?.splice(siblings.indexOf(this), 1);
    this.parent = null;
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
  }

  find(className: string): FakeElement {
    const found = this.findAll(className)[0];
    if (found === undefined) {
      throw new Error(`no .${className}`);
    }
    return found;
  }

  findAll(className: string): FakeElement[] {
    return this.children.flatMap((child) => [
      ...(child.className.split(' ').includes(className) ? [child] : []),
      ...child.findAll(className),
    ]);
  }
}

class FakeDocument {
  createElement(tagName: string): FakeElement {
    return new FakeElement(this, tagName);
  }
}

/** Timers that run only when the test advances them. */
function fakeTimers() {
  let now = 0;
  let nextId = 1;
  const pending = new Map<number, { at: number; callback: () => void }>();
  return {
    deps: {
      setTimeout: (callback: () => void, ms: number) => {
        const id = nextId++;
        pending.set(id, { at: now + ms, callback });
        return id;
      },
      clearTimeout: (id: unknown) => {
        pending.delete(id as number);
      },
    },
    get pending() {
      return pending.size;
    },
    advance(ms: number) {
      now += ms;
      for (const [id, timer] of [...pending]) {
        if (timer.at <= now) {
          pending.delete(id);
          timer.callback();
        }
      }
    },
  };
}

/** Lets promise callbacks run. */
const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

const G47: EffectResult = { number: 47, label: 'G', reason: 'normal' };

function setup(reducedMotion = false) {
  const timers = fakeTimers();
  const container = new FakeDocument().createElement('div');
  const effect = createSimpleEffect(timers.deps).create({
    container: container as unknown as HTMLElement,
    messages: en,
    reducedMotion,
  });
  return { timers, container, effect };
}

/** Requests a stop and records when it settles. */
function stop(effect: EffectInstance, result: EffectResult) {
  const state = { settled: false };
  void effect.requestStop(result).then(() => {
    state.settled = true;
  });
  return state;
}

describe('simpleEffect', () => {
  it('is the DOM effect with id "simple" and a chime on reveal', () => {
    expect(simpleEffect.id).toBe('simple');
    expect(simpleEffect.rendering).toBe('dom');
    expect(simpleEffect.sounds).toEqual({ reveal: 'chime' });
  });

  it('adds nothing to the container before start()', () => {
    const { container } = setup();
    expect(container.children).toHaveLength(0);
  });

  it('shows three labelled dots on start(), and no result', () => {
    const { container, effect } = setup();
    effect.start();

    expect(container.children).toHaveLength(1);
    const dots = container.find('simple-dots');
    expect(dots.findAll('simple-dot')).toHaveLength(3);
    expect(dots.attributes.get('aria-label')).toBe(en.effectDrawing);
    expect(container.find('simple-result').hidden).toBe(true);
    expect(container.find('simple').className).not.toContain('simple--reduced');
  });

  it('lands on exactly the result and settles when the landing motion ends', async () => {
    const { timers, container, effect } = setup();
    effect.start();
    const state = stop(effect, G47);

    const result = container.find('simple-result');
    expect(result.hidden).toBe(false);
    expect(result.className).toContain('simple-result--landing');
    expect(result.styles.get('--simple-land-ms')).toBe(`${SIMPLE_LAND_MS}ms`);
    expect(container.find('simple-number').textContent).toBe('47');
    expect(container.find('simple-label').textContent).toBe('G');
    expect(container.find('simple-label').hidden).toBe(false);
    expect(container.find('simple-dots').hidden).toBe(true);

    timers.advance(SIMPLE_LAND_MS - 1);
    await flush();
    expect(state.settled).toBe(false);

    timers.advance(1);
    await flush();
    expect(state.settled).toBe(true);
    expect(container.find('simple-number').textContent).toBe('47');
  });

  it('settles on the static result, so showing the slot again replays nothing', async () => {
    const { timers, container, effect } = setup();
    effect.start();
    stop(effect, G47);
    expect(container.find('simple-result').className).toContain('simple-result--landing');

    timers.advance(SIMPLE_LAND_MS);
    await flush();
    // The landing animation is gone at the settle and the base result is the
    // final visible state, so a display-mode switch cannot replay it (#106).
    expect(container.find('simple-result').className).toBe('simple-result');
  });

  it('hides the label badge when the result has no label', () => {
    const { container, effect } = setup();
    effect.start();
    stop(effect, { number: 100, label: null, reason: 'milestone' });

    expect(container.find('simple-number').textContent).toBe('100');
    expect(container.find('simple-label').hidden).toBe(true);
    expect(container.find('simple-label').textContent).toBe('');
  });

  it('passes the digit count to the CSS, so long numbers are sized to fit the slot', () => {
    for (const [value, digits] of [
      [7, '1'],
      [47, '2'],
      [100, '3'],
      [2000, '4'],
    ] as const) {
      const { container, effect } = setup(true);
      effect.start();
      stop(effect, { number: value, label: null, reason: 'normal' });
      expect(container.find('simple-number').styles.get('--simple-digits')).toBe(digits);
    }
  });

  it('with reduced motion, keeps the dots still and shows the result at once', async () => {
    const { timers, container, effect } = setup(true);
    effect.start();
    expect(container.find('simple').className).toContain('simple--reduced');

    const state = stop(effect, G47);
    await flush();

    expect(state.settled).toBe(true);
    expect(timers.pending).toBe(0);
    expect(container.find('simple-result').className).not.toContain('simple-result--landing');
    expect(container.find('simple-number').textContent).toBe('47');
  });

  describe('dispose()', () => {
    it('is safe before start()', () => {
      const { container, effect } = setup();
      expect(() => effect.dispose()).not.toThrow();
      expect(container.children).toHaveLength(0);
    });

    it('empties the container during the suspense loop', () => {
      const { container, effect } = setup();
      effect.start();
      effect.dispose();
      expect(container.children).toHaveLength(0);
    });

    it('stops the landing at once: clears the timer and settles the stop', async () => {
      const { timers, container, effect } = setup();
      effect.start();
      const state = stop(effect, G47);

      effect.dispose();
      await flush();

      expect(container.children).toHaveLength(0);
      expect(timers.pending).toBe(0);
      expect(state.settled).toBe(true);
    });

    it('empties the container after settling, and can be called twice', async () => {
      const { timers, container, effect } = setup();
      effect.start();
      stop(effect, G47);
      timers.advance(SIMPLE_LAND_MS);
      await flush();

      effect.dispose();
      expect(() => effect.dispose()).not.toThrow();
      expect(container.children).toHaveLength(0);
    });
  });
});
