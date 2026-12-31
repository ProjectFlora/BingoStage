/**
 * The Slot effect: digit reels scroll during the suspense, then decelerate to a stop one after
 * the other (all reels start decelerating together and land a stagger later, the ones reel
 * last), the label badge pops in, and the stage flashes briefly. See `docs/effects.md` for the
 * effect interface.
 *
 * - The reel count is the digit count of the pool's largest number (`context.poolMax`), capped at
 *   {@link SLOT_MAX_DIGITS}: a pool up to 9,999 gets a reel for every digit, and because the
 *   count is fixed for the whole game it cannot hint at the drawn number. Without `poolMax` the
 *   effect falls back to the standard two reels. A number that needs more digits than the reels
 *   show lands on a plain number display at once instead of a wrong or partial number
 * - Suspense: each reel scrolls one digit cell per tick, wrapped by the periodic strip, so it can
 *   run indefinitely, each starting a few cells ahead of the one before it so the reels do not
 *   scroll in lockstep. The drum roll loops through the host's `loop` cue
 * - Stop: the effect knows each reel's exact offset, so it freezes the scroll there and lets a
 *   CSS `transform` transition decelerate into the target digit: seamless start, exact landing.
 *   Each reel's easing starts at exactly the suspense spin speed and only decreases from there,
 *   so pressing Stop never speeds the reels up (see {@link landingEaseX1}). Two reels keep the
 *   original tens-then-ones landings; more reels spread evenly between {@link SLOT_FIRST_LAND_MS}
 *   and {@link SLOT_ONES_LAND_MS}, the ones reel always last. The stop settles when the badge pop
 *   and the stage flash end, after {@link SLOT_LAND_MS}, on a timer rather than `animationend`,
 *   which never fires in a hidden tab
 * - Reduced motion: still, empty reel frames; the plain number at once
 * - With three or more reels the label badge sits on its own row below the reels (`slot--stacked`),
 *   so a labeled landing of many reels still fits a square container; two reels keep the original
 *   side-by-side look
 * - Sound: drum roll while spinning, one clack as each reel stops (a timed `stop` cue computed
 *   from the pool like the reels themselves), a chime once the result is visible. A result shown
 *   at once settles at once, and the host drops the clacks
 */
import './slot.css';
import { digitCountOf } from '../poolDigits';
import type { EffectDefinition, EffectResult } from '../types';

/**
 * How long the whole stop takes until the effect has settled, in milliseconds: the ones reel
 * lands after {@link SLOT_ONES_LAND_MS}, and the stage flash that follows it ends 300 ms later.
 */
export const SLOT_LAND_MS = 1500;
/** How long the left reel's deceleration takes in the standard two-reel case, in milliseconds. */
export const SLOT_TENS_LAND_MS = 1000;
/**
 * How long the ones reel's deceleration takes, in milliseconds. All reels start decelerating
 * together, so the longest deceleration is what makes the ones reel stop after the others.
 */
export const SLOT_ONES_LAND_MS = 1200;
/**
 * The earliest reel landing a pool of more than two digits uses, in milliseconds. The landing
 * easing is `cubic-bezier(x1, 1, 1, 1)` with `x1 = TICK × travel / duration` (see
 * {@link landingEaseX1}), and a landing can travel up to 19 cells: below 800 ms `x1` would leave
 * the range [0, 1] the CSS allows, so more reels spread their landings between this and
 * {@link SLOT_ONES_LAND_MS}.
 */
export const SLOT_FIRST_LAND_MS = 800;
/**
 * The most digits the reels show. A pool whose largest number needs more digits gets the plain
 * display instead of a partial number (see {@link slotReelCount}).
 */
