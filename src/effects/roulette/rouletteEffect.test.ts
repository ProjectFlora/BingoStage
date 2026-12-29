import { describe, expect, it } from 'vitest';
import { en } from '../../i18n/messages/en';
import type { EffectInstance, EffectResult } from '../types';
import {
  clickTimesMs,
  createRouletteEffect,
  landingRotationDeg,
  rouletteEffect,
  sampleSegments,
  ROULETTE_BASE_TRAVEL_DEG,
  ROULETTE_DECEL_MS,
  ROULETTE_MAX_SEGMENTS,
  ROULETTE_RESULT_MS,
  ROULETTE_STEP_DEG,
  ROULETTE_TICK_MS,
} from './rouletteEffect';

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
  readonly remaining?: readonly number[];
  readonly reducedMotion?: boolean;
}

function setup(options: SetupOptions = {}) {
  const timers = fakeTimers();
  const container = new FakeDocument().createElement('div');
  const effect = createRouletteEffect(timers.deps).create({
    container: container as unknown as HTMLElement,
    messages: en,
    reducedMotion: options.reducedMotion ?? false,
    ...(options.remaining === undefined ? {} : { remaining: options.remaining }),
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

const wheelOf = (container: FakeElement) => container.find('roulette-wheel');
const resultOf = (container: FakeElement) => container.find('roulette-result');
const mirrorOf = (container: FakeElement) => container.find('roulette-mirror');

/** The rotation in degrees an element's transform holds. */
function rotationOf(transform: string): number {
  const match = /rotate\((-?[\d.]+)deg\)/.exec(transform);
  if (match === null) {
    throw new Error(`unexpected transform: ${transform}`);
  }
  return Number.parseFloat(match[1] as string);
}

/** The wheel-local angle the pointer reads for a rotation, in [0, 360). */
const pointerAngle = (rotationDeg: number): number => ((-rotationDeg % 360) + 360) % 360;

const twelveNumbers = Array.from({ length: 12 }, (_, i) => i + 1);
const fortyNumbers = Array.from({ length: 40 }, (_, i) => i + 1);

describe('rouletteEffect', () => {
  it('is the DOM effect with id "roulette", a drum-roll loop, deceleration clicks, and a reveal chime', () => {
    expect(rouletteEffect.id).toBe('roulette');
    expect(rouletteEffect.rendering).toBe('dom');
    expect(rouletteEffect.sounds).toEqual({
      loop: 'drum-roll',
      stop: clickTimesMs().map((atMs) => ({ sound: 'tick', atMs })),
      reveal: 'chime',
    });
  });
});

describe('sampleSegments', () => {
  it('shows every remaining number when the pool fits the wheel', () => {
    expect(sampleSegments([3, 7, 42])).toEqual([3, 7, 42]);
    expect(sampleSegments(twelveNumbers)).toEqual(twelveNumbers);
    expect(sampleSegments([])).toEqual([]);
  });

  it('samples a deterministic even dozen from a larger pool', () => {
    const segments = sampleSegments(fortyNumbers);
    expect(segments).toHaveLength(ROULETTE_MAX_SEGMENTS);
    // Distinct and ascending: the sampling walks the ascending pool once.
    expect(new Set(segments).size).toBe(ROULETTE_MAX_SEGMENTS);
    expect(segments).toEqual([...segments].sort((a, b) => a - b));
    // The same pool always shows the same numbers: no RNG in effects.
    expect(sampleSegments(fortyNumbers)).toEqual(segments);
    // An even spread: 40 numbers over 12 segments step by 3 or 4.
    for (let i = 1; i < segments.length; i++) {
      const gap = (segments[i] as number) - (segments[i - 1] as number);
      expect(gap).toBeGreaterThanOrEqual(3);
      expect(gap).toBeLessThanOrEqual(4);
    }
  });
});

describe('landingRotationDeg', () => {
  it('puts the segment center at the pointer, always forward with runway', () => {
    for (const count of [1, 2, 3, 5, 7, 11, 12]) {
      const width = 360 / count;
      for (let index = 0; index < count; index++) {
        for (const current of [0, 7.5, 143, 359.9]) {
          const target = landingRotationDeg(current, index, count);
          const travel = target - current;
          // Always forward, at least the base travel, never a full extra turn.
          expect(travel).toBeGreaterThanOrEqual(ROULETTE_BASE_TRAVEL_DEG);
          expect(travel).toBeLessThan(ROULETTE_BASE_TRAVEL_DEG + 360);
          // The pointer reads the segment's center exactly.
          expect(pointerAngle(target)).toBeCloseTo(((index + 0.5) * width) % 360, 6);
        }
      }
    }
  });
});

describe('clickTimesMs', () => {
  it('times one click per nominal segment boundary, thinning out as the wheel slows', () => {
    const times = clickTimesMs();
    const boundaries = ROULETTE_BASE_TRAVEL_DEG / (360 / ROULETTE_MAX_SEGMENTS);
    expect(times).toHaveLength(boundaries);
    // Every click is after the stop request, so a result shown at once drops them all.
    expect(times[0] as number).toBeGreaterThan(0);
    // The last click lands with the wheel, before the settle at DECEL + RESULT.
    expect(times[times.length - 1]).toBe(ROULETTE_DECEL_MS);
    let previous = 0;
    let previousGap = 0;
    for (const time of times) {
      expect(time).toBeGreaterThan(previous);
      const gap = time - previous;
      // The gaps only grow: the clicks thin out with the deceleration.
      expect(gap).toBeGreaterThanOrEqual(previousGap);
      previous = time;
      previousGap = gap;
    }
  });
});

describe('the Roulette effect', () => {
  it('adds nothing to the container before start()', () => {
    const { container, effect } = setup({ remaining: twelveNumbers });
    expect(container.children).toHaveLength(0);
    effect.dispose();
  });

  it('builds the wheel from the remaining numbers on start(), with the pointer and no result', () => {
    const { container, effect } = setup({ remaining: twelveNumbers });
    effect.start();

    expect(container.children).toHaveLength(1);
    const root = container.find('roulette');
    expect(root.className).not.toContain('roulette--reduced');
    const stage = container.find('roulette-stage');
    expect(stage.attributes.get('role')).toBe('img');
    expect(stage.attributes.get('aria-label')).toBe(en.effectDrawing);
    expect(container.find('roulette-pointer')).toBeDefined();

    const wheel = wheelOf(container);
    expect(wheel.findAll('roulette-segment-label')).toHaveLength(12);
    expect(wheel.findAll('roulette-segment-label').map((label) => label.textContent)).toEqual(
      twelveNumbers.map(String),
    );
    // One conic-gradient stop per segment, alternating two tones.
    expect(wheel.styles.get('--roulette-gradient')).toBe(
      'conic-gradient(' +
        [
          'var(--roulette-segment-a) 0deg 30deg',
          'var(--roulette-segment-b) 30deg 60deg',
          'var(--roulette-segment-a) 60deg 90deg',
          'var(--roulette-segment-b) 90deg 120deg',
          'var(--roulette-segment-a) 120deg 150deg',
          'var(--roulette-segment-b) 150deg 180deg',
          'var(--roulette-segment-a) 180deg 210deg',
          'var(--roulette-segment-b) 210deg 240deg',
          'var(--roulette-segment-a) 240deg 270deg',
          'var(--roulette-segment-b) 270deg 300deg',
          'var(--roulette-segment-a) 300deg 330deg',
          'var(--roulette-segment-b) 330deg 360deg',
        ].join(', ') +
        ')',
    );
    // Each label sits at its segment's center angle.
    expect(wheel.findAll('roulette-segment-label')[0]?.styles.get('--roulette-segment-angle')).toBe(
      '15deg',
    );
    expect(
      wheel.findAll('roulette-segment-label')[11]?.styles.get('--roulette-segment-angle'),
    ).toBe('345deg');

    // The result panel is rendered but empty, so its space is reserved and nothing shifts.
    expect(resultOf(container)).toBeDefined();
    expect(container.find('roulette-label').textContent).toBe('');
    expect(container.find('roulette-number').textContent).toBe('');
    expect(mirrorOf(container).textContent).toBe('');
  });

  it('shows one segment per remaining number when fewer than 12 remain', () => {
    const { container, effect } = setup({ remaining: [5, 19, 63] });
    effect.start();
    const labels = wheelOf(container).findAll('roulette-segment-label');
    expect(labels).toHaveLength(3);
    expect(labels.map((label) => label.textContent)).toEqual(['5', '19', '63']);
    expect(labels[0]?.styles.get('--roulette-segment-angle')).toBe('60deg');
  });

  it('samples down to 12 segments when more numbers remain', () => {
    const { container, effect } = setup({ remaining: fortyNumbers });
    effect.start();
    expect(wheelOf(container).findAll('roulette-segment-label')).toHaveLength(
      ROULETTE_MAX_SEGMENTS,
    );
  });

  it('spins the wheel on each tick and stays within one turn, so the suspense runs indefinitely', () => {
    const { timers, container, effect } = setup({ remaining: twelveNumbers });
    effect.start();
    const wheel = wheelOf(container);
    expect(wheel.style.transform).toBe('rotate(0deg)');

    timers.advance(ROULETTE_TICK_MS);
    expect(wheel.style.transform).toBe(`rotate(${ROULETTE_STEP_DEG}deg)`);

    // Well past a full turn: the rotation stays inside [0, 360) and the chain keeps running.
    // Each advance fires the pending tick once, so step one tick at a time.
    for (let i = 0; i < 100; i++) {
      timers.advance(ROULETTE_TICK_MS);
    }
    expect(rotationOf(wheel.style.transform)).toBe((101 * ROULETTE_STEP_DEG) % 360);
    expect(timers.pending).toBe(1);
  });

  it('does not spin in reduced motion', () => {
    const { timers, container, effect } = setup({
      remaining: twelveNumbers,
      reducedMotion: true,
    });
    effect.start();
    expect(container.find('roulette').className).toContain('roulette--reduced');
    expect(timers.pending).toBe(0);
    expect(wheelOf(container).style.transform).toBe('');
  });

  it('lands exactly on the result: the pointer rests on the result segment, then the result scales in', async () => {
    const { timers, container, effect } = setup({ remaining: twelveNumbers });
    effect.start();
    // Three suspense ticks: the wheel sits at 66°.
    for (let i = 0; i < 3; i++) {
      timers.advance(ROULETTE_TICK_MS);
    }
    const wheel = wheelOf(container);
    const atStop = rotationOf(wheel.style.transform);
    const state = stop(effect, { number: 7, label: 'G', reason: 'normal' });

    // The wheel decelerates into the segment of the result: 7 is segment 6, center 195°.
    const target = rotationOf(wheel.style.transform);
    expect(pointerAngle(target)).toBeCloseTo(195, 6);
    const travel = target - atStop;
    expect(travel).toBeGreaterThanOrEqual(ROULETTE_BASE_TRAVEL_DEG);
    expect(travel).toBeLessThan(ROULETTE_BASE_TRAVEL_DEG + 360);
    expect(wheel.className).toContain('roulette-wheel--landing');
    // The easing starts at exactly the spin speed: x1 = tickMs·travel / (stepDeg·durationMs).
    expect(wheel.styles.get('--roulette-decel-ms')).toBe(`${ROULETTE_DECEL_MS}ms`);
    expect(Number.parseFloat(wheel.styles.get('--roulette-ease-x1') as string)).toBeCloseTo(
      (ROULETTE_TICK_MS * travel) / (ROULETTE_STEP_DEG * ROULETTE_DECEL_MS),
      10,
    );

    // The result shows: badge and number, sized by digit count, scaling in after the pointer rests.
    expect(container.find('roulette-label').textContent).toBe('G');
    expect(container.find('roulette-number').textContent).toBe('7');
    expect(container.find('roulette-number').styles.get('--roulette-digits')).toBe('1');
    expect(resultOf(container).className).toContain('roulette-result--landing');
    expect(container.find('roulette').styles.get('--roulette-result-delay-ms')).toBe(
      `${ROULETTE_DECEL_MS}ms`,
    );
    expect(container.find('roulette').styles.get('--roulette-result-ms')).toBe(
      `${ROULETTE_RESULT_MS}ms`,
    );
    // The stage stops announcing "Drawing…".
    expect(container.find('roulette-stage').attributes.get('aria-hidden')).toBe('true');
    // The tick is frozen at the landing: only the settle timer runs.
    expect(timers.pending).toBe(1);

    // The stop settles after the deceleration and the result scale-in, and announces then.
    timers.advance(ROULETTE_DECEL_MS + ROULETTE_RESULT_MS - 1);
    await flush();
    expect(state.settled).toBe(false);
    expect(mirrorOf(container).textContent).toBe('');
    timers.advance(1);
    await flush();
    expect(state.settled).toBe(true);
    expect(mirrorOf(container).textContent).toBe('G 7');
  });

  it('settles on the static result, so showing the slot again replays nothing', async () => {
    const { timers, container, effect } = setup({ remaining: twelveNumbers });
    effect.start();
    stop(effect, { number: 7, label: 'G', reason: 'normal' });
    expect(resultOf(container).className).toContain('roulette-result--landing');

    timers.advance(ROULETTE_DECEL_MS + ROULETTE_RESULT_MS);
    await flush();
    // The result rests static; the wheel keeps its landed inline transform and
    // its transition class, which showing the slot again does not restart (#106).
    expect(resultOf(container).className).toBe('roulette-result');
    expect(wheelOf(container).className).toContain('roulette-wheel--landing');
  });

  it('lands on a sampled-out result by swapping it into segment 0', () => {
    // 40 remain, so the wheel shows 12 sampled numbers; 40 is not among them.
    const { timers, container, effect } = setup({ remaining: fortyNumbers });
    effect.start();
    const wheel = wheelOf(container);
    stop(effect, { number: 40, label: null, reason: 'normal' });

    // Segment 0 now shows the result, and the pointer rests on its center: half a segment, 15°.
    const labels = wheel.findAll('roulette-segment-label');
    expect(labels[0]?.textContent).toBe('40');
    expect(pointerAngle(rotationOf(wheel.style.transform))).toBeCloseTo(15, 6);
    // A null label hides the badge.
    expect(container.find('roulette-label').hidden).toBe(true);

    timers.advance(ROULETTE_DECEL_MS + ROULETTE_RESULT_MS);
  });

  it('lands on the result without a swap when the sampling shows it', () => {
    // With 40 remaining, 14 is one of the sampled segments (index 4, center 135°).
    const { timers, container, effect } = setup({ remaining: fortyNumbers });
    effect.start();
    stop(effect, { number: 14, label: 'O', reason: 'normal' });
    const wheel = wheelOf(container);
    expect(pointerAngle(rotationOf(wheel.style.transform))).toBeCloseTo(135, 6);
    // No label changed.
    expect(wheel.findAll('roulette-segment-label').map((label) => label.textContent)).toEqual(
      sampleSegments(fortyNumbers).map(String),
    );
    timers.advance(ROULETTE_DECEL_MS + ROULETTE_RESULT_MS);
  });

  it('shows a long number exactly, sized by its digit count', () => {
    const { container, effect } = setup({ remaining: twelveNumbers });
    effect.start();
    stop(effect, { number: 12345, label: null, reason: 'normal' });
    expect(container.find('roulette-number').textContent).toBe('12345');
    expect(container.find('roulette-number').styles.get('--roulette-digits')).toBe('5');
    effect.dispose();
  });

  it('falls back to dots when the host gives no numbers, and shows the result at once', async () => {
    const { timers, container, effect } = setup();
    effect.start();
    expect(container.find('roulette-dots').findAll('roulette-dot')).toHaveLength(3);
    expect(container.findAll('roulette-wheel')).toHaveLength(0);

    const state = stop(effect, { number: 23, label: 'B', reason: 'normal' });
    await flush();
    // No wheel to land on: the result shows at once and the stop resolves at once.
    expect(state.settled).toBe(true);
    expect(container.find('roulette-dots').hidden).toBe(true);
    expect(container.find('roulette-label').textContent).toBe('B');
    expect(container.find('roulette-number').textContent).toBe('23');
    expect(mirrorOf(container).textContent).toBe('B 23');
    expect(timers.pending).toBe(0);
  });

  it('falls back to dots when the host gives an empty pool', () => {
    const { container, effect } = setup({ remaining: [] });
    effect.start();
    expect(container.find('roulette-dots')).toBeDefined();
    expect(container.findAll('roulette-wheel')).toHaveLength(0);
    effect.dispose();
  });

  it('shows the result at once in reduced motion, without landing motion', async () => {
    const { timers, container, effect } = setup({
      remaining: twelveNumbers,
      reducedMotion: true,
    });
    effect.start();
    const state = stop(effect, { number: 9, label: null, reason: 'normal' });
    await flush();

    expect(state.settled).toBe(true);
    // The wheel stands still: no landing transition, and the rotation applies at once.
    expect(wheelOf(container).className).not.toContain('roulette-wheel--landing');
    // The still wheel points at the result: 9 is segment 8 of the twelve-segment wheel,
    // center 255°.
    expect(pointerAngle(rotationOf(wheelOf(container).style.transform))).toBeCloseTo(255, 6);
    expect(container.find('roulette-number').textContent).toBe('9');
    expect(container.find('roulette-label').hidden).toBe(true);
    // The result is announced at once, without the scale-in.
    expect(mirrorOf(container).textContent).toBe('9');
    expect(resultOf(container).className).not.toContain('roulette-result--landing');
    expect(timers.pending).toBe(0);
  });

  it('points the still wheel at a sampled-out result in reduced motion by swapping it into segment 0', async () => {
    // 40 remain, so the wheel shows 12 sampled numbers; 40 is not among them.
    const { timers, container, effect } = setup({
      remaining: fortyNumbers,
      reducedMotion: true,
    });
    effect.start();
    const state = stop(effect, { number: 40, label: 'B', reason: 'normal' });
    await flush();

    // Segment 0 now shows the result, and the pointer rests on its center: half a segment, 15°.
    const wheel = wheelOf(container);
    expect(wheel.findAll('roulette-segment-label')[0]?.textContent).toBe('40');
    expect(pointerAngle(rotationOf(wheel.style.transform))).toBeCloseTo(15, 6);
    expect(wheel.className).not.toContain('roulette-wheel--landing');
    expect(container.find('roulette-number').textContent).toBe('40');
    expect(container.find('roulette-label').textContent).toBe('B');
    // The stop still resolves at once, with no timers.
    expect(state.settled).toBe(true);
    expect(timers.pending).toBe(0);
  });

  it('dispose stops the suspense and removes everything', () => {
    const { timers, container, effect } = setup({ remaining: twelveNumbers });
    effect.start();
    timers.advance(ROULETTE_TICK_MS);
    effect.dispose();
    expect(timers.pending).toBe(0);
    expect(container.children).toHaveLength(0);
  });

  it('dispose resolves a stop that is still landing and removes everything', async () => {
    const { timers, container, effect } = setup({ remaining: twelveNumbers });
    effect.start();
    const state = stop(effect, { number: 7, label: 'G', reason: 'normal' });
    expect(timers.pending).toBe(1);
    effect.dispose();
    await flush();
    expect(state.settled).toBe(true);
    expect(timers.pending).toBe(0);
    expect(container.children).toHaveLength(0);
  });

  it('dispose after the settle does nothing', async () => {
    const { timers, container, effect } = setup({ remaining: twelveNumbers });
    effect.start();
    const state = stop(effect, { number: 7, label: 'G', reason: 'normal' });
    timers.advance(ROULETTE_DECEL_MS + ROULETTE_RESULT_MS);
    await flush();
    expect(state.settled).toBe(true);
    effect.dispose();
    expect(container.children).toHaveLength(0);
  });
});
