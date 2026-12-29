/**
 * The Split-flap display effect (#23): three tiles like a departure board — label, tens, and
 * ones — flip glyphs during the suspense, then settle left to right on stop, and the frame
 * glows once the last tile has settled. See `docs/effects.md` for the effect interface.
 *
 * - Suspense: one injected tick timer (like the Slot's) advances each tile's glyph, so the
 *   loop runs indefinitely and the effect always knows what every tile shows. The digit tiles
 *   cycle 0–9 and the label tile cycles `BINGO` every {@link SPLITFLAP_LABEL_TICK_EVERY} ticks,
 *   so the tiles never flip in lockstep. Every glyph change replays a short CSS leaf sweep
 *   (`transform` only); the glyph element itself never moves, so glyphs stay sharp and readable
 *   while flipping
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
 * - `result.label === null` settles the label tile on a blank glyph, and a number below 10
 *   settles the tens tile on a blank, reading as a real board's " 7". Numbers outside 0–99, or
 *   not whole numbers, cannot fit two digit tiles, and a label of more than one character
 *   cannot fit a single tile glyph: they land on the plain display (label badge and number
 *   together) at once instead of a wrong, partial, or clipped result (the Slot effect's
 *   precedent)
 * - Reduced motion: three still, empty tiles; `requestStop` writes the result glyphs at once
 *   (or shows the plain display for results the tiles cannot show: numbers the digit tiles
 *   cannot hold, and labels longer than one glyph) and resolves at once
 * - Accessibility follows the Card and Roulette effects: the frame is a `role="img"` named by
 *   `messages.effectDrawing`, the flipping tiles are `aria-hidden`, and the complete result is
 *   mirrored into a screen-reader-only `aria-live` region as one update once the result is
 *   visible: at once in reduced motion and in the fallback, and with the settle timer otherwise
 * - Sound: no loop cue — the issue's scope puts the clatter in the settling, and a host loop
 *   file cannot thin out. A timed `stop` cue of dry `flap` clacks, one per settle flip, and the
 *   `chime` reveal cue. A result shown at once settles at once, and the host drops the clacks
 */
import './splitFlap.css';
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
 * slowest of the three tiles. Every tile's first interval is at least this (see
 * {@link tileFirstSettleMs}), so the settle never reads as a speed-up when the operator presses
 * Stop, and all tiles share one set of intervals: the landings then follow the left-to-right
 * stagger, one tile after another, as the issue asks.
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
/** The ones tile starts a few glyphs ahead, so the two digit tiles never flip in lockstep. */
const ONES_START_OFFSET = 7;

/**
 * How long tile `index` (0: label, 1: tens, 2: ones) takes between two flips during the
 * suspense: the digit tiles flip every tick, the label tile every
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
 * How long tile `index` (0: label, 1: tens, 2: ones) takes to settle from its start, in
 * milliseconds: the {@link SPLITFLAP_SETTLE_FLIPS} flip intervals plus the leaf sweep of the
 * landing flip, after which the target glyph is fully visible.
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
 * How long the whole stop takes until the last tile has settled: all tiles share one settle
 * schedule, so the ones tile, which starts last, settles last, and the glow and the resolve wait
 * for it.
 */
export const SPLITFLAP_LAST_TILE_SETTLE_MS = Math.max(
  tileSettleMs(0),
  tileSettleMs(1),
  tileSettleMs(2),
);

/** How long the whole stop takes until the effect has settled, in milliseconds. */
export const SPLITFLAP_SETTLE_MS = Math.round(SPLITFLAP_LAST_TILE_SETTLE_MS + SPLITFLAP_GLOW_MS);

/**
 * The times, in milliseconds from the stop request, at which the settle flips happen: grouped by
 * tile (label, tens, ones), in flip order within each tile. This is the one schedule the settle
 * timers and the timed `stop` cue share: every tile's first flip waits its suspense period
 * ({@link tileFirstSettleMs}), so a Stop never speeds a tile up. Every time is after the stop
 * request, so a result shown at once settles at once and the host drops every clack, and every
 * time is before {@link SPLITFLAP_SETTLE_MS}, so no clack sounds after the effect has settled.
 */
