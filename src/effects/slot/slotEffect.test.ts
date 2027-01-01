import { describe, expect, it } from 'vitest';
import { en } from '../../i18n/messages/en';
import { resolveEffectSounds, type EffectInstance, type EffectResult } from '../types';
import {
  createSlotEffect,
  reelLandMs,
  SLOT_FIRST_LAND_MS,
  SLOT_LAND_MS,
  SLOT_MAX_DIGITS,
  SLOT_ONES_LAND_MS,
  SLOT_SPIN_CELLS,
  SLOT_STRIP_CELLS,
  SLOT_TENS_LAND_MS,
  SLOT_TICK_MS,
  slotEffect,
  slotReelCount,
} from './slotEffect';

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

/**
 * The offset (in cells) a strip transform shows. Offsets are whole cells, so the value is
 * rounded: parsing the percentage back can be off by the last ulp.
 */
function offsetOf(transform: string): number {
  const match = /translateY\(-([\d.]+)%\)/.exec(transform);
  const percent = match?.[1];
  if (percent === undefined) {
    throw new Error(`unexpected transform: ${transform}`);
  }
  return Math.round((Number.parseFloat(percent) * SLOT_STRIP_CELLS) / 100);
}

/** The transform for the cell at `offset`, the same formula the effect uses. */
const transformAt = (offset: number) => `translateY(-${(offset * 100) / SLOT_STRIP_CELLS}%)`;

