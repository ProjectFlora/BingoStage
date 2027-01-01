import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { en } from '../../i18n/messages/en';
import { resolveEffectSounds, type EffectInstance, type EffectResult } from '../types';
import {
  createSplitFlapEffect,
  labelFitsTile,
  lastTileSettleMs,
  settleFlipTimesMs,
  settleMs,
  splitFlapEffect,
  splitFlapTileCount,
  SPLITFLAP_FLIP_MS,
  SPLITFLAP_GLOW_MS,
  SPLITFLAP_LABEL_CYCLE,
  SPLITFLAP_LAST_TILE_SETTLE_MS,
  SPLITFLAP_MAX_DIGITS,
  SPLITFLAP_SETTLE_FIRST_MS,
  SPLITFLAP_SETTLE_FLIPS,
  SPLITFLAP_SETTLE_GROWTH,
  SPLITFLAP_SETTLE_MS,
  SPLITFLAP_TICK_MS,
  SPLITFLAP_TILE_STAGGER_MS,
  SPLITFLAP_LABEL_TICK_EVERY,
  tileFirstSettleMs,
  tileSettleMs,
  tileSuspensePeriodMs,
  type SplitFlapEffectDeps,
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
  /** The layout rect the effect measures glyphs against; the test sets it to fake a layout. */
  rect = { left: 0, top: 0, width: 0, height: 0 };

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

  getBoundingClientRect(): { left: number; top: number; width: number; height: number } {
    return this.rect;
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

function setup(
  reducedMotion = false,
  poolMax?: number,
  extraDeps: Partial<SplitFlapEffectDeps> = {},
) {
  const timers = fakeTimers();
  const container = new FakeDocument().createElement('div');
  const effect = createSplitFlapEffect({ ...timers.deps, ...extraDeps }).create({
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

const tilesOf = (container: FakeElement) =>
  container.findAll('split-flap-tile').map((tile) => tile.find('split-flap-glyph'));
const glyphOf = (container: FakeElement, tileClass: string) =>
  container.find(tileClass).find('split-flap-glyph').textContent;

/**
 * The moment tile `index`'s landing flip happens, in milliseconds from the stop request: the
 * tile's last flip time in the shared schedule, without the leaf sweep that {@link tileSettleMs}
 * adds.
 */
const landingMs = (index: number) =>
  settleFlipTimesMs()[index * SPLITFLAP_SETTLE_FLIPS + SPLITFLAP_SETTLE_FLIPS - 1] ?? 0;

describe('splitFlapEffect', () => {
  it('is the DOM effect with id "split-flap", timed flap clacks, and a reveal chime, and no loop', () => {
    expect(splitFlapEffect.id).toBe('split-flap');
    expect(splitFlapEffect.rendering).toBe('dom');
    expect(resolveEffectSounds(splitFlapEffect.sounds, {})).toEqual({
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

  it('never speeds a tile up at the stop: the first settle flip of each tile waits its suspense period, and the flips decelerate', () => {
    // The suspense flips a digit tile every SPLITFLAP_TICK_MS and the label tile every
    // SPLITFLAP_LABEL_TICK_EVERY ticks. Pressing Stop must not make any tile burst faster: its
    // first settle flip comes no sooner than one suspense period after its staggered start, and
    // the intervals grow from there.
    const times = settleFlipTimesMs();
    for (let tile = 0; tile < 3; tile++) {
      const tileTimes = times.slice(
        tile * SPLITFLAP_SETTLE_FLIPS,
        (tile + 1) * SPLITFLAP_SETTLE_FLIPS,
      );
      const start = tile * SPLITFLAP_TILE_STAGGER_MS;
      expect(tileTimes[0]).toBeGreaterThanOrEqual(start + tileSuspensePeriodMs(tile));
      for (let i = 2; i < tileTimes.length; i++) {
        const gap = (tileTimes[i] ?? 0) - (tileTimes[i - 1] ?? 0);
        const previousGap = (tileTimes[i - 1] ?? 0) - (tileTimes[i - 2] ?? 0);
        // The flips decelerate by the constant growth factor.
        expect(gap).toBeGreaterThan(previousGap);
        expect(gap / previousGap).toBeCloseTo(SPLITFLAP_SETTLE_GROWTH, 1);
      }
    }
    // The settle floor is the slowest tile's (label) suspense period, so every tile's first
    // interval is at least it and all tiles share one set of settle intervals.
    expect(SPLITFLAP_SETTLE_FIRST_MS).toBe(SPLITFLAP_TICK_MS * SPLITFLAP_LABEL_TICK_EVERY);
    expect(times[0]).toBe(SPLITFLAP_SETTLE_FIRST_MS);
    expect(times[SPLITFLAP_SETTLE_FLIPS]).toBe(
      SPLITFLAP_TILE_STAGGER_MS + SPLITFLAP_SETTLE_FIRST_MS,
    );
  });

  describe('pool-sized tiles', () => {
    it('counts the tiles from the pool max: the label tile plus one per digit, capped', () => {
      expect(splitFlapTileCount(undefined)).toBe(3);
      expect(splitFlapTileCount(75)).toBe(3);
      expect(splitFlapTileCount(999)).toBe(4);
      expect(splitFlapTileCount(9999)).toBe(1 + SPLITFLAP_MAX_DIGITS);
      // The engine allows pools up to 10,000 numbers; beyond four digits the tiles cap.
      expect(splitFlapTileCount(99_999)).toBe(1 + SPLITFLAP_MAX_DIGITS);
      expect(splitFlapTileCount(-1)).toBe(3);
    });

    it('tells which single glyphs fit a tile: narrow labels yes, full-width glyphs no', () => {
      // The B I N G O column labels and the other narrow scripts keep the tiles...
      for (const label of ['B', 'I', 'N', 'G', 'O', '7', 'a', 'Z', 'Б', 'ｱ']) {
        expect(labelFitsTile(label)).toBe(true);
      }
      // ...while a glyph a full em wide at the tile font is wider than any tile at any count.
      for (const label of ['漢', 'い', 'Ｂ', '한', '\u{1F600}', '\u{20000}']) {
        expect(labelFitsTile(label)).toBe(false);
      }
    });

    it('keeps the standard timings and stretches the schedule with more tiles', () => {
      // The standard display keeps its original settle and glow timings...
      expect(SPLITFLAP_LAST_TILE_SETTLE_MS).toBe(lastTileSettleMs(3));
      expect(SPLITFLAP_SETTLE_MS).toBe(settleMs(3));
      expect(settleFlipTimesMs()).toEqual(settleFlipTimesMs(3));
      // ...and every extra tile adds its own staggered flips, the ones tile settling last.
      expect(settleFlipTimesMs(4)).toHaveLength(4 * SPLITFLAP_SETTLE_FLIPS);
      expect(lastTileSettleMs(4)).toBeGreaterThan(lastTileSettleMs(3));
      expect(settleMs(4)).toBe(Math.round(lastTileSettleMs(4)) + SPLITFLAP_GLOW_MS);
    });

    it('gives the clacks the tile count of the pool', () => {
      expect(resolveEffectSounds(splitFlapEffect.sounds, { poolMax: 999 }).stop).toEqual(
        settleFlipTimesMs(4).map((atMs) => ({ sound: 'flap', atMs })),
      );
    });

    it('builds one digit tile per pool digit, most significant first', () => {
      const { container, effect } = setup(false, 999);
      effect.start();
      expect(container.find('split-flap').styles.get('--splitflap-tile-count')).toBe('4');
      const tiles = container.findAll('split-flap-tile');
      expect(tiles.map((tile) => tile.className)).toEqual([
        'split-flap-tile split-flap-tile--label',
        'split-flap-tile split-flap-tile--hundreds',
        'split-flap-tile split-flap-tile--tens',
        'split-flap-tile split-flap-tile--ones',
      ]);
    });

    it('caps the digit tiles at four digits, however large the pool', () => {
      const { container, effect } = setup(false, 99_999);
      effect.start();
      expect(container.findAll('split-flap-tile')).toHaveLength(1 + SPLITFLAP_MAX_DIGITS);
    });

    it('starts each digit tile a few glyphs ahead of the one before it', () => {
      const { container, effect } = setup(false, 999);
      effect.start();
      expect(glyphOf(container, 'split-flap-tile--hundreds')).toBe('0');
      expect(glyphOf(container, 'split-flap-tile--tens')).toBe('7');
      expect(glyphOf(container, 'split-flap-tile--ones')).toBe('4');
    });

    it('settles the extra tiles left to right and lands 42 on blank, four, and two', async () => {
      const { timers, container, effect } = setup(false, 999);
      effect.start();
      const state = stop(effect, { number: 42, label: null, reason: 'normal' });
      // The last landing flip is the ones tile's, the last of the four tiles'.
      const lastLanding = settleFlipTimesMs(4)[4 * SPLITFLAP_SETTLE_FLIPS - 1] ?? 0;
      timers.advance(lastLanding);
      // 42 on four tiles reads " 42": the hundreds place stays blank, like a real board.
      expect(glyphOf(container, 'split-flap-tile--hundreds')).toBe('');
      expect(glyphOf(container, 'split-flap-tile--tens')).toBe('4');
      expect(glyphOf(container, 'split-flap-tile--ones')).toBe('2');
      timers.advance(lastTileSettleMs(4) - lastLanding);
      expect(container.find('split-flap').className).toContain('split-flap--glowing');
      timers.advance(settleMs(4) - lastTileSettleMs(4));
      await flush();
      expect(state.settled).toBe(true);
      expect(container.find('split-flap').className).toContain('split-flap--settled');
      expect(container.find('split-flap-mirror').textContent).toBe('42');
    });

    it('keeps every place above the number blank', async () => {
      const { timers, container, effect } = setup(false, 9999);
      effect.start();
      stop(effect, { number: 7, label: 'B', reason: 'normal' });
      const lastLanding = settleFlipTimesMs(5)[5 * SPLITFLAP_SETTLE_FLIPS - 1] ?? 0;
      timers.advance(lastLanding);
      expect(glyphOf(container, 'split-flap-tile--thousands')).toBe('');
      expect(glyphOf(container, 'split-flap-tile--hundreds')).toBe('');
      expect(glyphOf(container, 'split-flap-tile--tens')).toBe('');
      expect(glyphOf(container, 'split-flap-tile--ones')).toBe('7');
    });

    it('shows the plain display for a number the tiles cannot hold', async () => {
      const { timers, container, effect } = setup(false, 999);
      effect.start();
      const state = stop(effect, { number: 1000, label: null, reason: 'normal' });
      await flush();
      expect(state.settled).toBe(true);
      expect(timers.pending).toBe(0);
      expect(container.find('split-flap-frame').hidden).toBe(true);
      expect(container.find('split-flap-plain').hidden).toBe(false);
      expect(container.find('split-flap-plain-number').textContent).toBe('1000');
    });

    it('shows a full-width label on the plain display instead of clipping it in a tile', async () => {
      const { timers, container, effect } = setup(false, 9999);
      effect.start();
      // A single CJK glyph is a full em wide at the tile font: wider than the narrowed tiles of
      // a four-digit pool, so the plain display shows it instead of a clipped tile.
      const state = stop(effect, { number: 4821, label: '漢', reason: 'normal' });
      await flush();
      expect(state.settled).toBe(true);
      expect(timers.pending).toBe(0);
      expect(container.find('split-flap-frame').hidden).toBe(true);
      expect(container.find('split-flap-plain').hidden).toBe(false);
      expect(container.find('split-flap-plain-label').textContent).toBe('漢');
      expect(container.find('split-flap-plain-label').hidden).toBe(false);
      expect(container.find('split-flap-plain-number').textContent).toBe('4821');
      expect(container.find('split-flap-mirror').textContent).toBe('漢 4821');
    });

    it('routes a glyph the font draws wider than the tile to the plain display, measured at the tile', async () => {
      const { timers, container, effect } = setup(false, 9999);
      effect.start();
      // The five tiles of a four-digit pool narrow to 76.8px each in a 500×500 square stage, and
      // a bold system font draws `W` about 97px wide at the shrunk tile font — wider than the
      // 0.83em the CSS font sizing assumes, so the static width table lets it through. Measured
      // against the tile it cannot fit: the plain display shows it instead of a clipped tile.
      const labelTile = container.find('split-flap-tile--label');
      labelTile.rect = { left: 0, top: 0, width: 76.8, height: 140 };
      labelTile.find('split-flap-glyph').rect = { left: 0, top: 0, width: 97.08, height: 92 };
      const state = stop(effect, { number: 4821, label: 'W', reason: 'normal' });
      await flush();
      expect(state.settled).toBe(true);
      expect(timers.pending).toBe(0);
      expect(container.find('split-flap-frame').hidden).toBe(true);
      expect(container.find('split-flap-plain').hidden).toBe(false);
      expect(container.find('split-flap-plain-label').textContent).toBe('W');
      expect(container.find('split-flap-plain-number').textContent).toBe('4821');
      expect(container.find('split-flap-mirror').textContent).toBe('W 4821');
    });

    it('keeps the tiles for a glyph the measurement says fits the tile', () => {
      const { timers, container, effect } = setup(false, 9999);
      effect.start();
      // The same `W` in a font that draws it narrower than the tile keeps the tiles' look: the
      // measurement, not the static table, decides.
      const labelTile = container.find('split-flap-tile--label');
      labelTile.rect = { left: 0, top: 0, width: 76.8, height: 140 };
      labelTile.find('split-flap-glyph').rect = { left: 0, top: 0, width: 60, height: 92 };
      stop(effect, { number: 4821, label: 'W', reason: 'normal' });
      // The label tile is the first to land: at its landing flip the tile shows the label.
      timers.advance(settleFlipTimesMs(5)[SPLITFLAP_SETTLE_FLIPS - 1] ?? 0);
      expect(glyphOf(container, 'split-flap-tile--label')).toBe('W');
      expect(container.find('split-flap-frame').hidden).toBe(false);
    });

    it('rechecks a label the no-layout fallback let through when the tile becomes measurable again', async () => {
      // Board mode hides the projection's main column, so a stop there has no layout to measure
      // against: the static table decides, and it lets `W` through. When the operator switches
      // back to effect mode the tile becomes measurable, and a bold face drawing `W` wider than
      // the tile must land on the plain display instead of a clipped tile.
      let onResize: (() => void) | null = null;
      const triggerLabelResize = (): void => onResize?.();
      const { timers, container, effect } = setup(false, 9999, {
        watchLabelTile: (_tile, callback) => {
          onResize = callback;
          return () => {
            onResize = null;
          };
        },
      });
      effect.start();
      // Every rect is zero width: the stop decides with the table, which keeps `W` on the tiles.
      const state = stop(effect, { number: 4821, label: 'W', reason: 'normal' });
      timers.advance(settleMs(5));
      await flush();
      expect(state.settled).toBe(true);
      expect(glyphOf(container, 'split-flap-tile--label')).toBe('W');
      expect(container.find('split-flap-frame').hidden).toBe(false);
      // Back to effect mode: the five tiles narrow to 77.66px each, and the bold face draws `W`
      // about 98px wide — wider than the tile, so the recheck moves it to the plain display.
      const labelTile = container.find('split-flap-tile--label');
      labelTile.rect = { left: 0, top: 0, width: 77.66, height: 140 };
      labelTile.find('split-flap-glyph').rect = { left: 0, top: 0, width: 98.16, height: 92 };
      triggerLabelResize();
      expect(container.find('split-flap-frame').hidden).toBe(true);
      expect(container.find('split-flap-plain').hidden).toBe(false);
      expect(container.find('split-flap-plain-label').textContent).toBe('W');
      expect(container.find('split-flap-plain-number').textContent).toBe('4821');
    });

    it('keeps the tiles when the recheck measures the label as fitting', async () => {
      // The same board-mode stop, but a font that draws the glyph narrower than the tile: the
      // recheck keeps the tiles' look instead of forcing the plain display.
      let onResize: (() => void) | null = null;
      const triggerLabelResize = (): void => onResize?.();
      const { timers, container, effect } = setup(false, 9999, {
        watchLabelTile: (_tile, callback) => {
          onResize = callback;
          return () => {
            onResize = null;
          };
        },
      });
      effect.start();
      const state = stop(effect, { number: 4821, label: 'W', reason: 'normal' });
      timers.advance(settleMs(5));
      await flush();
      expect(state.settled).toBe(true);
      const labelTile = container.find('split-flap-tile--label');
      labelTile.rect = { left: 0, top: 0, width: 77.66, height: 140 };
      labelTile.find('split-flap-glyph').rect = { left: 0, top: 0, width: 60, height: 92 };
      triggerLabelResize();
      expect(container.find('split-flap-frame').hidden).toBe(false);
      expect(container.find('split-flap-plain').hidden).toBe(true);
    });

    it('stops watching the label tile once the result has moved to the plain display', async () => {
      // After the recheck switches to the plain display the watch is torn down: a further size
      // change must not re-measure or flip the presentation again.
      let onResize: (() => void) | null = null;
      let watching = false;
      const triggerLabelResize = (): void => onResize?.();
      const { timers, container, effect } = setup(false, 9999, {
        watchLabelTile: (_tile, callback) => {
          watching = true;
          onResize = callback;
          return () => {
            watching = false;
            onResize = null;
          };
        },
      });
      effect.start();
      expect(watching).toBe(true);
      const state = stop(effect, { number: 4821, label: 'W', reason: 'normal' });
      timers.advance(settleMs(5));
      await flush();
      expect(state.settled).toBe(true);
      const labelTile = container.find('split-flap-tile--label');
      labelTile.rect = { left: 0, top: 0, width: 77.66, height: 140 };
      labelTile.find('split-flap-glyph').rect = { left: 0, top: 0, width: 98.16, height: 92 };
      triggerLabelResize();
      expect(container.find('split-flap-plain').hidden).toBe(false);
      expect(watching).toBe(false);
      expect(onResize).toBeNull();
    });

    it('finishes the stop at once when a no-layout stop is re-shown before it settles', async () => {
      // A board-mode stop re-shown while the tiles are still settling: the recheck moves the
      // too-wide label to the plain display, and the stop finishes at once like a result shown
      // at once does — the landing timers are canceled, so no clacks sound after the result is
      // visible, the mirror announces the result instead of waiting for the settle timer, and
      // the pending stop resolves so the draw leaves its revealing phase.
      let onResize: (() => void) | null = null;
      const triggerLabelResize = (): void => onResize?.();
      const { timers, container, effect } = setup(false, 9999, {
        watchLabelTile: (_tile, callback) => {
          onResize = callback;
          return () => {
            onResize = null;
          };
        },
      });
      effect.start();
      // The stop decides with the static table, which keeps `W` on the tiles, and is still
      // settling partway through: the promise is pending and the landing timers run.
      const state = stop(effect, { number: 4821, label: 'W', reason: 'normal' });
      timers.advance(settleFlipTimesMs(5)[SPLITFLAP_SETTLE_FLIPS - 1] ?? 0);
      expect(state.settled).toBe(false);
      expect(timers.pending).toBeGreaterThan(0);
      // Back to effect mode mid-settle: the bold face draws `W` wider than the tile.
      const labelTile = container.find('split-flap-tile--label');
      labelTile.rect = { left: 0, top: 0, width: 77.66, height: 140 };
      labelTile.find('split-flap-glyph').rect = { left: 0, top: 0, width: 98.16, height: 92 };
      triggerLabelResize();
      expect(container.find('split-flap-frame').hidden).toBe(true);
      expect(container.find('split-flap-plain').hidden).toBe(false);
      expect(container.find('split-flap-plain-label').textContent).toBe('W');
      expect(container.find('split-flap-plain-number').textContent).toBe('4821');
      // The result is announced at once, not with the settle timer, and the landing timers are
      // canceled: advancing past the settle time fires nothing and changes nothing.
      expect(container.find('split-flap-mirror').textContent).toBe('W 4821');
      expect(timers.pending).toBe(0);
      timers.advance(settleMs(5));
      expect(timers.pending).toBe(0);
      // The pending stop resolved at the recheck, so the draw is settled once the microtasks
      // run, and the display rests on the settled state.
      await flush();
      expect(state.settled).toBe(true);
      expect(container.find('split-flap').className).toContain('split-flap--settled');
      expect(container.find('split-flap-mirror').textContent).toBe('W 4821');
    });

    it('builds empty tiles per pool digit under reduced motion', () => {
      const { container, effect } = setup(true, 999);
      effect.start();
      const tiles = container.findAll('split-flap-tile');
      expect(tiles).toHaveLength(4);
      for (const tile of tiles) {
        expect(tile.find('split-flap-glyph').textContent).toBe('');
      }
    });
  });

  it('does not speed the label tile up when Stop lands right after a label flip', () => {
    const { timers, container, effect } = setup();
    effect.start();
    // Two ticks, one at a time: the label tile has just flipped (it flips every second tick).
    timers.advance(SPLITFLAP_TICK_MS);
    timers.advance(SPLITFLAP_TICK_MS);
    const label = 'split-flap-tile--label';
    expect(glyphOf(container, label)).toBe(SPLITFLAP_LABEL_CYCLE[1]);

    stop(effect, { number: 47, label: 'G', reason: 'normal' });
    // Just short of one full label period after the Stop, the label has not flipped yet: its
    // first settle flip waits the period, not the digits' faster SPLITFLAP_SETTLE_FIRST_MS.
    timers.advance(SPLITFLAP_TICK_MS * SPLITFLAP_LABEL_TICK_EVERY - 1);
    expect(glyphOf(container, label)).toBe(SPLITFLAP_LABEL_CYCLE[1]);
    // At the period, the first settle flip runs.
    timers.advance(1);
    expect(glyphOf(container, label)).toBe(SPLITFLAP_LABEL_CYCLE[2]);
  });

  it('starts the settle left to right, one stagger apart, and lands the tiles in that order', () => {
    // Each tile starts its settle one stagger after the tile to its left.
    const times = settleFlipTimesMs();
    for (let tile = 0; tile < 3; tile++) {
      const firstFlip = times[tile * SPLITFLAP_SETTLE_FLIPS] ?? 0;
      expect(firstFlip).toBe(tile * SPLITFLAP_TILE_STAGGER_MS + tileFirstSettleMs(tile));
    }
    // All tiles share one set of intervals, so the landings follow the stagger: the label tile
    // lands first and the ones tile, which starts last, settles last. The glow and the resolve
    // wait for it.
    expect(tileSettleMs(0)).toBeLessThan(tileSettleMs(1));
    expect(tileSettleMs(1)).toBeLessThan(tileSettleMs(2));
    expect(SPLITFLAP_LAST_TILE_SETTLE_MS).toBe(tileSettleMs(2));
    expect(SPLITFLAP_SETTLE_MS).toBe(Math.round(tileSettleMs(2)) + SPLITFLAP_GLOW_MS);
    // The landing flips themselves are in left-to-right order in the shared schedule.
    expect(landingMs(0)).toBeLessThan(landingMs(1));
    expect(landingMs(1)).toBeLessThan(landingMs(2));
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

  it('lands exactly on the result left to right: the label tile lands first, then the digits, then the frame glows', async () => {
    const { timers, container, effect } = setup();
    effect.start();
    for (let i = 0; i < 3; i++) {
      timers.advance(SPLITFLAP_TICK_MS);
    }
    const state = stop(effect, { number: 47, label: 'G', reason: 'normal' });

    // The label tile lands first, on its glyph; the digit tiles are still flipping.
    timers.advance(landingMs(0));
    expect(glyphOf(container, 'split-flap-tile--label')).toBe('G');
    expect(glyphOf(container, 'split-flap-tile--tens')).not.toBe('4');
    expect(glyphOf(container, 'split-flap-tile--ones')).not.toBe('7');
    await flush();
    expect(state.settled).toBe(false);

    // Then the tens, then the ones tile: each lands one stagger after the tile to its left, on
    // its own glyph.
    timers.advance(landingMs(1) - landingMs(0));
    expect(glyphOf(container, 'split-flap-tile--tens')).toBe('4');
    expect(glyphOf(container, 'split-flap-tile--ones')).not.toBe('7');
    timers.advance(landingMs(2) - landingMs(1));
    expect(glyphOf(container, 'split-flap-tile--ones')).toBe('7');

    // The frame glows once the last tile has settled, after its leaf sweep.
    timers.advance(SPLITFLAP_FLIP_MS);
    expect(container.find('split-flap').className).toContain('split-flap--glowing');
    expect(state.settled).toBe(false);

    // The stop settles after the glow: the mirror announces the result, and nothing is pending.
    timers.advance(SPLITFLAP_SETTLE_MS - SPLITFLAP_LAST_TILE_SETTLE_MS);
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

  it('settles on the static settled state, so showing the slot again replays nothing', async () => {
    const { timers, container, effect } = setup();
    effect.start();
    stop(effect, { number: 47, label: 'G', reason: 'normal' });

    timers.advance(SPLITFLAP_SETTLE_MS);
    await flush();
    // The glow rests at its static value and the leaves drop their sweep class:
    // a display-mode switch replays neither (#106).
    expect(container.find('split-flap').className).toBe('split-flap split-flap--settled');
    for (const tile of ['label', 'tens', 'ones']) {
      const leaf = container.find(`split-flap-tile--${tile}`).find('split-flap-leaf');
      expect(leaf.className).toBe('split-flap-leaf');
    }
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
    timers.advance(SPLITFLAP_SETTLE_MS);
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
    expect(container.find('split-flap-plain-label').styles.get('--splitflap-label-len')).toBe('1');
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

  it('shows a label of more than one character as plain text at once, never clipped in a tile', async () => {
    const { timers, container, effect } = setup();
    effect.start();
    // A saved pool can carry labels longer than one tile glyph, even when the number fits the
    // digit tiles: the plain display shows the whole label and the number together.
    const state = stop(effect, { number: 47, label: 'North', reason: 'normal' });
    await flush();

    expect(state.settled).toBe(true);
    expect(timers.pending).toBe(0);
    expect(container.find('split-flap-frame').hidden).toBe(true);
    expect(container.find('split-flap-plain').hidden).toBe(false);
    expect(container.find('split-flap-plain-label').textContent).toBe('North');
    expect(container.find('split-flap-plain-label').hidden).toBe(false);
    // The CSS sizes the badge from the label length, so a long label shrinks to one readable
    // line instead of wrapping into a column taller than the slot.
    expect(container.find('split-flap-plain-label').styles.get('--splitflap-label-len')).toBe('5');
    expect(container.find('split-flap-plain-number').textContent).toBe('47');
    expect(container.find('split-flap-mirror').textContent).toBe('North 47');
    // No tile landing and no glow on the plain path.
    expect(container.find('split-flap').className).not.toContain('split-flap--glowing');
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

  it('with reduced motion, shows a label of more than one character as plain text too', async () => {
    const { timers, container, effect } = setup(true);
    effect.start();
    const state = stop(effect, { number: 47, label: 'North', reason: 'normal' });
    await flush();

    expect(state.settled).toBe(true);
    expect(timers.pending).toBe(0);
    expect(container.find('split-flap-frame').hidden).toBe(true);
    expect(container.find('split-flap-plain-label').textContent).toBe('North');
    expect(container.find('split-flap-plain-number').textContent).toBe('47');
    expect(container.find('split-flap-mirror').textContent).toBe('North 47');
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

  it('keeps the plain display fit in the shipped CSS', () => {
    // The fake-DOM tests cannot measure a layout, so the fit of a result the plain display
    // carries — a long label with the number — is checked in the shipped stylesheet: the row
    // wraps instead of squeezing the badge into a tall column, the badge is sized from the label
    // length so it stays one readable line, and the number is sized from its digit count.
    const css = readFileSync(fileURLToPath(new URL('./splitFlap.css', import.meta.url)), 'utf8');
    const plainRule = css.match(/\.split-flap-plain\s*\{[^}]*\}/);
    expect(plainRule).not.toBeNull();
    expect(plainRule?.[0]).toContain('flex-wrap: wrap');
    expect(plainRule?.[0]).toContain('max-width: 100%');
    const labelRule = css.match(/\.split-flap-plain-label\s*\{[^}]*\}/);
    expect(labelRule).not.toBeNull();
    expect(labelRule?.[0]).toContain('overflow-wrap: anywhere');
    // The badge budget reserves one em per glyph — the width a full-width glyph such as CJK
    // takes — plus the badge's 0.6em of horizontal padding, the projection badge's approach, so
    // a full-width label stays one readable line inside the slot instead of wrapping past it.
    expect(labelRule?.[0]).toContain(
      'min(20cqmin, calc(100cqi / (var(--splitflap-label-len, 1) + 0.6)))',
    );
    const numberRule = css.match(/\.split-flap-plain-number\s*\{[^}]*\}/);
    expect(numberRule).not.toBeNull();
    expect(numberRule?.[0]).toContain('var(--splitflap-digits');
  });
});