export function settleFlipTimesMs(): readonly number[] {
  const times: number[] = [];
  for (let tile = 0; tile < 3; tile += 1) {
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

/** The settle clacks, as the timed `stop` cue: one `flap` per settle flip. */
const STOP_FLAPS: readonly TimedSound[] = Object.freeze(
  settleFlipTimesMs().map((atMs) => Object.freeze({ sound: 'flap', atMs })),
);

/** The timers the effect uses. Injected so tests control time; the globals by default. */
export interface SplitFlapEffectDeps {
  readonly setTimeout: (callback: () => void, ms: number) => unknown;
  readonly clearTimeout: (id: unknown) => void;
}

const DEFAULT_DEPS: SplitFlapEffectDeps = {
  setTimeout: (callback, ms) => globalThis.setTimeout(callback, ms),
  clearTimeout: (id) => globalThis.clearTimeout(id as ReturnType<typeof setTimeout>),
};

/** One flap tile: its glyph element and the leaf that sweeps over it on every flip. */
interface Tile {
  readonly glyph: HTMLElement;
  readonly leaf: HTMLElement;
}

export function createSplitFlapEffect(deps: SplitFlapEffectDeps = DEFAULT_DEPS): EffectDefinition {
  return {
    id: 'split-flap',
    rendering: 'dom',
    sounds: {
      // No loop cue: the clatter belongs to the settling (see the module comment).
      stop: STOP_FLAPS,
      reveal: 'chime',
    },
    create({ container, messages, reducedMotion }) {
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
        return { glyph, leaf };
      };
      const labelTile = buildTile('label');
      const tensTile = buildTile('tens');
      const onesTile = buildTile('ones');

      const glow = element('div', 'split-flap-glow', frame);
      glow.setAttribute('aria-hidden', 'true');

      // The plain display: for results the tiles cannot show — numbers the two digit tiles
      // cannot hold, and labels longer than one tile glyph. Hidden while the tiles are the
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

      let tensOffset = 0;
      let onesOffset = ONES_START_OFFSET;
      let labelOffset = 0;
      let tickCount = 0;
      let tickTimer: unknown = null;
      const settleTimers: unknown[] = [];
      let settleTimer: unknown = null;
      let finish: (() => void) | null = null;

      if (!reducedMotion) {
        // The tiles show their first glyphs from the start; reduced motion keeps them empty, so
        // nothing can be misread as a result.
        labelTile.glyph.textContent = SPLITFLAP_LABEL_CYCLE[labelOffset] ?? '';
        tensTile.glyph.textContent = DIGIT_CYCLE[tensOffset] ?? '';
        onesTile.glyph.textContent = DIGIT_CYCLE[onesOffset] ?? '';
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
        tensOffset = (tensOffset + 1) % DIGIT_CYCLE.length;
        onesOffset = (onesOffset + 1) % DIGIT_CYCLE.length;
        flipTo(tensTile, DIGIT_CYCLE[tensOffset] ?? '');
        flipTo(onesTile, DIGIT_CYCLE[onesOffset] ?? '');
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
        for (const leaf of [labelTile.leaf, tensTile.leaf, onesTile.leaf]) {
          leaf.className = 'split-flap-leaf';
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

      /** The glyphs the tiles settle on: a blank for a missing label or a number below 10. */
      const targetGlyphs = (result: EffectResult): readonly string[] => [
        result.label ?? '',
        result.number < 10 ? '' : String(Math.floor(result.number / 10)),
        String(result.number % 10),
      ];

      return {
        start() {
          container.append(root);
          if (!reducedMotion) {
            tickTimer = deps.setTimeout(tick, SPLITFLAP_TICK_MS);
          }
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

          // Two digit tiles cannot show this number, and a label of more than one character
          // cannot fit a single tile glyph: the plain display shows label and number together,
          // at once, rather than a partial or clipped result.
          const tileable =
            Number.isInteger(result.number) &&
            result.number >= 0 &&
            result.number <= 99 &&
            (result.label === null || result.label.length <= 1);
          if (!tileable) {
            // The tiles cannot show this result: the plain display shows it exactly, at once.
            frame.hidden = true;
            plain.hidden = false;
            announce(result);
            return Promise.resolve();
          }

          const targets = targetGlyphs(result);
          if (reducedMotion) {
            // No flips and no glow: the tiles show the result at once, still.
            labelTile.glyph.textContent = targets[0] ?? '';
            tensTile.glyph.textContent = targets[1] ?? '';
            onesTile.glyph.textContent = targets[2] ?? '';
            announce(result);
            return Promise.resolve();
          }

          // The settle: each tile flips on the shared schedule, staggered so the tiles land left
          // to right, the intervals growing so the flips thin out, the last flip landing on the
          // target glyph. The times come from the one schedule the timed `stop` cue shares
          // ({@link settleFlipTimesMs}).
          const times = settleFlipTimesMs();
          const tiles: readonly Tile[] = [labelTile, tensTile, onesTile];
          const cycles: readonly string[] = [SPLITFLAP_LABEL_CYCLE, DIGIT_CYCLE, DIGIT_CYCLE];
          const offsets = [labelOffset, tensOffset, onesOffset];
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
            }, SPLITFLAP_LAST_TILE_SETTLE_MS),
          );
          root.style.setProperty('--splitflap-flip-ms', `${SPLITFLAP_FLIP_MS}ms`);
          root.style.setProperty('--splitflap-glow-ms', `${SPLITFLAP_GLOW_MS}ms`);
          return new Promise<void>((resolve) => {
            finish = resolve;
            // A timer, not `animationend`, which never fires in a hidden tab and would block the draw.
            settleTimer = deps.setTimeout(() => {
              announce(result);
              settle();
            }, SPLITFLAP_SETTLE_MS);
          });
        },
        dispose() {
          stopTicking();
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