function setup(reducedMotion = false, poolMax?: number) {
  const timers = fakeTimers();
  const container = new FakeDocument().createElement('div');
  const effect = createSlotEffect(timers.deps).create({
    container: container as unknown as HTMLElement,
    messages: en,
    reducedMotion,
    ...(poolMax === undefined ? {} : { poolMax }),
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

const reelsOf = (container: FakeElement) => container.find('slot-reels');
const stripsOf = (container: FakeElement) =>
  container.findAll('slot-reel').map((reel) => reel.find('slot-strip'));
/** One reel's strip, found by its reel class. */
const stripOf = (container: FakeElement, reelClass: string): FakeElement =>
  container.find(reelClass).find('slot-strip');

describe('slotEffect', () => {
  it('is the DOM effect with id "slot", a drum-roll loop, a clack per reel, and a reveal chime', () => {
    expect(slotEffect.id).toBe('slot');
    expect(slotEffect.rendering).toBe('dom');
    expect(resolveEffectSounds(slotEffect.sounds, {})).toEqual({
      loop: 'drum-roll',
      stop: [
        { sound: 'stop', atMs: SLOT_TENS_LAND_MS },
        { sound: 'stop', atMs: SLOT_ONES_LAND_MS },
      ],
      reveal: 'chime',
    });
  });

  it('times the clacks in reel order, both before the stop settles', () => {
    expect(SLOT_TENS_LAND_MS).toBeLessThan(SLOT_ONES_LAND_MS);
    expect(SLOT_ONES_LAND_MS).toBeLessThan(SLOT_LAND_MS);
  });

  describe('pool-sized reels', () => {
    it('counts the reels from the pool max, capped, with the standard two as fallback', () => {
      expect(slotReelCount(undefined)).toBe(2);
      expect(slotReelCount(75)).toBe(2);
      expect(slotReelCount(99)).toBe(2);
      expect(slotReelCount(999)).toBe(3);
      expect(slotReelCount(9999)).toBe(4);
      // The engine allows pools up to 10,000 numbers; beyond four digits the reels cap.
      expect(slotReelCount(99_999)).toBe(SLOT_MAX_DIGITS);
      expect(slotReelCount(-1)).toBe(2);
    });

    it('keeps the original two landings and spreads more reels between the bounds', () => {
      expect(reelLandMs(1)).toEqual([SLOT_ONES_LAND_MS]);
      expect(reelLandMs(2)).toEqual([SLOT_TENS_LAND_MS, SLOT_ONES_LAND_MS]);
      expect(reelLandMs(3)).toEqual([SLOT_FIRST_LAND_MS, 1000, SLOT_ONES_LAND_MS]);
      expect(reelLandMs(4)).toEqual([SLOT_FIRST_LAND_MS, 933, 1067, SLOT_ONES_LAND_MS]);
    });

    it('keeps the landing easing inside the cubic-bezier range at the earliest landing', () => {
      // x1 = TICK × travel / duration must stay under 1 for the longest travel (19 cells), or
      // the CSS rejects the timing function and the reel would jump.
      expect((SLOT_TICK_MS * 19) / SLOT_FIRST_LAND_MS).toBeLessThan(1);
    });

    it('gives the clacks the reel count of the pool', () => {
      expect(resolveEffectSounds(slotEffect.sounds, { poolMax: 999 }).stop).toEqual([
        { sound: 'stop', atMs: SLOT_FIRST_LAND_MS },
        { sound: 'stop', atMs: 1000 },
        { sound: 'stop', atMs: SLOT_ONES_LAND_MS },
      ]);
    });

    it('builds one reel per digit, most significant first', () => {
      const { container, effect } = setup(false, 999);
      effect.start();
      expect(container.find('slot').styles.get('--slot-reel-count')).toBe('3');
      const reels = reelsOf(container).findAll('slot-reel');
      expect(reels.map((reel) => reel.className)).toEqual([
        'slot-reel slot-reel--hundreds',
        'slot-reel slot-reel--tens',
        'slot-reel slot-reel--ones',
      ]);
      expect(stripsOf(container)).toHaveLength(3);
    });

    it('caps the reels at four digits, however large the pool', () => {
      const { container, effect } = setup(false, 99_999);
      effect.start();
      expect(stripsOf(container)).toHaveLength(SLOT_MAX_DIGITS);
      expect(container.find('slot').styles.get('--slot-reel-count')).toBe('4');
    });

    it('stacks the label badge below the reels from three reels up, two reels stay side by side', () => {
      const standard = setup(false, 75);
      standard.effect.start();
      expect(standard.container.find('slot').className).not.toContain('slot--stacked');
      standard.effect.dispose();

      const three = setup(false, 999);
      three.effect.start();
      expect(three.container.find('slot').className).toContain('slot--stacked');
      three.effect.dispose();

      const four = setup(false, 9999);
      four.effect.start();
      expect(four.container.find('slot').className).toContain('slot--stacked');
      four.effect.dispose();
    });

    it('starts each reel a few cells ahead of the one before it', () => {
      const { container, effect } = setup(false, 999);
      effect.start();
      const starts = stripsOf(container).map((strip) => offsetOf(strip.style.transform));
      expect(starts).toEqual([0, 7, 14]);
    });

    it('lands every digit of a number below the reel count, zero-padding the leading ones', async () => {
      const { timers, container, effect } = setup(false, 999);
      effect.start();
      // Three suspense ticks: the reels sit at cells 3, 10, and 17.
      for (let i = 0; i < 3; i++) {
        timers.advance(SLOT_TICK_MS);
      }
      const hundreds = stripOf(container, 'slot-reel--hundreds');
      const tens = stripOf(container, 'slot-reel--tens');
      const ones = stripOf(container, 'slot-reel--ones');
      const atStop = [hundreds, tens, ones].map((strip) => offsetOf(strip.style.transform));
      const state = stop(effect, { number: 42, label: null, reason: 'normal' });

      // 42 on three reels reads 042: each strip lands on its digit, forward, with runway.
      const targets = [hundreds, tens, ones].map((strip) => offsetOf(strip.style.transform));
      expect(targets.map((target) => target % 10)).toEqual([0, 4, 2]);
      targets.forEach((target, index) => {
        expect(target - (atStop[index] ?? 0)).toBeGreaterThanOrEqual(10);
        expect(target).toBeLessThan(SLOT_STRIP_CELLS);
      });
      // The decelerations run until each reel's landing time, the ones reel last.
      expect(hundreds.styles.get('--slot-reel-ms')).toBe(`${SLOT_FIRST_LAND_MS}ms`);
      expect(tens.styles.get('--slot-reel-ms')).toBe('1000ms');
      expect(ones.styles.get('--slot-reel-ms')).toBe(`${SLOT_ONES_LAND_MS}ms`);
      // The badge and the flash still follow the ones reel.
      expect(container.find('slot').styles.get('--slot-reveal-delay-ms')).toBe(
        `${SLOT_ONES_LAND_MS}ms`,
      );
      expect(container.find('slot-number').textContent).toBe('42');

      timers.advance(SLOT_LAND_MS);
      await flush();
      expect(state.settled).toBe(true);
    });

    it('shows the plain display for a number the reels cannot hold', async () => {
      const { container, effect } = setup(false, 999);
      effect.start();
      const state = stop(effect, { number: 1000, label: null, reason: 'normal' });
      expect(container.find('slot').className).toContain('slot--plain');
      expect(reelsOf(container).hidden).toBe(true);
      expect(container.find('slot-number').textContent).toBe('1000');
      expect(container.find('slot-number').styles.get('--slot-digits')).toBe('4');
      await flush();
      expect(state.settled).toBe(true);
    });

    it('builds empty reel frames per pool digit under reduced motion', () => {
      const { container, effect } = setup(true, 999);
      effect.start();
      const strips = stripsOf(container);
      expect(strips).toHaveLength(3);
      for (const strip of strips) {
        expect(strip.findAll('slot-cell')).toHaveLength(0);
      }
    });
  });

  it('adds nothing to the container before start()', () => {
    const { container } = setup();
    expect(container.children).toHaveLength(0);
  });

  it('builds two labelled reels with a 60-cell digit strip each on start(), and no result', () => {
    const { container, effect } = setup();
    effect.start();

    expect(container.children).toHaveLength(1);
    const reels = reelsOf(container);
    expect(reels.attributes.get('aria-label')).toBe(en.effectDrawing);
    const strips = stripsOf(container);
    expect(strips).toHaveLength(2);
    for (const strip of strips) {
      const cells = strip.findAll('slot-cell');
      expect(cells).toHaveLength(SLOT_STRIP_CELLS);
      // The strip repeats 0 to 9, so the wrap during the scroll shows the same digits.
      expect(cells.map((cell) => cell.textContent)).toEqual(
        Array.from({ length: SLOT_STRIP_CELLS }, (_, i) => String(i % 10)),
      );
    }
    expect(container.find('slot-result').hidden).toBe(true);
    expect(container.find('slot').className).not.toContain('slot--reduced');
  });

  it('scrolls both reels on each tick and stays within the spin cycle, so the suspense runs indefinitely', () => {
    const { timers, container, effect } = setup();
    effect.start();
    const tens = stripOf(container, 'slot-reel--tens');
    const ones = stripOf(container, 'slot-reel--ones');
    // The ones reel starts a few cells ahead, so the reels do not scroll in lockstep.
    expect(tens.style.transform).toBe(transformAt(0));
    const onesStart = offsetOf(ones.style.transform);
    expect(onesStart).toBeGreaterThan(0);

    timers.advance(SLOT_TICK_MS);
    expect(tens.style.transform).toBe(transformAt(1));
    expect(offsetOf(ones.style.transform)).toBe(onesStart + 1);

    // Well past many wrap cycles: the offset stays inside the spin cycle and the chain keeps
    // running. Each advance fires the pending tick once, so step one tick at a time.
    for (let i = 0; i < 100; i++) {
      timers.advance(SLOT_TICK_MS);
    }
    expect(offsetOf(tens.style.transform)).toBe(101 % SLOT_SPIN_CELLS);
    expect(tens.style.transform).toBe(transformAt(101 % SLOT_SPIN_CELLS));
    expect(timers.pending).toBe(1);
  });

  it('lands exactly on the result: the tens reel stops first, the ones reel slightly later', async () => {
    const { timers, container, effect } = setup();
    effect.start();
    // Three suspense ticks: the tens reel sits at cell 3, the ones reel (starting at cell 7) at 10.
    // Each advance fires the pending tick once, so step one tick at a time.
    for (let i = 0; i < 3; i++) {
      timers.advance(SLOT_TICK_MS);
    }
    const tens = stripOf(container, 'slot-reel--tens');
    const ones = stripOf(container, 'slot-reel--ones');
    const tensAtStop = offsetOf(tens.style.transform);
    const onesAtStop = offsetOf(ones.style.transform);
    const state = stop(effect, { number: 47, label: 'G', reason: 'normal' });

    // Both strips decelerate into the cell of their digit, forward, with runway, inside the strip.
    const tensTarget = offsetOf(tens.style.transform);
    const onesTarget = offsetOf(ones.style.transform);
    expect(tensTarget % 10).toBe(4);
    expect(onesTarget % 10).toBe(7);
    expect(tensTarget - tensAtStop).toBeGreaterThanOrEqual(10);
    expect(onesTarget - onesAtStop).toBeGreaterThanOrEqual(10);
    expect(tensTarget).toBeLessThan(SLOT_STRIP_CELLS);
    expect(onesTarget).toBeLessThan(SLOT_STRIP_CELLS);
    expect(tens.style.transform).toBe(transformAt(14));
    expect(ones.style.transform).toBe(transformAt(27));
    expect(tens.className).toContain('slot-strip--landing');
    expect(ones.className).toContain('slot-strip--landing');
    // Both reels start decelerating together (no delay); the tens reel stops first because its
    // deceleration is shorter, the ones reel follows with its longer one.
    expect(tens.styles.get('--slot-reel-delay')).toBeUndefined();
    expect(ones.styles.get('--slot-reel-delay')).toBeUndefined();
    expect(tens.styles.get('--slot-reel-ms')).toBe(`${SLOT_TENS_LAND_MS}ms`);
    expect(ones.styles.get('--slot-reel-ms')).toBe(`${SLOT_ONES_LAND_MS}ms`);
    // The badge and the flash follow the ones reel, the last to land.
    expect(container.find('slot').styles.get('--slot-reveal-delay-ms')).toBe(
      `${SLOT_ONES_LAND_MS}ms`,
    );

    // The result shows: the badge pops in, the number is announced, the stage flashes.
    const shown = container.find('slot-result');
    expect(shown.hidden).toBe(false);
    expect(container.find('slot-label').textContent).toBe('G');
    expect(container.find('slot-label').className).toContain('slot-label--pop');
    expect(container.find('slot-number').textContent).toBe('47');
    expect(container.find('slot-number').styles.get('--slot-digits')).toBe('2');
    expect(container.find('slot-flash').className).toContain('slot-flash--on');
    // The reels stay visible as the number, but stop announcing "Drawing…".
    expect(reelsOf(container).attributes.get('aria-hidden')).toBe('true');
    expect(reelsOf(container).hidden).toBe(false);

    // The scroll is frozen at the landing, and the stop settles when all motion ends.
    timers.advance(SLOT_LAND_MS - 1);
    await flush();
    expect(state.settled).toBe(false);
    expect(tens.style.transform).toBe(transformAt(14));

    timers.advance(1);
    await flush();
    expect(state.settled).toBe(true);
    expect(timers.pending).toBe(0);
  });

  it('settles on the static badge and flash, so showing the slot again replays nothing', async () => {
    const { timers, container, effect } = setup();
    effect.start();
    stop(effect, { number: 47, label: 'G', reason: 'normal' });
    expect(container.find('slot-label').className).toContain('slot-label--pop');
    expect(container.find('slot-flash').className).toContain('slot-flash--on');

    timers.advance(SLOT_LAND_MS);
    await flush();
    // The badge and the flash rest in their base states; the reels keep their
    // landed inline transforms and transition class, which showing the slot
    // again does not restart (#106).
    expect(container.find('slot-label').className).toBe('slot-label');
    expect(container.find('slot-flash').className).toBe('slot-flash');
  });

  it('starts each landing at the suspense spin speed and only slows down from there', () => {
    // The suspense scrolls one cell per tick, 25 cells/s on average. Pressing Stop must not make
    // the reels burst faster: each landing easing cubic-bezier(x1, 1, 1, 1) starts at an initial
    // slope of 1 / x1 times the average speed (travel / duration), which has to equal the
    // suspense speed exactly, and then decreases monotonically to rest.
    const { timers, container, effect } = setup();
    effect.start();
    for (let i = 0; i < 3; i++) {
      timers.advance(SLOT_TICK_MS);
    }
    const suspenseSpeed = 1000 / SLOT_TICK_MS;
    expect(suspenseSpeed).toBe(25);

    const tens = stripOf(container, 'slot-reel--tens');
    const ones = stripOf(container, 'slot-reel--ones');
    const tensAtStop = offsetOf(tens.style.transform);
    const onesAtStop = offsetOf(ones.style.transform);
    stop(effect, { number: 47, label: 'G', reason: 'normal' });

    for (const [strip, atStop, durationMs] of [
      [tens, tensAtStop, SLOT_TENS_LAND_MS],
      [ones, onesAtStop, SLOT_ONES_LAND_MS],
    ] as const) {
      const travel = offsetOf(strip.style.transform) - atStop;
      const x1 = Number.parseFloat(strip.styles.get('--slot-ease-x1') ?? '');
      expect(x1).toBeGreaterThan(0);
      expect(x1).toBeLessThan(1);
      // The initial slope of cubic-bezier(x1, 1, 1, 1) is y1 / x1 with y1 = 1, so 1 / x1.
      const initialSpeed = (1 / x1) * (travel / (durationMs / 1000));
      expect(initialSpeed).toBeCloseTo(suspenseSpeed, 9);

      // The family's speed at normalized progress u is (1 - u) / (x1 + (2 - 3 * x1) * u):
      // strictly decreasing for any x1 in (0, 1), from 1 / x1 down to rest at u = 1, so the
      // reel only slows down from the moment of the stop.
      const speedAt = (u: number) => (1 - u) / (x1 + (2 - 3 * x1) * u);
      let previous = speedAt(0);
      for (let i = 1; i <= 100; i++) {
        const current = speedAt(i / 100);
        expect(current).toBeLessThan(previous);
        previous = current;
      }
      expect(speedAt(1)).toBe(0);
    }
  });

  it('starts both landings together and stops the tens reel before the ones reel', () => {
    // The ones reel used to wait 200 ms before its landing started, which read as freezing and
    // then spinning again. Both landings now start at the stop; the tens reel stops first
    // because its deceleration is shorter, and the ones reel's longer deceleration stops later.
    const { container, effect } = setup();
    effect.start();
    stop(effect, { number: 47, label: 'G', reason: 'normal' });

    const tens = stripOf(container, 'slot-reel--tens');
    const ones = stripOf(container, 'slot-reel--ones');
    expect(tens.styles.get('--slot-reel-ms')).toBe(`${SLOT_TENS_LAND_MS}ms`);
    expect(ones.styles.get('--slot-reel-ms')).toBe(`${SLOT_ONES_LAND_MS}ms`);
    expect(SLOT_TENS_LAND_MS).toBeLessThan(SLOT_ONES_LAND_MS);
    expect(tens.styles.get('--slot-reel-delay')).toBeUndefined();
    expect(ones.styles.get('--slot-reel-delay')).toBeUndefined();
  });

  it('lands a single-digit number with a leading zero on the tens reel', () => {
    const { container, effect } = setup();
    effect.start();
    stop(effect, { number: 7, label: null, reason: 'normal' });

    const tens = stripOf(container, 'slot-reel--tens');
    const ones = stripOf(container, 'slot-reel--ones');
    expect(offsetOf(tens.style.transform) % 10).toBe(0);
    expect(offsetOf(ones.style.transform) % 10).toBe(7);
    expect(container.find('slot-number').textContent).toBe('7');
  });

  it('shows numbers above 99 as plain text at once, never a partial number', async () => {
    const { timers, container, effect } = setup();
    effect.start();
    const state = stop(effect, { number: 1234, label: 'B', reason: 'milestone' });
    await flush();

    expect(state.settled).toBe(true);
    expect(timers.pending).toBe(0);
    expect(reelsOf(container).hidden).toBe(true);
    expect(container.find('slot').className).toContain('slot--plain');
    expect(container.find('slot-number').textContent).toBe('1234');
    expect(container.find('slot-number').styles.get('--slot-digits')).toBe('4');
    expect(container.find('slot-label').textContent).toBe('B');
    // No reel motion, badge pop, or flash on the plain path.
    const tens = stripOf(container, 'slot-reel--tens');
    const ones = stripOf(container, 'slot-reel--ones');
    expect(tens.className).not.toContain('slot-strip--landing');
    expect(ones.className).not.toContain('slot-strip--landing');
    expect(container.find('slot-flash').className).not.toContain('slot-flash--on');
  });

  it('hides the label badge when the result has no label', () => {
    const { container, effect } = setup();
    effect.start();
    stop(effect, { number: 100, label: null, reason: 'milestone' });

    expect(container.find('slot-number').textContent).toBe('100');
    expect(container.find('slot-label').hidden).toBe(true);
    expect(container.find('slot-label').textContent).toBe('');
  });

  it('with reduced motion, keeps the frames still and shows the plain result at once', async () => {
    const { timers, container, effect } = setup(true);
    effect.start();
    expect(container.find('slot').className).toContain('slot--reduced');
    // The waiting frames carry no digits, so nothing can be misread as a result.
    for (const strip of stripsOf(container)) {
      expect(strip.findAll('slot-cell')).toHaveLength(0);
    }
    expect(timers.pending).toBe(0);

    const state = stop(effect, { number: 47, label: 'G', reason: 'normal' });
    await flush();

    expect(state.settled).toBe(true);
    expect(timers.pending).toBe(0);
    expect(reelsOf(container).hidden).toBe(true);
    expect(container.find('slot').className).toContain('slot--plain');
    expect(container.find('slot-number').textContent).toBe('47');
  });

  describe('dispose()', () => {
    it('is safe before start()', () => {
      const { container, effect } = setup();
      expect(() => effect.dispose()).not.toThrow();
      expect(container.children).toHaveLength(0);
    });

    it('empties the container during the suspense loop and stops the scroll', () => {
      const { timers, container, effect } = setup();
      effect.start();
      effect.dispose();
      expect(container.children).toHaveLength(0);
      expect(timers.pending).toBe(0);
      timers.advance(SLOT_TICK_MS * 5);
      expect(timers.pending).toBe(0);
    });

    it('stops the landing at once: clears the timer and settles the stop', async () => {
      const { timers, container, effect } = setup();
      effect.start();
      const state = stop(effect, { number: 47, label: 'G', reason: 'normal' });

      effect.dispose();
      await flush();

      expect(container.children).toHaveLength(0);
      expect(timers.pending).toBe(0);
      expect(state.settled).toBe(true);
    });

    it('empties the container after settling, and can be called twice', async () => {
      const { timers, container, effect } = setup();
      effect.start();
      stop(effect, { number: 47, label: 'G', reason: 'normal' });
      timers.advance(SLOT_LAND_MS);
      await flush();

      effect.dispose();
      expect(() => effect.dispose()).not.toThrow();
      expect(container.children).toHaveLength(0);
    });
  });
});
