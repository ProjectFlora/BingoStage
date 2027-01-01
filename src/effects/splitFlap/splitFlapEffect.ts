/**
 * The Split-flap display effect (#23): tiles like a departure board — one label tile and one digit
 * tile per digit of the pool — flip glyphs during the suspense, then settle left to right on
 * stop, and the frame glows once the last tile has settled. See `docs/effects.md` for the effect
 * interface.
 *
 * - The tile count is the digit count of the pool's largest number (`context.poolMax`), capped at
 *   {@link SPLITFLAP_MAX_DIGITS}: a pool up to 9,999 gets a tile for every digit, and because the
 *   count is fixed for the whole game it cannot hint at the drawn number. Without `poolMax` the
 *   effect falls back to the standard three tiles. Numbers that need more digits than the tiles
 *   show, or labels of more than one character, or a single glyph wider than a tile (measured
 *   against the tile at the stop; the static width table catches full-width and CJK glyphs where
 *   there is no layout — see {@link labelFitsTile} — and a stop made with no layout is rechecked
 *   when the tile becomes measurable again, finishing at once if the effect is re-shown before
 *   the settle ends, so a board-mode or hidden-window stop cannot end in a clipped tile), land
 *   on the plain display at once instead of a wrong, partial, or clipped result
 * - Suspense: one injected tick timer (like the Slot's) advances each tile's glyph, so the
 *   loop runs indefinitely and the effect always knows what every tile shows. The digit tiles
 *   cycle 0–9, each starting a few glyphs ahead of the one before it, and the label tile cycles
 *   `BINGO` every {@link SPLITFLAP_LABEL_TICK_EVERY} ticks, so the tiles never flip in lockstep.
 *   Every glyph change replays a short CSS leaf sweep (`transform` only); the glyph element
 *   itself never moves, so glyphs stay sharp and readable while flipping
 * - Stop: the tiles start settling left to right, staggered by {@link SPLITFLAP_TILE_STAGGER_MS}.
 *   Each tile runs {@link SPLITFLAP_SETTLE_FLIPS} flips whose intervals grow geometrically from
 *   one shared first interval ({@link tileFirstSettleMs}), the slowest tile's suspense period, so
 *   pressing Stop never speeds a tile up. One schedule and one set of intervals, with the stagger
 *   as the only difference: the tiles land in the stagger's left-to-right order — the label tile
 *   first, the ones tile last — and the last flip shows exactly the target glyph. Every flip time
 *   comes from one schedule ({@link settleFlipTimesMs}), shared by the settle timers and the
 *   timed `stop` cue: the clatter thins out exactly as the tiles settle
 * - The frame glows when the last tile has settled (a pre-rendered glow layer, `opacity` only),
 *   and the stop settles {@link SPLITFLAP_GLOW_MS} later, on a timer rather than
 *   `animationend`, which never fires in a hidden tab
 * - `result.label === null` settles the label tile on a blank glyph, and a digit place the number
 *   does not reach settles on a blank, reading as a real board's " 7". A number outside the
 *   display's digit count, or a label of more than one character, cannot fit the tiles: it lands
 *   on the plain display (label badge and number together) at once instead of a wrong, partial,
 *   or clipped result (the Slot effect's precedent)
 * - Reduced motion: still, empty tiles; `requestStop` writes the result glyphs at once (or shows
 *   the plain display for results the tiles cannot show) and resolves at once
 * - Accessibility follows the Card and Roulette effects: the frame is a `role="img"` named by
 *   `messages.effectDrawing`, the flipping tiles are `aria-hidden`, and the complete result is
 *   mirrored into a screen-reader-only `aria-live` region as one update once the result is
 *   visible: at once in reduced motion and in the fallback, and with the settle timer otherwise
 * - Sound: no loop cue — the issue's scope puts the clatter in the settling, and a host loop
 *   file cannot thin out. A timed `stop` cue of dry `flap` clacks, one per settle flip and
 *   computed from the pool like the tiles, and the `chime` reveal cue. A result shown at once
 *   settles at once, and the host drops the clacks
 */
