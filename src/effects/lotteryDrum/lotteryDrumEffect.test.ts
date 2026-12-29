import { describe, expect, it } from 'vitest';
import { en } from '../../i18n/messages/en';
import type { EffectInstance, EffectResult } from '../types';
import {
  createLotteryDrumEffect,
  LOTTERY_DRUM_STOP_MS,
  lotteryDrumEffect,
} from './lotteryDrumEffect';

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

/** Timers and a clock that run only when the test advances them. */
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
      now: () => now,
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
  const effect = createLotteryDrumEffect(timers.deps).create({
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

describe('lotteryDrumEffect', () => {
  it('is the DOM effect with id "lottery-drum" and the three shared sound cues', () => {
    expect(lotteryDrumEffect.id).toBe('lottery-drum');
    expect(lotteryDrumEffect.rendering).toBe('dom');
    expect(lotteryDrumEffect.sounds).toEqual({
      loop: 'drum-roll',
      stop: 'stop',
      reveal: 'chime',
    });
  });

  it('adds nothing to the container before start()', () => {
    const { container } = setup();
    expect(container.children).toHaveLength(0);
  });

  it('shows the labelled drum and no result on start()', () => {
    const { container, effect } = setup();
    effect.start();

    expect(container.children).toHaveLength(1);
    const stage = container.find('lottery-drum-stage');
    expect(stage.attributes.get('role')).toBe('img');
    expect(stage.attributes.get('aria-label')).toBe(en.effectDrawing);
    expect(stage.findAll('lottery-drum-bead')).toHaveLength(3);
    expect(stage.findAll('lottery-drum-shell')).toHaveLength(1);
    expect(container.find('lottery-drum-ball')).toBeDefined();
    expect(container.find('lottery-drum-result').hidden).toBe(true);
    expect(container.find('lottery-drum').className).not.toContain('lottery-drum--stopping');
    expect(container.find('lottery-drum').className).not.toContain('lottery-drum--reduced');
  });

  it('lands on exactly the result and settles when the stop sequence ends', async () => {
    const { timers, container, effect } = setup();
    effect.start();
    // Spin for five seconds first: 5000ms mod the 1600ms period is 200ms, a quarter turn.
    timers.advance(5000);
    const state = stop(effect, G47);

    const result = container.find('lottery-drum-result');
    expect(result.hidden).toBe(false);
    expect(result.className).toContain('lottery-drum-result--landing');
    expect(container.find('lottery-drum-number').textContent).toBe('47');
    expect(container.find('lottery-drum-label').textContent).toBe('G');
    expect(container.find('lottery-drum-label').hidden).toBe(false);
    expect(container.find('lottery-drum').className).toContain('lottery-drum--stopping');

    // The deceleration continues the spin from its exact angle: 200ms of 1600ms is 45 degrees.
    const root = container.find('lottery-drum');
    expect(root.styles.get('--lottery-drum-angle')).toBe('45.0deg');
    // The phase timings handed to the CSS come from the effect's constants.
    expect(root.styles.get('--lottery-drum-slow-ms')).toBe('900ms');
    expect(root.styles.get('--lottery-drum-ball-delay-ms')).toBe('400ms');
    expect(root.styles.get('--lottery-drum-ball-ms')).toBe('800ms');
    expect(root.styles.get('--lottery-drum-result-delay-ms')).toBe('1200ms');
    expect(root.styles.get('--lottery-drum-result-ms')).toBe('600ms');

    timers.advance(LOTTERY_DRUM_STOP_MS - 1);
    await flush();
    expect(state.settled).toBe(false);

    timers.advance(1);
    await flush();
    expect(state.settled).toBe(true);
    expect(container.find('lottery-drum-number').textContent).toBe('47');
  });

  it('settles on the static settled state, so showing the slot again replays nothing', async () => {
    const { timers, container, effect } = setup();
    effect.start();
    stop(effect, G47);

    timers.advance(LOTTERY_DRUM_STOP_MS);
    await flush();
    // The stage and the ball have faded out and left the rendering, and the
    // result rests without its landing class: no animation is left for a
    // display-mode switch to replay (#106).
    expect(container.find('lottery-drum').className).toBe('lottery-drum lottery-drum--settled');
    expect(container.find('lottery-drum-result').className).toBe('lottery-drum-result');
  });

  it('hides the label badge when the result has no label', () => {
    const { timers, container, effect } = setup();
    effect.start();
    stop(effect, { number: 100, label: null, reason: 'milestone' });

    expect(container.find('lottery-drum-number').textContent).toBe('100');
    expect(container.find('lottery-drum-label').hidden).toBe(true);
    expect(container.find('lottery-drum-label').textContent).toBe('');
    timers.advance(LOTTERY_DRUM_STOP_MS);
  });

  it('passes the digit count to the CSS, so long numbers are sized to fit the slot', () => {
    for (const [value, digits] of [
      [7, '1'],
      [47, '2'],
      [100, '3'],
      [2000, '4'],
    ] as const) {
      const { timers, container, effect } = setup(true);
      effect.start();
      stop(effect, { number: value, label: null, reason: 'normal' });
      expect(container.find('lottery-drum-number').styles.get('--lottery-drum-digits')).toBe(
        digits,
      );
      timers.advance(LOTTERY_DRUM_STOP_MS);
    }
  });

  it('with reduced motion, keeps the drum still and shows the result at once', async () => {
    const { timers, container, effect } = setup(true);
    effect.start();
    expect(container.find('lottery-drum').className).toContain('lottery-drum--reduced');

    const state = stop(effect, G47);
    await flush();

    expect(state.settled).toBe(true);
    expect(timers.pending).toBe(0);
    expect(container.find('lottery-drum-result').className).not.toContain(
      'lottery-drum-result--landing',
    );
    expect(container.find('lottery-drum-result').hidden).toBe(false);
    expect(container.find('lottery-drum-stage').hidden).toBe(true);
    expect(container.find('lottery-drum-number').textContent).toBe('47');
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

    it('stops the stop sequence at once: clears the timer and settles the stop', async () => {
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
      timers.advance(LOTTERY_DRUM_STOP_MS);
      await flush();

      effect.dispose();
      expect(() => effect.dispose()).not.toThrow();
      expect(container.children).toHaveLength(0);
    });
  });
});
