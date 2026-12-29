/**
 * The Number shuffle effect: during the suspense the numbers still in the pool fill the stage as a
 * grid and blink with random, independent timings; on the stop everything dims and the result
 * scales up in the center. See `docs/effects.md` for the effect interface.
 *
 * - Suspense: the grid is built from `context.remaining`, the numbers still in the pool, exactly as
 *   the host gives them, and sized from the pool count — a near-square grid of fractional tracks, so
 *   a pool of any size keeps every remaining number on the stage and the cells shrink with it. Each
 *   cell blinks through a CSS `opacity` keyframe animation whose duration
 *   and phase come from a deterministic integer hash of the cell index — a duration within
 *   [`SHUFFLE_BLINK_MIN_MS`, `SHUFFLE_BLINK_MAX_MS`) and a negative delay within its duration — so
 *   every cell starts mid-cycle and the cells blink independently, with no script running during
 *   the loop and no RNG in the effect interface (Card flip sets the precedent of deterministic
 *   motion). When the host does not provide `remaining` (or provides it empty), the effect shows
 *   the still three-dots waiting state instead and never a number it cannot confirm as undrawn
 * - Stop: the grid stops blinking and the stage dims, and the result — the label badge and the
 *   number, sized by digit count like Simple — scales up in the center over {@link SHUFFLE_LAND_MS}.
 *   The stop settles on a timer rather than `animationend`, which never fires in a hidden tab
 * - Accessibility follows Card flip: the stage is a `role="img"` named by `messages.effectDrawing`,
 *   and the complete result is mirrored into a screen-reader-only `aria-live` region as one update
 *   once the result is visible: at once in reduced motion, and with the settle timer otherwise
 * - Reduced motion: the grid (or the dots) stands still, and `requestStop` shows the result at once
 *   and resolves at once
 * - Sound: an electronic murmur while the numbers blink, a whoosh on the stop, and a chime once
 *   the result is visible
 */
import './shuffle.css';
import type { EffectDefinition, EffectResult } from '../types';

/** How long the stop takes until the effect has settled, in milliseconds. The CSS reads the same value. */
export const SHUFFLE_LAND_MS = 800;
/** The shortest blink a cell may have, in milliseconds. */
export const SHUFFLE_BLINK_MIN_MS = 700;
/** The longest blink a cell may have (excluded), in milliseconds. */
export const SHUFFLE_BLINK_MAX_MS = 1500;

/** The timers the effect uses. Injected so tests control time; the globals by default. */
export interface ShuffleEffectDeps {
  readonly setTimeout: (callback: () => void, ms: number) => unknown;
  readonly clearTimeout: (id: unknown) => void;
}

const DEFAULT_DEPS: ShuffleEffectDeps = {
  setTimeout: (callback, ms) => globalThis.setTimeout(callback, ms),
  clearTimeout: (id) => globalThis.clearTimeout(id as ReturnType<typeof setTimeout>),
};

/**
 * A deterministic pseudo-random value for a cell index: an odd multiplier mixes the index, then
 * xorshift32 scatters it. The effect interface injects no random source, and the blink timings must
 * be stable for the tests, so the "random" per-cell durations and phases come from this hash.
 */
function cellRandom(index: number): number {
  let x = Math.imul(index + 1, 2654435761) | 1;
  x ^= x << 13;
  x ^= x >>> 17;
  x ^= x << 5;
  return x >>> 0;
}