import './splitFlap.css';
import { digitCountOf } from '../poolDigits';
import type { EffectDefinition, EffectResult, TimedSound } from '../types';

/** How long the suspense waits between two flips of a digit tile, in milliseconds. */
export const SPLITFLAP_TICK_MS = 140;
/** How many suspense ticks pass between two flips of the label tile, so the tiles desynchronize. */
export const SPLITFLAP_LABEL_TICK_EVERY = 2;
/** How long one leaf sweep takes, in milliseconds; the CSS animation reads this. */
export const SPLITFLAP_FLIP_MS = 130;
/** How long each tile waits before the previous one starts settling, in milliseconds. */
export const SPLITFLAP_TILE_STAGGER_MS = 240;
/** How many flips a tile makes while settling, the last of which shows the target glyph. */
export const SPLITFLAP_SETTLE_FLIPS = 5;
/**
 * The shortest first settle flip interval, in milliseconds: the label tile's suspense period, the
 * slowest tile's. Every tile's first interval is at least this (see {@link tileFirstSettleMs}), so
 * the settle never reads as a speed-up when the operator presses Stop, and all tiles share one set
 * of intervals: the landings then follow the left-to-right stagger, one tile after another, as the
 * issue asks.
 */
export const SPLITFLAP_SETTLE_FIRST_MS = SPLITFLAP_TICK_MS * SPLITFLAP_LABEL_TICK_EVERY;
/** The factor by which each settle flip interval grows over the previous one. */
export const SPLITFLAP_SETTLE_GROWTH = 1.4;
/** How long the frame glow takes after the last tile has settled, in milliseconds. */
export const SPLITFLAP_GLOW_MS = 350;
/** The glyphs the label tile flips through during the suspense; the landing shows the real label. */
export const SPLITFLAP_LABEL_CYCLE = 'BINGO';
/** The glyphs the digit tiles flip through during the suspense. */
const DIGIT_CYCLE = '0123456789';
/** The digit tile starts a few glyphs ahead of the one before it, so the tiles never flip in lockstep. */
const ONES_START_OFFSET = 7;
/**
 * The most digit tiles the display shows. A pool whose largest number needs more digits gets the
 * plain display instead of a partial number (see {@link splitFlapTileCount}).
 */
export const SPLITFLAP_MAX_DIGITS = 4;
/** The tiles of the standard display without `poolMax`: one label tile and two digit tiles. */
const STANDARD_TILES = 3;
/** The tile class name of a digit place, from the ones place up. */
const PLACE_CLASSES = ['ones', 'tens', 'hundreds', 'thousands'];

/**
 * Code point ranges of glyphs that are a full em wide or wider at the tile's `22cqmin` font
 * (East Asian Wide and Fullwidth forms, plus the emoji blocks): about `22cqmin` across, wider
 * than the widest tile (`20cqmin` at three tiles) at every tile count, so no tile can show one
 * without clipping. The ranges are deliberately generous: a glyph the table calls wide but a
 * font happens to draw narrow only loses the tiles' look, never correctness.
 */
const WIDE_GLYPH_RANGES: readonly (readonly [number, number])[] = [
  [0x1100, 0x115f], // Hangul Jamo (initial consonants)
  [0x2e80, 0x33ff], // CJK radicals, Kangxi, CJK symbols, Hiragana, Katakana, Bopomofo, ...
  [0x3400, 0x4dbf], // CJK Unified Ideographs Extension A
  [0x4e00, 0x9fff], // CJK Unified Ideographs
  [0xa960, 0xa97f], // Hangul Jamo Extended-A
  [0xac00, 0xd7a3], // Hangul Syllables
  [0xf900, 0xfaff], // CJK Compatibility Ideographs
  [0xfe10, 0xfe19], // Vertical forms
  [0xfe30, 0xfe6b], // CJK Compatibility Forms, small form variants
  [0xff00, 0xff60], // Fullwidth forms
  [0xffe0, 0xffe6], // Fullwidth signs
  [0x1f300, 0x1f9ff], // Misc symbols, pictographs, emoticons, transport, supplemental symbols
  [0x20000, 0x2fffd], // CJK Unified Ideographs Extension B and beyond
];