export const SLOT_MAX_DIGITS = 4;
/** How long the suspense scroll waits between two digit steps, in milliseconds. */
export const SLOT_TICK_MS = 40;
/** The digits of one reel strip: `0` to `9` repeated this many times, so the wrap is seamless. */
export const SLOT_STRIP_CELLS = 60;
/** The cells the suspense offset cycles through; the strip repeats every 10 cells, so the wrap shows the same digits. */
export const SLOT_SPIN_CELLS = 30;

/** How long the badge pop takes, in milliseconds. */
const SLOT_BADGE_MS = 250;
/** How long the stage flash takes, in milliseconds. */
const SLOT_FLASH_MS = 300;
/** The ones reel starts a few cells ahead, so the two reels do not scroll in lockstep. */
const ONES_START_OFFSET = 7;
/**
 * The cells a reel always travels while decelerating into its digit, so the stop reads as a
 * spin-down. With the 0 to 9 cells of forward run to the digit, a landing travels 10 to 19
 * cells: enough runway to read as deceleration, short enough that the easing can start at the
 * suspense speed (see {@link landingEaseX1}).
 */
const LANDING_MIN_TRAVEL = 10;

/**
 * The `x1` control point of the landing easing `cubic-bezier(x1, 1, 1, 1)` for a reel that
 * travels `travel` cells over `durationMs`. The family's initial slope is `1 / x1` times the
 * average speed, and its speed decreases monotonically to rest with no overshoot; setting
 * `x1 = SLOT_TICK_MS * travel / durationMs` makes the initial speed exactly the suspense spin
 * speed (one cell per tick), so pressing Stop never speeds the reel up.
 */
function landingEaseX1(travel: number, durationMs: number): number {
  return (SLOT_TICK_MS * travel) / durationMs;
}

/** The timers the effect uses. Injected so tests control time; the globals by default. */
export interface SlotEffectDeps {
  readonly setTimeout: (callback: () => void, ms: number) => unknown;
  readonly clearTimeout: (id: unknown) => void;
}

const DEFAULT_DEPS: SlotEffectDeps = {
  setTimeout: (callback, ms) => globalThis.setTimeout(callback, ms),
  clearTimeout: (id) => globalThis.clearTimeout(id as ReturnType<typeof setTimeout>),
};

/**
 * The offset at which a strip lands on `digit`, starting from `offset`: always forward, at least
 * {@link LANDING_MIN_TRAVEL} cells of runway, inside the strip, and congruent to the digit mod 10.
 */
function landingOffset(offset: number, digit: number): number {
  const forward = (((digit - offset) % 10) + 10) % 10;
  return offset + forward + LANDING_MIN_TRAVEL;
}

/** The reel class name of a digit place, from the ones place up. */
const PLACE_CLASSES = ['ones', 'tens', 'hundreds', 'thousands'];

/**
 * The number of reels the effect builds for a pool: the digits of the pool's largest number,
 * capped at {@link SLOT_MAX_DIGITS}, and the standard two when the host gave no usable
 * `poolMax`. Fixed for the whole game — the drawn number never changes it, so the reel count
 * cannot hint at the drawn number.
 */
export function slotReelCount(poolMax: number | undefined): number {
  return Math.min(digitCountOf(poolMax), SLOT_MAX_DIGITS);
}

/**
 * The landing times of `count` reels, in milliseconds from the stop request, left reel first:
 * two reels keep the original tens-then-ones landings, a single reel lands like the ones reel,
 * and more reels spread evenly between {@link SLOT_FIRST_LAND_MS} and {@link SLOT_ONES_LAND_MS},
 * the ones reel always last.
 */
export function reelLandMs(count: number): readonly number[] {
  if (count <= 1) {
    return [SLOT_ONES_LAND_MS];
  }
  if (count === 2) {
    return [SLOT_TENS_LAND_MS, SLOT_ONES_LAND_MS];
  }
  const times: number[] = [];
  for (let index = 0; index < count; index += 1) {
    times.push(
      Math.round(
        SLOT_FIRST_LAND_MS + ((SLOT_ONES_LAND_MS - SLOT_FIRST_LAND_MS) * index) / (count - 1),
      ),
    );
  }
  return times;
}