export function createShuffleEffect(deps: ShuffleEffectDeps = DEFAULT_DEPS): EffectDefinition {
  return {
    id: 'shuffle',
    rendering: 'dom',
    sounds: { loop: 'murmur', stop: 'whoosh', reveal: 'chime' },
    create({ container, messages, reducedMotion, remaining }) {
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
      const hasNumbers = remaining !== undefined && remaining.length > 0;
      const baseClassName = reducedMotion ? 'shuffle shuffle--reduced' : 'shuffle';
      const root = element('div', baseClassName);

      // The waiting state: the stage announces "drawing…"; inside it, the grid of remaining
      // numbers, or the dots fallback when the host gave no numbers. The stage is a role="img",
      // so its subtree is not announced: the result is mirrored into the aria-live region below.
      const stage = element('div', 'shuffle-stage', root);
      stage.setAttribute('role', 'img');
      stage.setAttribute('aria-label', messages.effectDrawing);

      const grid = element('div', 'shuffle-grid', stage);
      if (hasNumbers) {
        const numbers = remaining as readonly number[];
        // Size the grid from the pool count: a near-square grid (ceil(sqrt(n)) columns and the
        // rows they need) whose tracks are fractions of the stage (see shuffle.css), so every
        // number stays on the stage — the cells shrink with the pool instead of rows overflowing
        // it and being clipped.
        const cols = Math.max(1, Math.ceil(Math.sqrt(numbers.length)));
        const rows = Math.max(1, Math.ceil(numbers.length / cols));
        grid.style.setProperty('--shuffle-cols', String(cols));
        grid.style.setProperty('--shuffle-rows', String(rows));
        let maxDigits = 1;
        numbers.forEach((number, index) => {
          const cell = element('span', 'shuffle-cell', grid);
          const digits = String(number);
          cell.textContent = digits;
          maxDigits = Math.max(maxDigits, digits.length);
          // The independent blink timing: a duration within the range and a negative phase within
          // it, so the cell starts mid-cycle. Both come from the index hash, so the same pool
          // always blinks the same way.
          const random = cellRandom(index);
          const duration =
            SHUFFLE_BLINK_MIN_MS + (random % (SHUFFLE_BLINK_MAX_MS - SHUFFLE_BLINK_MIN_MS));
          const phase = (random >>> 10) % duration;
          cell.style.setProperty('animation-duration', `${duration}ms`);
          cell.style.setProperty('animation-delay', `${phase - duration}ms`);
        });
        // The widest number of the pool: the CSS keeps each cell's text inside its cell.
        grid.style.setProperty('--shuffle-cell-digits', String(maxDigits));
        const dots = element('div', 'shuffle-dots', stage);
        dots.hidden = true;
      } else {
        // No numbers from the host: show the dots and no number the pool may not contain.
        grid.hidden = true;
        const dots = element('div', 'shuffle-dots', stage);
        for (let i = 0; i < 3; i++) {
          element('span', 'shuffle-dot', dots);
        }
      }

      // The result: the label badge and the number, shown in the center when the stop lands.
      const shown = element('div', 'shuffle-result', root);
      shown.hidden = true;
      const label = element('span', 'shuffle-label', shown);
      const number = element('span', 'shuffle-number', shown);

      // The screen-reader mirror of the result: the only place the number is announced from. It
      // stays rendered but empty until the result arrives, so the text changes inside an active
      // live region (the CSS clips it to a visually hidden box; `hidden` would drop it from the
      // accessibility tree and the change would go unannounced).
      const mirror = element('div', 'shuffle-shown', root);
      mirror.setAttribute('aria-live', 'polite');

      let timer: unknown = null;
      let finish: (() => void) | null = null;

      const settle = () => {
        timer = null;
        // The reveal animation has run to its end: rest on a static settled
        // state - the dimmed stage, the still cells, and the result without its
        // reveal animation - so showing the slot again cannot replay any of it.
        // A display-mode switch hides the main column with `display: none`,
        // which cancels the animations, and showing it again would restart the
        // reveal from invisible (#106).
        root.className = `${baseClassName} shuffle--settled`;
        const resolve = finish;
        finish = null;
        resolve?.();
      };

      /**
       * Writes the complete result into the live region as one update, so a screen reader reads
       * the label and the number together as a single phrase. Called once the result is visible:
       * at once in reduced motion, and with the settle when the result scales up. A cancelled stop
       * disposes before the timer fires, and the region keeps its empty text.
       */
      const announce = (result: EffectResult) => {
        const parts = result.label === null ? [] : [result.label];
        parts.push(String(result.number));
        mirror.textContent = parts.join(' ');
      };

      return {
        start() {
          container.append(root);
        },
        requestStop(result: EffectResult) {
          // Show exactly the result the draw engine decided.
          label.textContent = result.label ?? '';
          label.hidden = result.label === null;
          const digits = String(result.number);
          number.textContent = digits;
          // The CSS sizes the number from its digit count, so a long number still fits the stage.
          number.style.setProperty('--shuffle-digits', String(digits.length));
          shown.hidden = false;
          // Hand the landing duration to the CSS, so both read one source.
          root.style.setProperty('--shuffle-land-ms', `${SHUFFLE_LAND_MS}ms`);
          // The stage stops announcing "Drawing…"; the mirror, active and empty, takes over when
          // the result is visible.
          stage.setAttribute('aria-hidden', 'true');

          if (reducedMotion) {
            // No scaling up: the result shows at once, still, and can be announced at once.
            root.className = `${baseClassName} shuffle--instant`;
            announce(result);
            return Promise.resolve();
          }

          root.className = `${baseClassName} shuffle--stopping`;
          return new Promise<void>((resolve) => {
            finish = resolve;
            // A timer, not `animationend`, which never fires in a hidden tab and would block the
            // draw. The result is announced with the settle, once it has scaled up.
            timer = deps.setTimeout(() => {
              announce(result);
              settle();
            }, SHUFFLE_LAND_MS);
          });
        },
        dispose() {
          if (timer !== null) {
            deps.clearTimeout(timer);
          }
          root.remove();
          settle();
        },
      };
    },
  };
}

/** The Number shuffle effect, as registered with the host. */
export const shuffleEffect: EffectDefinition = createShuffleEffect();