/**
 * Whether a single-character label can show on a tile, by the static width table: glyphs a full em
 * wide (full-width and CJK characters, emoji) are wider than the widest tile at the `22cqmin`
 * glyph font at every tile count, so they land on the plain display, which sizes its badge from
 * the label's length instead of clipping. Narrow labels — the `B I N G O` column labels and the
 * other narrow scripts — keep the tiles at every count.
 *
 * This is the fallback for when there is no layout to measure against; the primary check measures
 * the glyph in the tile's own font and compares it with the tile's width (see
 * `labelGlyphFitsTile` in `create`), because the table cannot name every glyph a font draws wider
 * than the CSS's 0.83em assumption — `W` in many bold faces, for one. A glyph the table calls wide
 * but a font happens to draw narrow only loses the tiles' look when the table decides, never
 * correctness.
 */
export function labelFitsTile(label: string): boolean {
  const codePoint = label.codePointAt(0);
  if (codePoint === undefined) {
    return true;
  }
  return !WIDE_GLYPH_RANGES.some(([from, to]) => codePoint >= from && codePoint <= to);
}

/**
 * How long tile `index` (0: the label tile, then the digit tiles left to right) takes between two
 * flips during the suspense: the digit tiles flip every tick, the label tile every
 * {@link SPLITFLAP_LABEL_TICK_EVERY} ticks.
 */
export function tileSuspensePeriodMs(index: number): number {
  return index === 0 ? SPLITFLAP_TICK_MS * SPLITFLAP_LABEL_TICK_EVERY : SPLITFLAP_TICK_MS;
}

/**
 * How long tile `index` waits before its first settle flip: at least its own suspense period, so
 * a Stop that lands right after a flip never makes the tile flip faster, and never below
 * {@link SPLITFLAP_SETTLE_FIRST_MS} — the slowest tile's period — so every tile shares one set of
 * settle intervals and lands in the stagger's left-to-right order.
 */
export function tileFirstSettleMs(index: number): number {
  return Math.max(SPLITFLAP_SETTLE_FIRST_MS, tileSuspensePeriodMs(index));
}

/**
 * How long tile `index` (0: the label tile, then the digit tiles left to right) takes to settle
 * from its start, in milliseconds: the {@link SPLITFLAP_SETTLE_FLIPS} flip intervals plus the leaf
 * sweep of the landing flip, after which the target glyph is fully visible.
 */
export function tileSettleMs(index: number): number {
  const first = tileFirstSettleMs(index);
  let travel = 0;
  for (let flip = 0; flip < SPLITFLAP_SETTLE_FLIPS; flip += 1) {
    travel += first * SPLITFLAP_SETTLE_GROWTH ** flip;
  }
  return index * SPLITFLAP_TILE_STAGGER_MS + travel + SPLITFLAP_FLIP_MS;
}

/**
 * How long the whole stop takes until the last tile has settled, for a display of `tileCount`
 * tiles: all tiles share one settle schedule, so the ones tile, which starts last, settles last,
 * and the glow and the resolve wait for it.
 */
export function lastTileSettleMs(tileCount: number): number {
  let last = 0;
  for (let tile = 0; tile < tileCount; tile += 1) {
    last = Math.max(last, tileSettleMs(tile));
  }
  return last;
}

/**
 * How long the whole stop takes until the effect has settled, for a display of `tileCount` tiles.
 */
export function settleMs(tileCount: number): number {
  return Math.round(lastTileSettleMs(tileCount)) + SPLITFLAP_GLOW_MS;
}