/** The transform that puts the cell at `offset` into the reel window. */
function cellTransform(offset: number): string {
  return `translateY(-${(offset * 100) / SLOT_STRIP_CELLS}%)`;
}

export function createSlotEffect(deps: SlotEffectDeps = DEFAULT_DEPS): EffectDefinition {
  return {
    id: 'slot',
    rendering: 'dom',
    // The clacks follow the reels the pool gets: one per reel, at its landing time. All reels'
    // decelerations start at the stop request.
    sounds: (pool) => ({
      loop: 'drum-roll',
      stop: reelLandMs(slotReelCount(pool.poolMax)).map((atMs) => ({ sound: 'stop', atMs })),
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

      // Build everything now, but add it to the container only on start(). The reels the pool
      // gets are fixed for the whole game (see slotReelCount); from three reels up the badge
      // moves to a row of its own below them (see the slot--stacked rule in slot.css).
      const reelCount = slotReelCount(poolMax);
      const baseClassName = [
        'slot',
        reducedMotion ? 'slot--reduced' : '',
        reelCount > 2 ? 'slot--stacked' : '',
      ]
        .filter((name) => name !== '')
        .join(' ');
      const root = element('div', baseClassName);

      // The CSS hook that keeps the reels inside the container at any count.
      root.style.setProperty('--slot-reel-count', String(reelCount));

      // The waiting state: one reel window per digit, one digit tall. Only the scrolling reels
      // carry the digit strip; reduced motion keeps the frames empty, so nothing can be misread
      // as a result.
      const reels = element('div', 'slot-reels', root);
      reels.setAttribute('role', 'img');
      reels.setAttribute('aria-label', messages.effectDrawing);
      const buildReel = (reelClassName: string): HTMLElement => {
        const reel = element('div', `slot-reel ${reelClassName}`, reels);
        const strip = element('div', 'slot-strip', reel);
        if (!reducedMotion) {
          for (let i = 0; i < SLOT_STRIP_CELLS; i++) {
            element('span', 'slot-cell', strip).textContent = String(i % 10);
          }
        }
        return strip;
      };
      // Left to right, from the most to the least significant digit; the class names keep the
      // original tens and ones for the standard two reels.
      const strips: HTMLElement[] = [];
      for (let place = reelCount - 1; place >= 0; place -= 1) {
        strips.push(buildReel(`slot-reel--${PLACE_CLASSES[place] ?? 'ones'}`));
      }

      const shown = element('div', 'slot-result', root);
      shown.hidden = true;
      shown.setAttribute('aria-live', 'polite');
      const label = element('span', 'slot-label', shown);
      // The number is announced through this element; in reel mode the reels show the digits and
      // this stays screen-reader-only (see slot.css).
      const number = element('span', 'slot-number', shown);

      const flash = element('div', 'slot-flash', root);
      flash.setAttribute('aria-hidden', 'true');

      // Each reel starts a few cells ahead of the one before it, so the reels do not scroll in
      // lockstep.
      const offsets = strips.map((_, index) => (index * ONES_START_OFFSET) % SLOT_SPIN_CELLS);
      let tickTimer: unknown = null;
      let settleTimer: unknown = null;
      let finish: (() => void) | null = null;

      const applyOffsets = () => {
        strips.forEach((strip, index) => {
          strip.style.transform = cellTransform(offsets[index] ?? 0);
        });
      };

      const tick = () => {
        tickTimer = null;
        for (let index = 0; index < offsets.length; index += 1) {
          offsets[index] = ((offsets[index] ?? 0) + 1) % SLOT_SPIN_CELLS;
        }
        applyOffsets();
        tickTimer = deps.setTimeout(tick, SLOT_TICK_MS);
      };

      const stopTicking = () => {
        if (tickTimer !== null) {
          deps.clearTimeout(tickTimer);
          tickTimer = null;
        }
      };

      const settle = () => {
        settleTimer = null;
        // The badge pop and the stage flash have run to their ends: rest on the
        // static badge and the invisible flash, so showing the slot again cannot
        // replay them. A display-mode switch hides the main column with
        // `display: none`, which cancels the animations, and showing it again would
        // restart the badge from invisible (#106). The reels' landing is a
        // transition on their inline transform, which a re-show does not restart,
        // so their class stays.
        label.className = 'slot-label';
        flash.className = 'slot-flash';
        const resolve = finish;
        finish = null;
        resolve?.();
      };

      /** Freezes one reel's scroll and decelerates it into the cell of `digit` over `durationMs`. */
      const land = (strip: HTMLElement, offset: number, digit: number, durationMs: number) => {
        const target = landingOffset(offset, digit);
        // The duration and the easing are set per strip: each reel's deceleration runs until its
        // landing time (the ones reel's is the longest), and each easing starts at the suspense
        // spin speed.
        strip.style.setProperty('--slot-reel-ms', `${durationMs}ms`);
        strip.style.setProperty(
          '--slot-ease-x1',
          String(landingEaseX1(target - offset, durationMs)),
        );
        strip.className = 'slot-strip slot-strip--landing';
        strip.style.transform = cellTransform(target);
      };

      /** Lands on the plain number display: for numbers the reels cannot show, and for reduced motion. */
      const showPlain = () => {
        reels.hidden = true;
        root.className = `${baseClassName} slot--plain`;
        shown.hidden = false;
      };

      return {
        start() {
          container.append(root);
          applyOffsets();
          if (!reducedMotion) {
            tickTimer = deps.setTimeout(tick, SLOT_TICK_MS);
          }
        },
        requestStop(result: EffectResult) {
          // Show exactly the result the draw engine decided.
          label.textContent = result.label ?? '';
          label.hidden = result.label === null;
          const digits = String(result.number);
          number.textContent = digits;
          // The CSS sizes the plain display from its digit count, so a long number still fits.
          number.style.setProperty('--slot-digits', String(digits.length));
          stopTicking();

          if (reducedMotion || result.number < 0 || digits.length > reelCount) {
            // The reels cannot show this number: the plain display shows it exactly, at once.
            showPlain();
            return Promise.resolve();
          }

          // The badge and the flash follow the ones reel: they start when it lands, after
          // SLOT_ONES_LAND_MS, and the stop settles once the flash ends (SLOT_LAND_MS).
          root.style.setProperty('--slot-reveal-delay-ms', `${SLOT_ONES_LAND_MS}ms`);
          root.style.setProperty('--slot-badge-ms', `${SLOT_BADGE_MS}ms`);
          root.style.setProperty('--slot-flash-ms', `${SLOT_FLASH_MS}ms`);
          // Every reel starts decelerating together and lands a stagger later, the ones reel
          // last; each deceleration runs until its landing time.
          const times = reelLandMs(reelCount);
          strips.forEach((strip, index) => {
            const place = reelCount - 1 - index;
            land(
              strip,
              offsets[index] ?? 0,
              Math.floor(result.number / 10 ** place) % 10,
              times[index] ?? SLOT_ONES_LAND_MS,
            );
          });
          // The reels stay visible as the number, but stop announcing "Drawing…".
          reels.setAttribute('aria-hidden', 'true');
          shown.hidden = false;
          label.className = 'slot-label slot-label--pop';
          flash.className = 'slot-flash slot-flash--on';
          return new Promise<void>((resolve) => {
            finish = resolve;
            // A timer, not `animationend`, which never fires in a hidden tab and would block the draw.
            settleTimer = deps.setTimeout(settle, SLOT_LAND_MS);
          });
        },
        dispose() {
          stopTicking();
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

/** The Slot effect, as registered with the host. */
export const slotEffect: EffectDefinition = createSlotEffect();
