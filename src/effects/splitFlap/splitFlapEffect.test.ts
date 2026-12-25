import { describe, expect, it } from 'vitest';
import { en } from '../../i18n/messages/en';
import type { EffectInstance, EffectResult } from '../types';
import {
  createSplitFlapEffect,
  settleFlipTimesMs,
  splitFlapEffect,
  SPLITFLAP_FLIP_MS,
  SPLITFLAP_GLOW_MS,
  SPLITFLAP_LABEL_CYCLE,
  SPLITFLAP_SETTLE_FIRST_MS,
  SPLITFLAP_SETTLE_FLIPS,
  SPLITFLAP_SETTLE_GROWTH,
  SPLITFLAP_SETTLE_MS,
  SPLITFLAP_TILE_STAGGER_MS,
  SPLITFLAP_TICK_MS,
  tileSettleMs,
} from './splitFlapEffect';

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

function setup(reducedMotion = false) {
  const timers = fakeTimers();
  const container = new FakeDocument().createElement('div');
  const effect = createSplitFlapEffect(timers.deps).create({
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

const tilesOf = (container: FakeElement) =>
  container.findAll('split-flap-tile').map((tile) => tile.find('split-flap-glyph'));
const glyphOf = (container: FakeElement, tileClass: string) =>
  container.find(tileClass).find('split-flap-glyph').textContent;

/**
 * The moment tile `index`'s landing flip happens, in milliseconds from the stop request: the
 * flip intervals summed, without the leaf sweep that {@link tileSettleMs} adds.
 */
const landingMs = (index: number) => tileSettleMs(index) - SPLITFLAP_FLIP_MS;

describe('splitFlapEffect', () => {
  it('is the DOM effect with id "split-flap", timed flap clacks, and a reveal chime, and no loop', () => {
    expect(splitFlapEffect.id).toBe('split-flap');
    expect(splitFlapEffect.rendering).toBe('dom');
    expect(splitFlapEffect.sounds).toEqual({
      stop: settleFlipTimesMs().map((atMs) => ({ sound: 'flap', atMs })),
      reveal: 'chime',
    });
  });

  it('thins the clacks out: one per flip of every tile, growing intervals, all before the settle', () => {
    const times = settleFlipTimesMs();
    // One clack per flip of each of the three tiles.
    expect(times).toHaveLength(3 * SPLITFLAP_SETTLE_FLIPS);
    // A result shown at once settles at once, so no clack may start at or before the stop,
    // and none sounds after the effect has settled.
    for (const atMs of times) {
      expect(atMs).toBeGreaterThan(0);
      expect(atMs).toBeLessThan(SPLITFLAP_SETTLE_MS);
    }
    // The clatter thins out per tile: within a tile, every gap between consecutive flips is
    // longer than the previous one.
    for (let tile = 0; tile < 3; tile++) {
      const tileTimes = times.slice(
        tile * SPLITFLAP_SETTLE_FLIPS,
        (tile + 1) * SPLITFLAP_SETTLE_FLIPS,
      );
      for (let i = 2; i < tileTimes.length; i++) {
        const gap = (tileTimes[i] ?? 0) - (tileTimes[i - 1] ?? 0);
        const previousGap = (tileTimes[i - 1] ?? 0) - (tileTimes[i - 2] ?? 0);
        expect(gap).toBeGreaterThan(previousGap);
      }
    }
  });

  it('never speeds a tile up at the stop: the first settle flip is at least a suspense tick later, and the flips decelerate', () => {
    // The suspense flips a digit tile every SPLITFLAP_TICK_MS. Pressing Stop must not make it
    // burst faster: the first settle flip comes at least a tick later, and the intervals grow.
    const times = settleFlipTimesMs();
    const firstFlip = times[0] ?? 0;
    expect(firstFlip).toBeGreaterThanOrEqual(SPLITFLAP_TICK_MS);
    expect(firstFlip).toBe(SPLITFLAP_SETTLE_FIRST_MS);
    const firstGap = (times[1] ?? 0) - firstFlip;
    const secondGap = (times[2] ?? 0) - (times[1] ?? 0);
    expect(secondGap).toBeGreaterThan(firstGap);
    expect(secondGap / firstGap).toBeCloseTo(SPLITFLAP_SETTLE_GROWTH, 1);
  });

  it('settles the tiles left to right: label first, then tens, then ones', () => {
    expect(tileSettleMs(0)).toBeLessThan(tileSettleMs(1));
    expect(tileSettleMs(1)).toBeLessThan(tileSettleMs(2));
    expect(tileSettleMs(1) - tileSettleMs(0)).toBeCloseTo(SPLITFLAP_TILE_STAGGER_MS);
    expect(tileSettleMs(2) - tileSettleMs(1)).toBeCloseTo(SPLITFLAP_TILE_STAGGER_MS);
  });

  it('adds nothing to the container before start()', () => {
    const { container } = setup();
    expect(container.children).toHaveLength(0);
  });

  it('builds three hidden tiles in a labelled frame, with first glyphs, on start()', () => {
    const { timers, container, effect } = setup();
    effect.start();

    expect(container.children).toHaveLength(1);
    const frame = container.find('split-flap-frame');
    expect(frame.attributes.get('role')).toBe('img');
    expect(frame.attributes.get('aria-label')).toBe(en.effectDrawing);
    const tiles = container.findAll('split-flap-tile');
    expect(tiles).toHaveLength(3);
    for (const tile of tiles) {
      // The flipping glyphs carry no meaning until they land; the mirror announces the result.
      expect(tile.attributes.get('aria-hidden')).toBe('true');
    }
    // The label tile starts at the first cycle glyph; the ones tile starts ahead of the tens,
    // so the digit tiles never flip in lockstep.
    expect(glyphOf(container, 'split-flap-tile--label')).toBe(SPLITFLAP_LABEL_CYCLE[0]);
    expect(glyphOf(container, 'split-flap-tile--tens')).toBe('0');
    expect(glyphOf(container, 'split-flap-tile--ones')).toBe('7');
    expect(timers.pending).toBe(1);
  });

  it('flips the digit tiles every tick and the label tile every second tick, indefinitely', () => {
    const { timers, container, effect } = setup();
    effect.start();
    const leaf = container.find('split-flap-tile--tens').find('split-flap-leaf');
    expect(leaf.className).not.toContain('split-flap-leaf--flip');

    timers.advance(SPLITFLAP_TICK_MS);
    expect(glyphOf(container, 'split-flap-tile--tens')).toBe('1');
    expect(glyphOf(container, 'split-flap-tile--ones')).toBe('8');
    // The label tile advances every second tick.
    expect(glyphOf(container, 'split-flap-tile--label')).toBe(SPLITFLAP_LABEL_CYCLE[0]);
    expect(leaf.className).toContain('split-flap-leaf--flip');

    timers.advance(SPLITFLAP_TICK_MS);
    expect(glyphOf(container, 'split-flap-tile--tens')).toBe('2');
    expect(glyphOf(container, 'split-flap-tile--label')).toBe(SPLITFLAP_LABEL_CYCLE[1]);

    // Well past many cycles: the glyphs stay inside their cycles and the chain keeps running.
    for (let i = 0; i < 100; i++) {
      timers.advance(SPLITFLAP_TICK_MS);
    }
    expect(timers.pending).toBe(1);
    const tens = glyphOf(container, 'split-flap-tile--tens');
    expect(tens).toMatch(/[0-9]/);
    const label = glyphOf(container, 'split-flap-tile--label');
    expect(SPLITFLAP_LABEL_CYCLE).toContain(label);
  });

  it('lands exactly on the result: the tiles settle left to right and the frame glows last', async () => {
    const { timers, container, effect } = setup();
    effect.start();
    for (let i = 0; i < 3; i++) {
      timers.advance(SPLITFLAP_TICK_MS);
    }
    const state = stop(effect, { number: 47, label: 'G', reason: 'normal' });

    // The label tile lands first, on the result's label; the digit tiles are still flipping.
    timers.advance(landingMs(0));
    expect(glyphOf(container, 'split-flap-tile--label')).toBe('G');
    expect(glyphOf(container, 'split-flap-tile--tens')).not.toBe('4');
    expect(glyphOf(container, 'split-flap-tile--ones')).not.toBe('7');
    await flush();
    expect(state.settled).toBe(false);

    // Then the tens, then the ones: each on its exact digit.
    timers.advance(SPLITFLAP_TILE_STAGGER_MS);
    expect(glyphOf(container, 'split-flap-tile--tens')).toBe('4');
    expect(glyphOf(container, 'split-flap-tile--ones')).not.toBe('7');
    timers.advance(SPLITFLAP_TILE_STAGGER_MS);
    expect(glyphOf(container, 'split-flap-tile--ones')).toBe('7');

    // The frame glows once the last tile has settled, after its leaf sweep.
    timers.advance(SPLITFLAP_FLIP_MS);
    expect(container.find('split-flap').className).toContain('split-flap--glowing');
    expect(state.settled).toBe(false);

    // The stop settles after the glow: the mirror announces the result, and nothing is pending.
    timers.advance(SPLITFLAP_GLOW_MS);
    await flush();
    expect(state.settled).toBe(true);
    expect(timers.pending).toBe(0);
    const mirror = container.find('split-flap-mirror');
    expect(mirror.attributes.get('aria-live')).toBe('polite');
    expect(mirror.textContent).toBe('G 47');
    // The frame stops announcing "Drawing…".
    expect(container.find('split-flap-frame').attributes.get('aria-hidden')).toBe('true');
    // The tiles stay visible as the number; the plain display stays hidden in tile mode.
    expect(container.find('split-flap-frame').hidden).toBe(false);
    expect(container.find('split-flap-plain').hidden).toBe(true);
  });

  it('announces the result as one mirror update, empty until it is visible', () => {
    const { timers, container, effect } = setup();
    effect.start();
    const mirror = container.find('split-flap-mirror');
    expect(mirror.textContent).toBe('');
    stop(effect, { number: 47, label: 'G', reason: 'normal' });
    // Mid-landing the mirror is still empty: the result is not fully visible yet.
    timers.advance(landingMs(2));
    expect(mirror.textContent).toBe('');
    timers.advance(SPLITFLAP_FLIP_MS + SPLITFLAP_GLOW_MS);
    expect(mirror.textContent).toBe('G 47');
  });

  it('settles a number below 10 with a blank tens tile and a null label with a blank label tile', async () => {
    const { timers, container, effect } = setup();
    effect.start();
    const state = stop(effect, { number: 7, label: null, reason: 'normal' });
    timers.advance(SPLITFLAP_SETTLE_MS);
    await flush();

    expect(state.settled).toBe(true);
    expect(glyphOf(container, 'split-flap-tile--label')).toBe('');
    expect(glyphOf(container, 'split-flap-tile--tens')).toBe('');
    expect(glyphOf(container, 'split-flap-tile--ones')).toBe('7');
    expect(container.find('split-flap-mirror').textContent).toBe('7');
  });

  it('shows numbers above 99 as plain text at once, never a partial number', async () => {
    const { timers, container, effect } = setup();
    effect.start();
    const state = stop(effect, { number: 1234, label: 'B', reason: 'milestone' });
    await flush();

    expect(state.settled).toBe(true);
    expect(timers.pending).toBe(0);
    expect(container.find('split-flap-frame').hidden).toBe(true);
    expect(container.find('split-flap-plain').hidden).toBe(false);
    expect(container.find('split-flap-plain-number').textContent).toBe('1234');
    expect(container.find('split-flap-plain-number').styles.get('--splitflap-digits')).toBe('4');
    expect(container.find('split-flap-plain-label').textContent).toBe('B');
    expect(container.find('split-flap-plain-label').hidden).toBe(false);
    // No tile landing and no glow on the plain path.
    expect(glyphOf(container, 'split-flap-tile--tens')).toBe('0');
    expect(container.find('split-flap').className).not.toContain('split-flap--glowing');
  });

  it('hides the plain label when the fallback result has no label', () => {
    const { container, effect } = setup();
    effect.start();
    stop(effect, { number: 100, label: null, reason: 'milestone' });

    expect(container.find('split-flap-plain-number').textContent).toBe('100');
    expect(container.find('split-flap-plain-label').hidden).toBe(true);
    expect(container.find('split-flap-plain-label').textContent).toBe('');
  });

  it('shows a non-integer number as plain text at once', async () => {
    const { timers, container, effect } = setup();
    effect.start();
    const state = stop(effect, { number: 47.5, label: 'G', reason: 'normal' });
    await flush();

    expect(state.settled).toBe(true);
    expect(timers.pending).toBe(0);
    expect(container.find('split-flap-plain-number').textContent).toBe('47.5');
  });

  it('with reduced motion, keeps the tiles still and shows the result at once', async () => {
    const { timers, container, effect } = setup(true);
    effect.start();
    expect(container.find('split-flap').className).toContain('split-flap--reduced');
    // The still tiles carry no glyphs, so nothing can be misread as a result.
    for (const glyph of tilesOf(container)) {
      expect(glyph.textContent).toBe('');
    }
    expect(timers.pending).toBe(0);

    const state = stop(effect, { number: 47, label: 'G', reason: 'normal' });
    await flush();

    expect(state.settled).toBe(true);
    expect(timers.pending).toBe(0);
    expect(glyphOf(container, 'split-flap-tile--label')).toBe('G');
    expect(glyphOf(container, 'split-flap-tile--tens')).toBe('4');
    expect(glyphOf(container, 'split-flap-tile--ones')).toBe('7');
    expect(container.find('split-flap-mirror').textContent).toBe('G 47');
    // No glow on the reduced-motion path.
    expect(container.find('split-flap').className).not.toContain('split-flap--glowing');
  });

  it('with reduced motion, shows numbers the tiles cannot show as plain text at once', async () => {
    const { timers, container, effect } = setup(true);
    effect.start();
    const state = stop(effect, { number: 1234, label: 'B', reason: 'milestone' });
    await flush();

    expect(state.settled).toBe(true);
    expect(timers.pending).toBe(0);
    expect(container.find('split-flap-frame').hidden).toBe(true);
    expect(container.find('split-flap-plain-number').textContent).toBe('1234');
  });

  describe('dispose()', () => {
    it('is safe before start()', () => {
      const { container, effect } = setup();
      expect(() => effect.dispose()).not.toThrow();
      expect(container.children).toHaveLength(0);
    });

    it('empties the container during the suspense loop and stops the flipping', () => {
      const { timers, container, effect } = setup();
      effect.start();
      effect.dispose();
      expect(container.children).toHaveLength(0);
      expect(timers.pending).toBe(0);
      timers.advance(SPLITFLAP_TICK_MS * 5);
      expect(timers.pending).toBe(0);
    });

    it('stops the landing at once: clears every settle timer and settles the stop', async () => {
      const { timers, container, effect } = setup();
      effect.start();
      const state = stop(effect, { number: 47, label: 'G', reason: 'normal' });
      // Partway through the settle: some flips have run, the rest are pending.
      timers.advance(landingMs(0));
      expect(timers.pending).toBeGreaterThan(0);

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
      timers.advance(SPLITFLAP_SETTLE_MS);
      await flush();

      effect.dispose();
      expect(() => effect.dispose()).not.toThrow();
      expect(container.children).toHaveLength(0);
    });
  });
});
