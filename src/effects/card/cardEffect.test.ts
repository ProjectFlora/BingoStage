import { describe, expect, it } from 'vitest';
import { en } from '../../i18n/messages/en';
import type { EffectInstance, EffectResult } from '../types';
import { createCardEffect, CARD_LAND_MS, CARD_RAMP_MS, cardEffect } from './cardEffect';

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
    transform: '',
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
  const effect = createCardEffect(timers.deps).create({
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

/** The trembling offsets of a card transform, as the effect writes them. */
function tremorOf(transform: string): { dx: number; dy: number; rotation: number } {
  const match = /translate\(([-\d.]+)%, ([-\d.]+)%\) rotate\(([-\d.]+)deg\)/.exec(transform);
  if (match === null) {
    throw new Error(`unexpected transform: ${transform}`);
  }
  return {
    dx: Number(match[1]),
    dy: Number(match[2]),
    rotation: Number(match[3]),
  };
}

describe('cardEffect', () => {
  it('is the DOM effect with id "card" and the heartbeat, flip, and chime cues', () => {
    expect(cardEffect.id).toBe('card');
    expect(cardEffect.rendering).toBe('dom');
    expect(cardEffect.sounds).toEqual({
      loop: 'heartbeat',
      stop: 'flip',
      reveal: 'chime',
    });
  });

  it('adds nothing to the container before start()', () => {
    const { container } = setup();
    expect(container.children).toHaveLength(0);
  });

  it('shows the labelled face-down card, the glow, and no result on start()', () => {
    const { container, effect } = setup();
    effect.start();

    expect(container.children).toHaveLength(1);
    const stage = container.find('card-flip-stage');
    expect(stage.attributes.get('role')).toBe('img');
    expect(stage.attributes.get('aria-label')).toBe(en.effectDrawing);
    expect(stage.find('card-flip-glow').attributes.get('aria-hidden')).toBe('true');
    expect(stage.findAll('card-flip-face')).toHaveLength(2);
    // The mirror region is rendered (the CSS clips it out of sight) and empty, so the result is
    // written into an active live region once the card lands.
    const shown = container.find('card-flip-shown');
    expect(shown.hidden).toBe(false);
    expect(shown.textContent).toBe('');
    // The suspense starts at intensity 0: the glow at its dimmest and no trembling yet.
    const root = container.find('card-flip');
    expect(root.styles.get('--card-flip-intensity')).toBe('0.000');
    expect(container.find('card-flip-card').style.transform).toBe(
      'translate(0.000%, 0.000%) rotate(0.000deg)',
    );
    expect(root.className).not.toContain('card-flip--stopping');
    expect(root.className).not.toContain('card-flip--reduced');
  });

  it('grows the suspense intensity with the wait and caps it, so a long wait looks right', () => {
    const { timers, container, effect } = setup();
    effect.start();
    const root = container.find('card-flip');

    timers.advance(CARD_RAMP_MS / 4);
    expect(root.styles.get('--card-flip-intensity')).toBe('0.250');

    timers.advance(CARD_RAMP_MS / 4);
    expect(root.styles.get('--card-flip-intensity')).toBe('0.500');

    timers.advance(CARD_RAMP_MS / 2);
    expect(root.styles.get('--card-flip-intensity')).toBe('1.000');

    // Past the cap the intensity stays at 1: the trembling and the glow do not grow on.
    timers.advance(4 * CARD_RAMP_MS);
    expect(root.styles.get('--card-flip-intensity')).toBe('1.000');
    expect(timers.pending).toBe(1); // the suspense tick keeps running
  });

  it('trembles within bounds that scale with the intensity', () => {
    const { timers, container, effect } = setup();
    effect.start();
    const card = container.find('card-flip-card');

    timers.advance(CARD_RAMP_MS / 2);
    const atHalf = tremorOf(card.style.transform);
    // The offsets are bounded by their amplitudes times the intensity (0.5 here).
    expect(Math.abs(atHalf.dx)).toBeLessThanOrEqual(1.6 * 0.5 + 1e-9);
    expect(Math.abs(atHalf.dy)).toBeLessThanOrEqual(1.1 * 0.5 + 1e-9);
    expect(Math.abs(atHalf.rotation)).toBeLessThanOrEqual(1.4 * 0.5 + 1e-9);
    expect(atHalf.dx === 0 && atHalf.dy === 0 && atHalf.rotation === 0).toBe(false);

    timers.advance(CARD_RAMP_MS);
    const atCap = tremorOf(card.style.transform);
    expect(Math.abs(atCap.dx)).toBeLessThanOrEqual(1.6 + 1e-9);
    expect(Math.abs(atCap.dy)).toBeLessThanOrEqual(1.1 + 1e-9);
    expect(Math.abs(atCap.rotation)).toBeLessThanOrEqual(1.4 + 1e-9);
  });

  it('lands on exactly the result and settles when the stop sequence ends', async () => {
    const { timers, container, effect } = setup();
    effect.start();
    timers.advance(1000);
    const intensityAtStop = container.find('card-flip').styles.get('--card-flip-intensity');
    const state = stop(effect, G47);

    const root = container.find('card-flip');
    expect(root.className).toContain('card-flip--stopping');
    expect(container.find('card-flip-number').textContent).toBe('47');
    expect(container.find('card-flip-label').textContent).toBe('G');
    expect(container.find('card-flip-label').hidden).toBe(false);
    // The mirror stays empty while the card turns: the result is announced only once the card has
    // landed. The stage stops announcing "Drawing…" at the stop.
    expect(container.find('card-flip-shown').textContent).toBe('');
    expect(container.find('card-flip-stage').attributes.get('aria-hidden')).toBe('true');
    // The trembling is cleared, and the glow fades from the intensity the stop froze.
    expect(container.find('card-flip-card').style.transform).toBe('');
    expect(intensityAtStop).toBe('0.083');
    // The phase timings handed to the CSS come from the effect's constants.
    expect(root.styles.get('--card-flip-lift-ms')).toBe('240ms');
    expect(root.styles.get('--card-flip-delay-ms')).toBe('120ms');
    expect(root.styles.get('--card-flip-turn-ms')).toBe('600ms');
    expect(root.styles.get('--card-flip-stop-ms')).toBe(`${CARD_LAND_MS}ms`);
    expect(root.styles.get('--card-flip-glow-fade-ms')).toBe('350ms');
    expect(container.find('card-flip-number').styles.get('--card-flip-digits')).toBe('2');

    // The tick is over: no more trembling or intensity updates while the card turns.
    timers.advance(CARD_LAND_MS - 1);
    await flush();
    expect(state.settled).toBe(false);
    expect(container.find('card-flip-card').style.transform).toBe('');
    expect(container.find('card-flip').styles.get('--card-flip-intensity')).toBe(intensityAtStop);

    timers.advance(1);
    await flush();
    expect(state.settled).toBe(true);
    expect(timers.pending).toBe(0);
    expect(container.find('card-flip-number').textContent).toBe('47');
    // The card has landed: the mirror now carries the complete result as a single update.
    expect(container.find('card-flip-shown').textContent).toBe('G 47');
  });

  it('settles on the static turned card, so showing the slot again replays nothing', async () => {
    const { timers, container, effect } = setup();
    effect.start();
    timers.advance(1000);
    stop(effect, G47);

    timers.advance(CARD_LAND_MS);
    await flush();
    // The stopping animations are replaced by static styles - the turned card
    // and the gone glow - so a display-mode switch cannot replay the turn from
    // the face-down side (#106).
    expect(container.find('card-flip').className).toBe('card-flip card-flip--settled');
  });

  it('hides the label badge when the result has no label', () => {
    const { timers, container, effect } = setup();
    effect.start();
    stop(effect, { number: 100, label: null, reason: 'milestone' });

    expect(container.find('card-flip-number').textContent).toBe('100');
    expect(container.find('card-flip-label').hidden).toBe(true);
    expect(container.find('card-flip-label').textContent).toBe('');
    timers.advance(CARD_LAND_MS);
    // The announcement carries the number alone when the result has no label.
    expect(container.find('card-flip-shown').textContent).toBe('100');
  });

  it('passes the digit count to the CSS, so long numbers are sized to fit the card', () => {
    for (const [value, digits] of [
      [7, '1'],
      [47, '2'],
      [75, '2'],
      [2000, '4'],
    ] as const) {
      const { timers, container, effect } = setup(true);
      effect.start();
      stop(effect, { number: value, label: null, reason: 'normal' });
      expect(container.find('card-flip-number').styles.get('--card-flip-digits')).toBe(digits);
      timers.advance(CARD_LAND_MS);
    }
  });

  it('with reduced motion, keeps the card still and shows the result at once', async () => {
    const { timers, container, effect } = setup(true);
    effect.start();
    expect(container.find('card-flip').className).toContain('card-flip--reduced');
    // No tick runs, and the intensity never leaves its CSS default: the glow stays still.
    expect(timers.pending).toBe(0);
    expect(container.find('card-flip').styles.get('--card-flip-intensity')).toBeUndefined();

    const state = stop(effect, G47);
    await flush();

    expect(state.settled).toBe(true);
    expect(timers.pending).toBe(0);
    const root = container.find('card-flip');
    expect(root.className).toContain('card-flip--instant');
    expect(root.className).not.toContain('card-flip--stopping');
    expect(container.find('card-flip-number').textContent).toBe('47');
    expect(container.find('card-flip-stage').attributes.get('aria-hidden')).toBe('true');
    expect(container.find('card-flip-shown').hidden).toBe(false);
    // The back is visible without turning, so the result is announced at once, as one update.
    expect(container.find('card-flip-shown').textContent).toBe('G 47');
  });

  describe('dispose()', () => {
    it('is safe before start()', () => {
      const { container, effect } = setup();
      expect(() => effect.dispose()).not.toThrow();
      expect(container.children).toHaveLength(0);
    });

    it('empties the container during the suspense loop', () => {
      const { timers, container, effect } = setup();
      effect.start();
      timers.advance(1000);
      effect.dispose();
      expect(container.children).toHaveLength(0);
      expect(timers.pending).toBe(0);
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

    it('announces nothing when the stop is cancelled before the card lands', async () => {
      const { timers, container, effect } = setup();
      effect.start();
      const shown = container.find('card-flip-shown');
      stop(effect, G47);

      effect.dispose();
      await flush();

      // The landing timer is cleared, so the mirror keeps its empty text: a cancelled flip does
      // not announce a result nobody sees.
      expect(shown.textContent).toBe('');
      expect(timers.pending).toBe(0);
      expect(container.children).toHaveLength(0);
    });

    it('empties the container after settling, and can be called twice', async () => {
      const { timers, container, effect } = setup();
      effect.start();
      stop(effect, G47);
      timers.advance(CARD_LAND_MS);
      await flush();

      effect.dispose();
      expect(() => effect.dispose()).not.toThrow();
      expect(container.children).toHaveLength(0);
    });
  });
});
