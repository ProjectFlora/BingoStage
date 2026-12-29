import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { en } from '../../i18n/messages/en';
import type { EffectInstance, EffectResult } from '../types';
import {
  createShuffleEffect,
  SHUFFLE_BLINK_MAX_MS,
  SHUFFLE_BLINK_MIN_MS,
  SHUFFLE_LAND_MS,
  shuffleEffect,
} from './shuffleEffect';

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

const G47: EffectResult = { number: 47, label: 'G', reason: 'normal' };

/** A pool of remaining numbers, ascending, as the host gives it. */
const POOL_75 = Array.from({ length: 75 }, (_, i) => i + 1);

function setup(reducedMotion = false, remaining: readonly number[] | null = POOL_75) {
  const timers = fakeTimers();
  const container = new FakeDocument().createElement('div');
  const effect = createShuffleEffect(timers.deps).create({
    container: container as unknown as HTMLElement,
    messages: en,
    reducedMotion,
    // `null` leaves the field out of the context, as a host that does not provide it does.
    ...(remaining === null ? {} : { remaining }),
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

describe('shuffleEffect', () => {
  it('is the DOM effect with id "shuffle" and the murmur, whoosh, and chime cues', () => {
    expect(shuffleEffect.id).toBe('shuffle');
    expect(shuffleEffect.rendering).toBe('dom');
    expect(shuffleEffect.sounds).toEqual({
      loop: 'murmur',
      stop: 'whoosh',
      reveal: 'chime',
    });
  });

  it('adds nothing to the container before start()', () => {
    const { container } = setup();
    expect(container.children).toHaveLength(0);
  });

  it('shows exactly the remaining numbers as a blinking grid on start()', () => {
    const { timers, container, effect } = setup();
    effect.start();

    expect(container.children).toHaveLength(1);
    const stage = container.find('shuffle-stage');
    expect(stage.attributes.get('role')).toBe('img');
    expect(stage.attributes.get('aria-label')).toBe(en.effectDrawing);

    // The acceptance criterion: one cell per remaining number, exactly those numbers, no others.
    const cells = container.findAll('shuffle-cell');
    expect(cells).toHaveLength(POOL_75.length);
    expect(cells.map((cell) => cell.textContent)).toEqual(POOL_75.map(String));

    // The grid shows, the dots fallback does not; the result stays hidden and the mirror empty.
    expect(container.find('shuffle-grid').hidden).toBe(false);
    expect(container.find('shuffle-dots').hidden).toBe(true);
    expect(container.find('shuffle-result').hidden).toBe(true);
    const mirror = container.find('shuffle-shown');
    expect(mirror.hidden).toBe(false);
    expect(mirror.textContent).toBe('');
    // The suspense is pure CSS: no script and no timer runs while the numbers blink.
    expect(timers.pending).toBe(0);
  });

  it('gives every cell an independent blink timing within the range, deterministically', () => {
    const { container, effect } = setup();
    effect.start();

    const cells = container.findAll('shuffle-cell');
    const durations: number[] = [];
    for (const cell of cells) {
      const duration = Number(cell.styles.get('animation-duration')?.replace('ms', ''));
      const delay = Number(cell.styles.get('animation-delay')?.replace('ms', ''));
      expect(duration).toBeGreaterThanOrEqual(SHUFFLE_BLINK_MIN_MS);
      expect(duration).toBeLessThan(SHUFFLE_BLINK_MAX_MS);
      // The negative delay places the cell somewhere inside its first cycle.
      expect(delay).toBeLessThan(0);
      expect(delay).toBeGreaterThanOrEqual(-duration);
      durations.push(duration);
    }
    // The cells do not all blink at the same speed.
    expect(new Set(durations).size).toBeGreaterThan(1);

    // The same pool always blinks the same way: the timings come from the cell index alone.
    const again = setup();
    again.effect.start();
    const cellsAgain = again.container.findAll('shuffle-cell');
    expect(cellsAgain.map((cell) => cell.styles.get('animation-duration'))).toEqual(
      cells.map((cell) => cell.styles.get('animation-duration')),
    );
    expect(cellsAgain.map((cell) => cell.styles.get('animation-delay'))).toEqual(
      cells.map((cell) => cell.styles.get('animation-delay')),
    );
  });

  it('sizes the grid from the pool count, so every number fits the stage', () => {
    // The counts come from the pool alone: a near-square grid (ceil(sqrt(n)) columns, the rows
    // they need). The CSS turns them into fractional tracks that fill the stage, so a large pool
    // shrinks its cells instead of overflowing the stage with clipped rows.
    for (const [count, cols, rows] of [
      [1, 1, 1],
      [10, 4, 3],
      [75, 9, 9],
      [2000, 45, 45],
      [10_000, 100, 100],
    ] as const) {
      const { container, effect } = setup(
        false,
        Array.from({ length: count }, (_, i) => i + 1),
      );
      effect.start();
      const grid = container.find('shuffle-grid');
      expect(grid.styles.get('--shuffle-cols')).toBe(String(cols));
      expect(grid.styles.get('--shuffle-rows')).toBe(String(rows));
      // Every number has a cell, and the grid is no taller than it is wide.
      expect(cols * rows).toBeGreaterThanOrEqual(count);
      expect(rows).toBeLessThanOrEqual(cols);
    }
  });

  it('hands the widest number of the pool to the CSS, so cell text stays inside the cell', () => {
    const { container, effect } = setup(false, [1, 47, 2000, 10_000]);
    effect.start();
    expect(container.find('shuffle-grid').styles.get('--shuffle-cell-digits')).toBe('5');
  });

  it('keeps the grid fit in the shipped CSS', () => {
    // The fake-DOM tests cannot measure a layout, so the fit mechanism is checked in the shipped
    // stylesheet: the tracks are fractions of the stage that shrink below their content, the block
    // is capped for small pools, and the gap and the cell font scale with the grid counts.
    const css = readFileSync(fileURLToPath(new URL('./shuffle.css', import.meta.url)), 'utf8');
    const gridRule = css.match(/\.shuffle-grid\s*\{[^}]*\}/);
    expect(gridRule).not.toBeNull();
    expect(gridRule?.[0]).toContain('minmax(0, 1fr)');
    expect(gridRule?.[0]).toContain('var(--shuffle-cols');
    expect(gridRule?.[0]).toContain('var(--shuffle-rows');
    expect(gridRule?.[0]).toContain('min(100%');
    const cellRule = css.match(/\.shuffle-cell\s*\{[^}]*\}/);
    expect(cellRule).not.toBeNull();
    expect(cellRule?.[0]).toContain('font-size');
    expect(cellRule?.[0]).toContain('var(--shuffle-rows');
    expect(cellRule?.[0]).toContain('var(--shuffle-cols');
  });

  it('falls back to the still dots and no numbers when the host gave none', () => {
    // `null` leaves the field out of the context; an empty array provides it empty.
    for (const remaining of [null, [] as readonly number[]]) {
      const { timers, container, effect } = setup(false, remaining);
      effect.start();

      expect(container.findAll('shuffle-cell')).toHaveLength(0);
      expect(container.find('shuffle-grid').hidden).toBe(true);
      expect(container.find('shuffle-dots').hidden).toBe(false);
      expect(container.findAll('shuffle-dot')).toHaveLength(3);
      expect(container.find('shuffle-stage').attributes.get('aria-label')).toBe(en.effectDrawing);
      expect(timers.pending).toBe(0);
    }
  });

  it('keeps the dots fallback still in the shipped CSS', () => {
    // The fake-DOM tests cannot see CSS animation, and a screenshot cannot show stillness, so the
    // shipped stylesheet is checked directly: no pulse keyframes, and no animation on the dots.
    // The fallback contract in `docs/effects.md` requires a still waiting state.
    const css = readFileSync(fileURLToPath(new URL('./shuffle.css', import.meta.url)), 'utf8');
    expect(css).not.toContain('shuffle-dot-pulse');
    const dotRule = css.match(/\.shuffle-dot\s*\{[^}]*\}/);
    expect(dotRule).not.toBeNull();
    expect(dotRule?.[0]).not.toContain('animation');
  });

  it('lands on exactly the result and settles when the stop sequence ends', async () => {
    const { timers, container, effect } = setup();
    effect.start();
    const state = stop(effect, G47);

    const root = container.find('shuffle');
    expect(root.className).toContain('shuffle--stopping');
    expect(container.find('shuffle-number').textContent).toBe('47');
    expect(container.find('shuffle-label').textContent).toBe('G');
    expect(container.find('shuffle-label').hidden).toBe(false);
    expect(container.find('shuffle-number').styles.get('--shuffle-digits')).toBe('2');
    expect(root.styles.get('--shuffle-land-ms')).toBe(`${SHUFFLE_LAND_MS}ms`);
    // The stage stops announcing "Drawing…"; the mirror stays empty while the result scales up.
    expect(container.find('shuffle-stage').attributes.get('aria-hidden')).toBe('true');
    expect(container.find('shuffle-shown').textContent).toBe('');
    expect(container.find('shuffle-result').hidden).toBe(false);

    // Not settled before the landing duration has passed.
    timers.advance(SHUFFLE_LAND_MS - 1);
    await flush();
    expect(state.settled).toBe(false);

    // Settled after it, with the timer gone and the result announced as one update.
    timers.advance(1);
    await flush();
    expect(state.settled).toBe(true);
    expect(timers.pending).toBe(0);
    expect(container.find('shuffle-shown').textContent).toBe('G 47');
    expect(container.find('shuffle-number').textContent).toBe('47');
  });

  it('settles on the static settled state, so showing the slot again replays nothing', async () => {
    const { timers, container, effect } = setup();
    effect.start();
    stop(effect, G47);

    timers.advance(SHUFFLE_LAND_MS);
    await flush();
    // The stopping class is replaced by the settled one: the dimmed stage and
    // the still cells are static styles, and the result rests without its
    // reveal animation, so a display-mode switch replays nothing (#106).
    expect(container.find('shuffle').className).toBe('shuffle shuffle--settled');
  });

  it('hides the label badge when the result has no label', () => {
    const { timers, container, effect } = setup();
    effect.start();
    stop(effect, { number: 100, label: null, reason: 'milestone' });

    expect(container.find('shuffle-number').textContent).toBe('100');
    expect(container.find('shuffle-label').hidden).toBe(true);
    expect(container.find('shuffle-label').textContent).toBe('');
    timers.advance(SHUFFLE_LAND_MS);
    // The announcement carries the number alone when the result has no label.
    expect(container.find('shuffle-shown').textContent).toBe('100');
  });

  it('passes the digit count to the CSS, so long numbers are sized to fit', () => {
    for (const [value, digits] of [
      [7, '1'],
      [47, '2'],
      [75, '2'],
      [2000, '4'],
    ] as const) {
      const { container, effect } = setup(true);
      effect.start();
      stop(effect, { number: value, label: null, reason: 'normal' });
      expect(container.find('shuffle-number').styles.get('--shuffle-digits')).toBe(digits);
    }
  });

  it('with reduced motion, keeps the grid still and shows the result at once', async () => {
    const { timers, container, effect } = setup(true);
    effect.start();
    expect(container.find('shuffle').className).toContain('shuffle--reduced');
    expect(timers.pending).toBe(0);

    const state = stop(effect, G47);
    await flush();

    expect(state.settled).toBe(true);
    expect(timers.pending).toBe(0);
    const root = container.find('shuffle');
    expect(root.className).toContain('shuffle--instant');
    expect(root.className).not.toContain('shuffle--stopping');
    expect(container.find('shuffle-number').textContent).toBe('47');
    expect(container.find('shuffle-stage').attributes.get('aria-hidden')).toBe('true');
    expect(container.find('shuffle-result').hidden).toBe(false);
    // The result is visible at once, so it is announced at once, as one update.
    expect(container.find('shuffle-shown').textContent).toBe('G 47');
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

    it('announces nothing when the stop is cancelled before the result is visible', async () => {
      const { timers, container, effect } = setup();
      effect.start();
      const mirror = container.find('shuffle-shown');
      stop(effect, G47);

      effect.dispose();
      await flush();

      // The landing timer is cleared, so the mirror keeps its empty text: a cancelled stop does
      // not announce a result nobody sees.
      expect(mirror.textContent).toBe('');
      expect(timers.pending).toBe(0);
      expect(container.children).toHaveLength(0);
    });

    it('empties the container after settling, and can be called twice', async () => {
      const { timers, container, effect } = setup();
      effect.start();
      stop(effect, G47);
      timers.advance(SHUFFLE_LAND_MS);
      await flush();

      effect.dispose();
      expect(() => effect.dispose()).not.toThrow();
      expect(container.children).toHaveLength(0);
    });
  });
});