/** The standard display's last-tile settle time, in milliseconds. */
export const SPLITFLAP_LAST_TILE_SETTLE_MS = lastTileSettleMs(STANDARD_TILES);

/** The standard display's settle time, in milliseconds. */
export const SPLITFLAP_SETTLE_MS = settleMs(STANDARD_TILES);

/**
 * The times, in milliseconds from the stop request, at which the settle flips happen: grouped by
 * tile (the label tile first, then the digit tiles left to right), in flip order within each
 * tile. This is the one schedule the settle timers and the timed `stop` cue share: every tile's
 * first flip waits its suspense period ({@link tileFirstSettleMs}), so a Stop never speeds a tile
 * up. Every time is after the stop request, so a result shown at once settles at once and the
 * host drops every clack, and every time is before {@link settleMs}, so no clack sounds after the
 * effect has settled. It defaults to the standard display's tile count.
 */
export function settleFlipTimesMs(tileCount: number = STANDARD_TILES): readonly number[] {
  const times: number[] = [];
  for (let tile = 0; tile < tileCount; tile += 1) {
    const start = tile * SPLITFLAP_TILE_STAGGER_MS;
    const first = tileFirstSettleMs(tile);
    let elapsed = 0;
    for (let flip = 0; flip < SPLITFLAP_SETTLE_FLIPS; flip += 1) {
      elapsed += first * SPLITFLAP_SETTLE_GROWTH ** flip;
      times.push(Math.round(start + elapsed));
    }
  }
  return times;
}

/**
 * The settle clacks as a timed `stop` cue: one `flap` per settle flip of every tile, following
 * the tile count the pool gets like the tiles themselves.
 */
function flapCue(tileCount: number): readonly TimedSound[] {
  return settleFlipTimesMs(tileCount).map((atMs) => Object.freeze({ sound: 'flap', atMs }));
}

/**
 * The number of tiles the effect builds for a pool: the label tile plus one digit tile per digit
 * of the pool's largest number, capped at {@link SPLITFLAP_MAX_DIGITS} — the standard three when
 * the host gave no usable `poolMax`. Fixed for the whole game: the drawn number never changes it,
 * so the tile count cannot hint at the drawn number.
 */
export function splitFlapTileCount(poolMax: number | undefined): number {
  return 1 + Math.min(digitCountOf(poolMax), SPLITFLAP_MAX_DIGITS);
}

/** The timers and the layout watch the effect uses. Injected so tests control them; the globals by default. */
export interface SplitFlapEffectDeps {
  readonly setTimeout: (callback: () => void, ms: number) => unknown;
  readonly clearTimeout: (id: unknown) => void;
  /**
   * Watches the label tile for size changes, calling `onResize` whenever its box changes, and
   * returns a function that stops the watch. A stop in board mode (the projection hides the main
   * column) or in a hidden window has no layout to measure the label against; when the tile
   * becomes measurable again, the effect rechecks the settled label and routes it to the plain
   * display if the glyph overflows the tile — finishing the stop at once, like a result shown at
   * once, when the recheck lands while the settle is still running. The default wraps
   * `ResizeObserver`, where the environment has one.
   */
  readonly watchLabelTile?: (tile: HTMLElement, onResize: () => void) => () => void;
}

/** The default {@link SplitFlapEffectDeps.watchLabelTile}: a ResizeObserver, where there is one. */
const watchLabelTileWithResizeObserver: NonNullable<SplitFlapEffectDeps['watchLabelTile']> = (
  tile,
  onResize,
) => {
  if (typeof ResizeObserver === 'undefined') {
    return () => {};
  }
  const observer = new ResizeObserver(onResize);
  observer.observe(tile);
  return () => observer.disconnect();
};

const DEFAULT_DEPS: SplitFlapEffectDeps = {
  setTimeout: (callback, ms) => globalThis.setTimeout(callback, ms),
  clearTimeout: (id) => globalThis.clearTimeout(id as ReturnType<typeof setTimeout>),
  watchLabelTile: watchLabelTileWithResizeObserver,
};

