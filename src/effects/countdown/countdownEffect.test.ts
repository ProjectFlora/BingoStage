import { describe, expect, it } from 'vitest';
import { en } from '../../i18n/messages/en';
import type { EffectInstance, EffectResult } from '../types';
import {
  COUNTDOWN_DIGITS,
  COUNTDOWN_LEAD_IN_MS,
  COUNTDOWN_RESULT_ANIM_MS,
  COUNTDOWN_RESULT_AT_MS,
  COUNTDOWN_SETTLE_MS,
  COUNTDOWN_STEP_MS,
  createCountdownEffect,
  countdownEffect,
  STOP_SOUNDS,
} from './countdownEffect';

/** Just the parts of an element the effect uses, so the tests need no DOM. */
class FakeElement {
  className = '';
  textContent: string | null = '';
  hidden = false;
  parent: FakeElement | null = null;
  readonly children: FakeElement[] = [];
  readonly attributes = new Map<string, string>();
  readonly styles = new Map<string, string>();
  readonly style = {
    setProperty: (name: string, value: string) => this.styles.set(name, value),
  };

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

interface SetupOptions {
  readonly reducedMotion?: boolean;
}

function setup(options: SetupOptions = {}) {
  const timers = fakeTimers();
  const container = new FakeDocument().createElement('div');
  const effect = createCountdownEffect(timers.deps).create({
    container: container as unknown as HTMLElement,
    messages: en,
    reducedMotion: options.reducedMotion ?? false,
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

const normal = (number: number, label: string | null): EffectResult => ({
  number,
  label,
  reason: 'normal',
});

const digitOf = (container: FakeElement) => container.find('countdown-digit');
const shownOf = (container: FakeElement) => container.find('countdown-result');
const displayOf = (container: FakeElement) => container.find('countdown-display');
const mirrorOf = (container: FakeElement) => container.find('countdown-mirror');
const ringsOf = (container: FakeElement) => container.findAll('countdown-ring');

describe('countdownEffect', () => {
  it('is the DOM effect with id "countdown", timed beeps, and a reveal chime', () => {
    expect(countdownEffect.id).toBe('countdown');
    expect(countdownEffect.rendering).toBe('dom');
    expect(countdownEffect.sounds).toEqual({ stop: STOP_SOUNDS, reveal: 'chime' });
  });
});

describe('the stop sound schedule', () => {
  it('beeps once per digit and sounds the high tone at the result', () => {
    expect(STOP_SOUNDS.map(({ sound }) => sound)).toEqual(['beep', 'beep', 'beep', 'beep-high']);
    expect(STOP_SOUNDS.map(({ atMs }) => atMs)).toEqual([
      COUNTDOWN_LEAD_IN_MS,
      COUNTDOWN_LEAD_IN_MS + COUNTDOWN_STEP_MS,
      COUNTDOWN_LEAD_IN_MS + 2 * COUNTDOWN_STEP_MS,
      COUNTDOWN_RESULT_AT_MS,
    ]);
  });

  it('keeps every time greater than zero, so an instant result never hears a late beep', () => {
    for (const { atMs } of STOP_SOUNDS) {
      expect(atMs).toBeGreaterThan(0);
    }
    // Every beat lands before the settle, so nothing is left when the result shows at once.
    expect(COUNTDOWN_RESULT_AT_MS).toBeLessThan(COUNTDOWN_SETTLE_MS);
  });

  it('places the result about three seconds after the stop request', () => {
    expect(COUNTDOWN_RESULT_AT_MS).toBe(3150);
    expect(COUNTDOWN_SETTLE_MS).toBe(COUNTDOWN_RESULT_AT_MS + COUNTDOWN_RESULT_ANIM_MS);
  });
});

describe('the landing', () => {
  it('shows the READY? pulse while the draw waits', () => {
    const { container, effect } = setup();
    effect.start();
    const stage = container.find('countdown-stage');
    expect(stage.attributes.get('role')).toBe('img');
    expect(stage.attributes.get('aria-label')).toBe(en.effectDrawing);
    expect(container.find('countdown-ready').textContent).toBe(en.effectCountdownReady);
    expect(displayOf(container).hidden).toBe(true);
    expect(shownOf(container).hidden).toBe(true);
  });

  it('lands exactly on the result: the digits, then the number and label', async () => {
    const { timers, container, effect } = setup();
    effect.start();
    const state = stop(effect, normal(47, 'G'));

    // The first digit appears after the lead-in, each one a second later, with its ring ping.
    timers.advance(COUNTDOWN_LEAD_IN_MS);
    expect(digitOf(container).textContent).toBe('3');
    expect(ringsOf(container)[0]?.hidden).toBe(false);
    expect(ringsOf(container)[0]?.className).toContain('countdown-ring--ping');
    timers.advance(COUNTDOWN_STEP_MS);
    expect(digitOf(container).textContent).toBe('2');
    expect(ringsOf(container)[1]?.hidden).toBe(false);
    timers.advance(COUNTDOWN_STEP_MS);
    expect(digitOf(container).textContent).toBe('1');
    expect(ringsOf(container)[2]?.hidden).toBe(false);
    expect(state.settled).toBe(false);

    // The result appears one step after the last digit, and settles after the scale-in.
    timers.advance(COUNTDOWN_RESULT_AT_MS - COUNTDOWN_LEAD_IN_MS - 2 * COUNTDOWN_STEP_MS);
    expect(displayOf(container).hidden).toBe(true);
    expect(shownOf(container).hidden).toBe(false);
    expect(shownOf(container).className).toContain('countdown-result--landing');
    expect(shownOf(container).styles.get('--countdown-result-ms')).toBe(
      `${COUNTDOWN_RESULT_ANIM_MS}ms`,
    );
    expect(container.find('countdown-number').textContent).toBe('47');
    expect(container.find('countdown-label').textContent).toBe('G');
    expect(container.find('countdown-label').hidden).toBe(false);
    expect(state.settled).toBe(false);

    timers.advance(COUNTDOWN_RESULT_ANIM_MS);
    await flush();
    expect(state.settled).toBe(true);
    expect(timers.pending).toBe(0);
    // The complete result is announced as one update, once.
    expect(mirrorOf(container).textContent).toBe('G 47');
  });

  it('settles on the static result, so showing the slot again replays nothing', async () => {
    const { timers, container, effect } = setup();
    effect.start();
    stop(effect, normal(47, 'G'));

    timers.advance(COUNTDOWN_SETTLE_MS);
    await flush();
    // The scale-in class is gone at the settle and the base result is the final
    // visible state, so a display-mode switch cannot replay it (#106).
    expect(shownOf(container).className).toBe('countdown-result');
  });

  it('shows the countdown digits in order, one per second', () => {
    expect(COUNTDOWN_DIGITS).toEqual(['3', '2', '1']);
  });

  it('hides the label badge and announces the number alone when the label is null', async () => {
    const { timers, container, effect } = setup();
    effect.start();
    const state = stop(effect, normal(7, null));
    timers.advance(COUNTDOWN_SETTLE_MS);
    await flush();
    expect(state.settled).toBe(true);
    expect(container.find('countdown-label').hidden).toBe(true);
    expect(container.find('countdown-label').textContent).toBe('');
    expect(container.find('countdown-number').textContent).toBe('7');
    expect(mirrorOf(container).textContent).toBe('7');
  });

  it('sizes the number from its digit count, so a long number still fits', () => {
    const { timers, container, effect } = setup();
    effect.start();
    stop(effect, normal(1234, 'B'));
    timers.advance(COUNTDOWN_SETTLE_MS);
    expect(container.find('countdown-number').textContent).toBe('1234');
    expect(container.find('countdown-number').styles.get('--countdown-digits')).toBe('4');
  });

  it('stops announcing "Drawing…" and hands over to the mirror at the stop', () => {
    const { timers, container, effect } = setup();
    effect.start();
    const stage = container.find('countdown-stage');
    stop(effect, normal(47, 'G'));
    expect(stage.attributes.get('aria-hidden')).toBe('true');
    expect(stage.hidden).toBe(true);
    expect(mirrorOf(container).textContent).toBe('');
    timers.advance(COUNTDOWN_SETTLE_MS);
    expect(mirrorOf(container).textContent).toBe('G 47');
  });
});

describe('reduced motion', () => {
  it('shows the result at once, resolves at once, and schedules nothing', async () => {
    const { timers, container, effect } = setup({ reducedMotion: true });
    effect.start();
    expect(container.find('countdown').className).toContain('countdown--reduced');
    const state = stop(effect, normal(47, 'G'));
    await flush();
    expect(state.settled).toBe(true);
    expect(timers.pending).toBe(0);
    expect(displayOf(container).hidden).toBe(true);
    expect(shownOf(container).hidden).toBe(false);
    expect(container.find('countdown-number').textContent).toBe('47');
    expect(mirrorOf(container).textContent).toBe('G 47');
  });
});

describe('dispose', () => {
  it('during the suspense removes everything and stops nothing is pending', () => {
    const { timers, container, effect } = setup();
    effect.start();
    expect(container.children).toHaveLength(1);
    effect.dispose();
    expect(container.children).toHaveLength(0);
    expect(timers.pending).toBe(0);
  });

  it('during the countdown resolves a pending stop and clears the timers', async () => {
    const { timers, container, effect } = setup();
    effect.start();
    const state = stop(effect, normal(47, 'G'));
    timers.advance(COUNTDOWN_LEAD_IN_MS);
    expect(digitOf(container).textContent).toBe('3');
    effect.dispose();
    await flush();
    expect(state.settled).toBe(true);
    expect(container.children).toHaveLength(0);
    expect(timers.pending).toBe(0);
  });

  it('after the settle does nothing and does not throw', async () => {
    const { timers, container, effect } = setup();
    effect.start();
    stop(effect, normal(47, 'G'));
    timers.advance(COUNTDOWN_SETTLE_MS);
    await flush();
    expect(() => effect.dispose()).not.toThrow();
    expect(container.children).toHaveLength(0);
  });
});