/** One flap tile: its element, the glyph element inside it, and the leaf that sweeps over it. */
interface Tile {
  readonly element: HTMLElement;
  readonly glyph: HTMLElement;
  readonly leaf: HTMLElement;
}

export function createSplitFlapEffect(deps: SplitFlapEffectDeps = DEFAULT_DEPS): EffectDefinition {
  return {
    id: 'split-flap',
    rendering: 'dom',
    // No loop cue: the clatter belongs to the settling (see the module comment). The clacks
    // follow the tiles the pool gets: one per settle flip, at the schedule's times.
    sounds: (pool) => ({
      stop: flapCue(splitFlapTileCount(pool.poolMax)),
      reveal: 'chime',
    }),
    create({ container, messages, reducedMotion, poolMax }) {
      const doc = container.ownerDocument;
      const element = (
        tag: 'div' | 'span',
        className: string,
        parent?: HTMLElement,
      ): HTMLElement => {
        const node = doc.createElement(tag);
        node.className = className;
        parent?.append(node);
        return node;
      };

      // Build everything now, but add it to the container only on start().
      const baseClassName = reducedMotion ? 'split-flap split-flap--reduced' : 'split-flap';
      const root = element('div', baseClassName);

      // The tiles the pool gets, fixed for the whole game (see splitFlapTileCount), and the CSS
      // hook that keeps them inside the container at any count.
      const tileCount = splitFlapTileCount(poolMax);
      root.style.setProperty('--splitflap-tile-count', String(tileCount));

      // The waiting state: the frame announces "drawing…"; the tiles inside flip their glyphs.
      const frame = element('div', 'split-flap-frame', root);
      frame.setAttribute('role', 'img');
      frame.setAttribute('aria-label', messages.effectDrawing);

      const buildTile = (name: string): Tile => {
        const tile = element('div', `split-flap-tile split-flap-tile--${name}`, frame);
        // The glyphs change rapidly and carry no meaning until they land: the mirror announces
        // the result instead.
        tile.setAttribute('aria-hidden', 'true');
        const glyph = element('span', 'split-flap-glyph', tile);
        const leaf = element('div', 'split-flap-leaf', tile);
        return { element: tile, glyph, leaf };
      };
      const labelTile = buildTile('label');
      // The digit tiles run left to right from the most significant place down; the class names
      // keep the original tens and ones for the standard two.
      const digitTiles: Tile[] = [];
      for (let place = tileCount - 2; place >= 0; place -= 1) {
        digitTiles.push(buildTile(PLACE_CLASSES[place] ?? 'ones'));
      }
      const tiles: readonly Tile[] = [labelTile, ...digitTiles];

      const glow = element('div', 'split-flap-glow', frame);
      glow.setAttribute('aria-hidden', 'true');

      // The plain display: for results the tiles cannot show — numbers with more digits than the
      // display has, and labels longer than one tile glyph. Hidden while the tiles are the
      // display; a fallback reveals it.
      const plain = element('div', 'split-flap-plain', root);
      plain.hidden = true;
      const plainLabel = element('span', 'split-flap-plain-label', plain);
      const plainNumber = element('span', 'split-flap-plain-number', plain);

      // The screen-reader mirror of the result: the only place the number is announced from. It
      // stays rendered but empty until the result arrives, so the text changes inside an active
      // live region (the CSS clips it to a visually hidden box; `hidden` would drop it from the
      // accessibility tree and the change would go unannounced).
      const mirror = element('div', 'split-flap-mirror', root);
      mirror.setAttribute('aria-live', 'polite');

      let labelOffset = 0;
      // Each digit tile starts a few glyphs ahead of the one before it, so the tiles never flip
      // in lockstep.
      const digitOffsets = digitTiles.map(
        (_, index) => (index * ONES_START_OFFSET) % DIGIT_CYCLE.length,
      );
      let tickCount = 0;
      let tickTimer: unknown = null;
      const settleTimers: unknown[] = [];
      let settleTimer: unknown = null;
      let finish: (() => void) | null = null;

      if (!reducedMotion) {
        // The tiles show their first glyphs from the start; reduced motion keeps them empty, so
        // nothing can be misread as a result.
        labelTile.glyph.textContent = SPLITFLAP_LABEL_CYCLE[labelOffset] ?? '';
        digitTiles.forEach((tile, index) => {
          tile.glyph.textContent = DIGIT_CYCLE[digitOffsets[index] ?? 0] ?? '';
        });
      }

      /** Writes `glyph` into a tile and replays its leaf sweep, restarting the CSS animation. */
      const flipTo = (tile: Tile, glyph: string) => {
        tile.glyph.textContent = glyph;
        if (reducedMotion) {
          return;
        }
        // Remove the flip class, force a reflow, add it again: without the reflow the browser
        // would not restart the running animation.
        tile.leaf.className = 'split-flap-leaf';
        void tile.leaf.offsetWidth;
        tile.leaf.className = 'split-flap-leaf split-flap-leaf--flip';
      };

      const tick = () => {
        tickTimer = null;
        tickCount += 1;
        digitTiles.forEach((tile, index) => {
          const offset = ((digitOffsets[index] ?? 0) + 1) % DIGIT_CYCLE.length;
          digitOffsets[index] = offset;
          flipTo(tile, DIGIT_CYCLE[offset] ?? '');
        });
        if (tickCount % SPLITFLAP_LABEL_TICK_EVERY === 0) {
          labelOffset = (labelOffset + 1) % SPLITFLAP_LABEL_CYCLE.length;
          flipTo(labelTile, SPLITFLAP_LABEL_CYCLE[labelOffset] ?? '');
        }
        tickTimer = deps.setTimeout(tick, SPLITFLAP_TICK_MS);
      };

      const stopTicking = () => {
        if (tickTimer !== null) {
          deps.clearTimeout(tickTimer);
          tickTimer = null;
        }
      };

      const settle = () => {
        settleTimer = null;
        // The glow has run to its resting value and the last leaf sweep is over:
        // rest on a static settled state, so showing the slot again cannot replay
        // them. A display-mode switch hides the main column with `display: none`,
        // which cancels the animations, and showing it again would restart the
        // glow from dark and sweep the leaves once more (#106).
        root.className = `${baseClassName} split-flap--settled`;
        for (const tile of tiles) {
          tile.leaf.className = 'split-flap-leaf';
        }
        const resolve = finish;
        finish = null;
        resolve?.();
      };

      /**
       * Writes the complete result into the live region as one update, so a screen reader reads
       * the label and the number together as a single phrase. Called once the result is visible:
       * at once in reduced motion and in the fallback, and with the settle otherwise.
       */
      const announce = (result: EffectResult) => {
        const parts = result.label === null ? [] : [result.label];
        parts.push(String(result.number));
        mirror.textContent = parts.join(' ');
      };

      /**
       * The glyphs the tiles settle on: a blank for a missing label, and a blank for every digit
       * place the number does not reach — a real board's " 7". The ones place always shows.
       */
      const targetGlyphs = (result: EffectResult): readonly string[] => {
        const digits: string[] = [];
        for (let place = tileCount - 2; place >= 0; place -= 1) {
          if (place > 0 && result.number < 10 ** place) {
            digits.push('');
          } else {
            digits.push(String(Math.floor(result.number / 10 ** place) % 10));
          }
        }
        return [result.label ?? '', ...digits];
      };

      /**
       * Whether a single-glyph `label` fits the label tile. The CSS glyph font assumes a narrow
       * 0.83em advance (see `splitFlap.css`), but fonts draw some Latin glyphs — `W` in many bold
       * faces — wider than that, and the tile's `overflow: hidden` clips whatever overflows it.
       * So with layout available, measure the glyph in the tile's own font and compare it with
       * the tile's width: a glyph wider than the tile lands on the plain display, which sizes its
       * badge from the label instead of clipping. Without layout to measure against (a hidden
       * window, or the DOM-less test fakes) the static width table ({@link labelFitsTile})
       * decides instead.
       */
      const labelGlyphFitsTile = (label: string): boolean => {
        const tileRect = labelTile.element.getBoundingClientRect();
        if (tileRect.width <= 0) {
          return labelFitsTile(label);
        }
        const glyph = labelTile.glyph;
        const previous = glyph.textContent;
        glyph.textContent = label;
        const glyphWidth = glyph.getBoundingClientRect().width;
        glyph.textContent = previous;
        if (glyphWidth <= 0) {
          return labelFitsTile(label);
        }
        return glyphWidth <= tileRect.width;
      };

      // The result the tiles currently show, once a result has landed on them. A stop with no
      // layout (board mode hides the main column, and so does a hidden window) decides with the
      // static width table, which cannot catch every glyph a font draws wide — `W` in many bold
      // faces. When the tile becomes measurable again, the watch below re-measures the settled
      // label against the tile and routes it to the plain display if the glyph overflows, so a
      // re-shown result is never clipped.
      let settledResult: EffectResult | null = null;
      let stopWatchingLabelTile: (() => void) | null = null;

      const recheckSettledLabel = (): void => {
        const result = settledResult;
        if (result === null || result.label === null) {
          return;
        }
        const label = result.label;
        if (labelGlyphFitsTile(label)) {
          return;
        }
        // The glyph does not fit after all: the plain display shows label and number together,
        // exactly as a stop with layout available would have decided at the stop.
        settledResult = null;
        stopWatchingLabelTile?.();
        stopWatchingLabelTile = null;
        frame.hidden = true;
        plain.hidden = false;
        // The recheck can run while the stop is still settling — a board-mode stop, re-shown
        // before the last tile lands. The result is fully shown now, so finish the stop at
        // once, as a result shown at once does: cancel the landing timers, whose flips would
        // animate the hidden frame and whose timed clacks the host drops only when the stop
        // promise settles; announce the result instead of leaving the mirror empty until the
        // settle timer; and settle, resolving the pending stop so the draw leaves its
        // revealing phase. After the settle has run (`finish` is null) the stop is over:
        // nothing is left to cancel, and the mirror already carries this result.
        if (finish !== null) {
          for (const timer of settleTimers) {
            deps.clearTimeout(timer);
          }
          settleTimers.length = 0;
          if (settleTimer !== null) {
            deps.clearTimeout(settleTimer);
          }
          announce(result);
          settle();
        }
      };

      return {
        start() {
          container.append(root);
          if (!reducedMotion) {
            tickTimer = deps.setTimeout(tick, SPLITFLAP_TICK_MS);
          }
          // Watch the label tile for layout: a stop with no layout (board mode, hidden window)
          // decides with the static width table, and the recheck corrects it when the tile
          // becomes measurable again.
          const watchLabelTile = deps.watchLabelTile ?? watchLabelTileWithResizeObserver;
          stopWatchingLabelTile = watchLabelTile(labelTile.element, recheckSettledLabel);
        },
        requestStop(result: EffectResult) {
          // Show exactly the result the draw engine decided. The plain display carries it for
          // the fallback; in tile mode the tiles show it.
          plainLabel.textContent = result.label ?? '';
          plainLabel.hidden = result.label === null;
          const digits = String(result.number);
          plainNumber.textContent = digits;
          // The CSS sizes the plain display from its digit count, so a long number still fits.
          plainNumber.style.setProperty('--splitflap-digits', String(digits.length));
          // The CSS sizes the plain label from its length, so a long label shrinks to one
          // readable line instead of wrapping into a column taller than the slot.
          plainLabel.style.setProperty(
            '--splitflap-label-len',
            String(Math.max(1, result.label?.length ?? 1)),
          );
          stopTicking();
          // The frame stops announcing "Drawing…"; the mirror, active and empty, takes over.
          frame.setAttribute('aria-hidden', 'true');

          // A number with more digits than the display has, and a label the tiles cannot show —
          // more than one character, or a single glyph wider than a tile (measured against the
          // tile, with {@link labelFitsTile} as the no-layout fallback) — cannot fit the tiles:
          // the plain display shows label and number together, at once, rather than a partial or
          // clipped result.
          const tileable =
            Number.isInteger(result.number) &&
            result.number >= 0 &&
            String(result.number).length <= tileCount - 1 &&
            (result.label === null ||
              (result.label.length <= 1 && labelGlyphFitsTile(result.label)));
          if (!tileable) {
            // The tiles cannot show this result: the plain display shows it exactly, at once.
            frame.hidden = true;
            plain.hidden = false;
            announce(result);
            return Promise.resolve();
          }

          const targets = targetGlyphs(result);
          // The tiles now carry this result: remember it so the layout watch can re-measure the
          // label's fit if the stop had no layout to measure against (see recheckSettledLabel).
          settledResult = result;
          if (reducedMotion) {
            // No flips and no glow: the tiles show the result at once, still.
            tiles.forEach((tile, index) => {
              tile.glyph.textContent = targets[index] ?? '';
            });
            announce(result);
            return Promise.resolve();
          }

          // The settle: each tile flips on the shared schedule, staggered so the tiles land left
          // to right, the intervals growing so the flips thin out, the last flip landing on the
          // target glyph. The times come from the one schedule the timed `stop` cue shares
          // ({@link settleFlipTimesMs}).
          const times = settleFlipTimesMs(tileCount);
          const cycles: readonly string[] = [
            SPLITFLAP_LABEL_CYCLE,
            ...digitTiles.map(() => DIGIT_CYCLE),
          ];
          const offsets = [labelOffset, ...digitOffsets];
          tiles.forEach((tile, tileIndex) => {
            for (let flip = 0; flip < SPLITFLAP_SETTLE_FLIPS; flip += 1) {
              const at = times[tileIndex * SPLITFLAP_SETTLE_FLIPS + flip] ?? 0;
              const isLanding = flip === SPLITFLAP_SETTLE_FLIPS - 1;
              settleTimers.push(
                deps.setTimeout(() => {
                  if (isLanding) {
                    flipTo(tile, targets[tileIndex] ?? '');
                    return;
                  }
                  offsets[tileIndex] =
                    ((offsets[tileIndex] ?? 0) + 1) % (cycles[tileIndex]?.length ?? 1);
                  flipTo(tile, cycles[tileIndex]?.[offsets[tileIndex] ?? 0] ?? '');
                }, at),
              );
            }
          });
          // The frame glows once the last tile has settled; the stop settles after the glow.
          settleTimers.push(
            deps.setTimeout(() => {
              root.className = `${baseClassName} split-flap--glowing`;
            }, lastTileSettleMs(tileCount)),
          );
          root.style.setProperty('--splitflap-flip-ms', `${SPLITFLAP_FLIP_MS}ms`);
          root.style.setProperty('--splitflap-glow-ms', `${SPLITFLAP_GLOW_MS}ms`);
          return new Promise<void>((resolve) => {
            finish = resolve;
            // A timer, not `animationend`, which never fires in a hidden tab and would block the draw.
            settleTimer = deps.setTimeout(() => {
              announce(result);
              settle();
            }, settleMs(tileCount));
          });
        },
        dispose() {
          stopTicking();
          stopWatchingLabelTile?.();
          stopWatchingLabelTile = null;
          settledResult = null;
          for (const timer of settleTimers) {
            deps.clearTimeout(timer);
          }
          settleTimers.length = 0;
          if (settleTimer !== null) {
            deps.clearTimeout(settleTimer);
          }
          root.remove();
          settle();
        },
      };
    },
  };
}

/** The Split-flap display effect, as registered with the host. */
export const splitFlapEffect: EffectDefinition = createSplitFlapEffect();
