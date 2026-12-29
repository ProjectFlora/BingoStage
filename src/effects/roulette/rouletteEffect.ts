/**
 * The Roulette effect (#21): a wheel of numbers spins during the suspense, then decelerates so the
 * pointer lands on the drawn number's segment; the result appears large beside the wheel once the
 * pointer has stopped. See `docs/effects.md` for the effect interface.
 *
 * - Suspense: the wheel turns one {@link ROULETTE_STEP_DEG} step every {@link ROULETTE_TICK_MS} on
 *   an injected timer, like the Slot reels, so the effect always knows its exact rotation and the
 *   landing starts seamlessly from the current motion. The segments are built from
 *   `context.remaining`, which the host supplies before it records the draw, so the drawn number is
 *   always in the pool the wheel is built from. At most {@link ROULETTE_MAX_SEGMENTS} segments:
 *   with a larger pool the visible segments are a deterministic even sampling (no RNG in effects,
 *   the shuffle effect's precedent). When the host gives no numbers, the effect shows the still
 *   three-dots waiting state instead and never a number it cannot confirm as undrawn
 * - Stop: the target rotation puts the result segment's center exactly at the pointer, reached
 *   after a base travel of {@link ROULETTE_BASE_TRAVEL_DEG} plus the alignment delta. A CSS
 *   `transform` transition with `cubic-bezier(x1, 1, 1, 1)` decelerates into it; x1 makes the
 *   initial angular speed exactly the spin speed, so pressing Stop never speeds the wheel up, and
 *   the speed decreases monotonically to rest with no overshoot (the Slot `landingEaseX1` formula,
 *   in degrees). The result scales in beside the wheel after the pointer stops, and the stop
 *   settles after {@link ROULETTE_DECEL_MS} + {@link ROULETTE_RESULT_MS} on a timer, not on
 *   `transitionend`, which never fires in a hidden tab
 * - If the result is not among the visible segments (only possible when more than
 *   {@link ROULETTE_MAX_SEGMENTS} numbers remain), the stop swaps segment 0's label to the result
 *   and lands on it: the swap happens while the wheel is still fast, and the result still appears
 *   large beside the wheel
 * - Accessibility follows the shuffle effect: the stage is a `role="img"` named by
 *   `messages.effectDrawing`, and the complete result is mirrored into a screen-reader-only
 *   `aria-live` region as one update once the result is visible: at once in reduced motion and in
 *   the no-numbers fallback, and with the settle timer otherwise
 * - Reduced motion: the wheel stands still, and `requestStop` shows the result at once and
 *   resolves at once. The still wheel still points at the result: the stop applies the landing
 *   rotation at once, without a transition, through the same segment lookup as the animated
 *   landing, so the pointer rests on the result segment (swapping it in when the sampling left it
 *   out) with no motion at any point
 * - Sound: a drum roll while the wheel spins, one click per nominal segment boundary of the
 *   deceleration as a timed `stop` cue — the clicks thin out exactly as the wheel slows — and a
 *   chime once the result is visible. Reduced motion and the fallback settle at once, and the host
 *   drops every click that has not started
 */
import './roulette.css';
import type { EffectDefinition, EffectResult, TimedSound } from '../types';

/** The most segments the wheel shows; a larger pool is sampled down to this many. */
export const ROULETTE_MAX_SEGMENTS = 12;
/** How long the suspense waits between two rotation steps, in milliseconds. */
export const ROULETTE_TICK_MS = 40;
/** How many degrees the wheel turns per suspense step, so the spin is 550°/s. */
export const ROULETTE_STEP_DEG = 22;
/**
 * The degrees the wheel always travels while decelerating, before the alignment delta (0–359°)
 * that puts the result segment's center at the pointer. Enough runway to read as a spin-down.
 */
export const ROULETTE_BASE_TRAVEL_DEG = 720;
/** How long the deceleration takes until the pointer rests, in milliseconds. */
export const ROULETTE_DECEL_MS = 3000;
/**
 * How long the result takes to scale in beside the wheel after the pointer rests, in milliseconds.
 * The stop settles after the deceleration plus this.
 */
export const ROULETTE_RESULT_MS = 400;

/** The wheel's segment width in degrees for `count` segments. */
const segmentWidthDeg = (count: number): number => 360 / count;

/**
 * The numbers the wheel shows: all of them when the pool fits, otherwise a deterministic even
 * sampling (the same pool always shows the same numbers). The host supplies the remaining numbers
 * in ascending order and the drawn number is still in the pool, so the result is in `remaining`;
 * when it is not among the sampled labels, `requestStop` swaps it in.
 */
export function sampleSegments(
  remaining: readonly number[],
  max: number = ROULETTE_MAX_SEGMENTS,
): number[] {
  if (remaining.length <= max) {
    return [...remaining];
  }
  const segments: number[] = [];
  for (let i = 0; i < max; i++) {
    segments.push(remaining[Math.floor((i * remaining.length) / max)] as number);
  }
  return segments;
}

/**
 * The wheel rotation in degrees that puts segment `index`'s center at the pointer, starting from
 * `currentDeg`: always forward, at least {@link ROULETTE_BASE_TRAVEL_DEG} of travel, and exactly
 * on the segment's center. The pointer reads the wheel-local angle `−R (mod 360)`, so the landing
 * rotation is congruent to `−(index + ½)·segmentWidth` (mod 360).
 */
export function landingRotationDeg(currentDeg: number, index: number, count: number): number {
  const center = (index + 0.5) * segmentWidthDeg(count);
  const delta = (((-center - ROULETTE_BASE_TRAVEL_DEG - currentDeg) % 360) + 360) % 360;
  return currentDeg + ROULETTE_BASE_TRAVEL_DEG + delta;
}

/**
 * The `x1` control point of the landing easing `cubic-bezier(x1, 1, 1, 1)` for `travelDeg` over
 * `durationMs`. The family's initial slope is `1 / x1` times the average speed; setting
 * `x1 = tickMs·travelDeg / (stepDeg·durationMs)` makes the initial angular speed exactly the
 * suspense spin speed (`stepDeg` per `tickMs`), so pressing Stop never speeds the wheel up. The
 * speed then decreases monotonically to rest with no overshoot: the pointer rests exactly on the
 * result segment.
 */
function landingEaseX1(travelDeg: number, durationMs: number): number {
  return (ROULETTE_TICK_MS * travelDeg) / (ROULETTE_STEP_DEG * durationMs);
}

/** The deceleration clicks: one per nominal segment boundary of a full wheel of {@link ROULETTE_MAX_SEGMENTS}. */
const CLICK_COUNT = ROULETTE_BASE_TRAVEL_DEG / segmentWidthDeg(ROULETTE_MAX_SEGMENTS);

/**
 * The times, in milliseconds from the stop request, at which the deceleration clicks sound: one
 * per nominal segment boundary, at the moments the nominal deceleration passes each boundary, so
 * the clicks thin out exactly as the wheel slows. The easing's progress is `y(s) = 1 − (1 − s)³`,
 * inverted in closed form for each boundary's progress; the click sounds at `x(s)·DECEL_MS` of the
 * same `cubic-bezier(x1, 1, 1, 1)` family the landing uses. Per-draw boundary crossings vary with
 * the segment count and the alignment, so the times follow the nominal curve rather than the exact
 * crossings; the tempo still matches the deceleration.
 */
export function clickTimesMs(): readonly number[] {
  const x1 = landingEaseX1(ROULETTE_BASE_TRAVEL_DEG, ROULETTE_DECEL_MS);
  const times: number[] = [];
  for (let k = 1; k <= CLICK_COUNT; k++) {
    const s = 1 - Math.cbrt(1 - k / CLICK_COUNT);
    const x = 3 * x1 * s * (1 - s) ** 2 + 3 * s * s * (1 - s) + s ** 3;
    times.push(Math.round(x * ROULETTE_DECEL_MS));
  }
  return times;
}

/**
 * The deceleration clicks, as the timed `stop` cue. Every click has time `> 0`, so a result shown
 * at once settles at once and the host drops all of them.
 */
const STOP_CLICKS: readonly TimedSound[] = Object.freeze(
  clickTimesMs().map((atMs) => Object.freeze({ sound: 'tick', atMs })),
);

/** The timers the effect uses. Injected so tests control time; the globals by default. */
export interface RouletteEffectDeps {
  readonly setTimeout: (callback: () => void, ms: number) => unknown;
  readonly clearTimeout: (id: unknown) => void;
}

const DEFAULT_DEPS: RouletteEffectDeps = {
  setTimeout: (callback, ms) => globalThis.setTimeout(callback, ms),
  clearTimeout: (id) => globalThis.clearTimeout(id as ReturnType<typeof setTimeout>),
};

export function createRouletteEffect(deps: RouletteEffectDeps = DEFAULT_DEPS): EffectDefinition {
  return {
    id: 'roulette',
    rendering: 'dom',
    sounds: { loop: 'drum-roll', stop: STOP_CLICKS, reveal: 'chime' },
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
      const baseClassName = reducedMotion ? 'roulette roulette--reduced' : 'roulette';
      const root = element('div', baseClassName);

      // The waiting state: the stage announces "drawing…"; inside it, the wheel of remaining
      // numbers, or the dots fallback when the host gave no numbers.
      const stage = element('div', 'roulette-stage', root);
      stage.setAttribute('role', 'img');
      stage.setAttribute('aria-label', messages.effectDrawing);

      const segments = hasNumbers ? sampleSegments(remaining as readonly number[]) : [];
      const segmentLabels: HTMLElement[] = [];
      const wheel = hasNumbers ? element('div', 'roulette-wheel', stage) : null;
      if (wheel !== null) {
        // The segment colors: one conic-gradient stop per segment, alternating two tones.
        const width = segmentWidthDeg(segments.length);
        const stops: string[] = [];
        segments.forEach((_, index) => {
          const tone = index % 2 === 0 ? 'a' : 'b';
          stops.push(
            `var(--roulette-segment-${tone}) ${index * width}deg ${(index + 1) * width}deg`,
          );
        });
        wheel.style.setProperty('--roulette-gradient', `conic-gradient(${stops.join(', ')})`);
        segments.forEach((number, index) => {
          const label = element('span', 'roulette-segment-label', wheel);
          label.textContent = String(number);
          label.style.setProperty('--roulette-segment-angle', `${(index + 0.5) * width}deg`);
          segmentLabels.push(label);
        });
        element('div', 'roulette-pointer', stage);
      }
      const dots = wheel === null ? element('div', 'roulette-dots', stage) : null;
      if (dots !== null) {
        // No numbers from the host: show the dots and no number the pool may not contain.
        for (let i = 0; i < 3; i++) {
          element('span', 'roulette-dot', dots);
        }
      }

      // The result: the label badge and the number, shown large beside the wheel when the pointer
      // rests. Rendered from the start so its space is reserved and the layout never shifts on the
      // landing; empty until the result arrives.
      const shown = element('div', 'roulette-result', root);
      const label = element('span', 'roulette-label', shown);
      // The badge shows no text before the result: hide it so the reserved space stays empty.
      label.hidden = true;
      const number = element('span', 'roulette-number', shown);

      // The screen-reader mirror of the result: the only place the number is announced from. It
      // stays rendered but empty until the result arrives, so the text changes inside an active
      // live region (the CSS clips it to a visually hidden box; `hidden` would drop it from the
      // accessibility tree and the change would go unannounced).
      const mirror = element('div', 'roulette-mirror', root);
      mirror.setAttribute('aria-live', 'polite');

      let rotationDeg = 0;
      let tickTimer: unknown = null;
      let settleTimer: unknown = null;
      let finish: (() => void) | null = null;

      const applyRotation = () => {
        if (wheel !== null) {
          wheel.style.transform = `rotate(${rotationDeg}deg)`;
        }
      };

      const tick = () => {
        tickTimer = null;
        rotationDeg = (rotationDeg + ROULETTE_STEP_DEG) % 360;
        applyRotation();
        tickTimer = deps.setTimeout(tick, ROULETTE_TICK_MS);
      };

      const stopTicking = () => {
        if (tickTimer !== null) {
          deps.clearTimeout(tickTimer);
          tickTimer = null;
        }
      };

      const settle = () => {
        settleTimer = null;
        // The result's scale-in has run to its end: rest on the static result, so
        // showing the slot again cannot replay the landing. A display-mode switch
        // hides the main column with `display: none`, which cancels the animation,
        // and showing it again would restart it from invisible (#106). The wheel's
        // landing is a transition on its inline transform, which a re-show does not
        // restart, so its class stays.
        shown.className = 'roulette-result';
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
       * The index of the segment showing `number`, swapping segment 0's label to the result when
       * the sampling left it out. Both the animated landing and the still reduced-motion stop use
       * it, so the wheel always shows the result and the pointer always rests on its segment.
       */
      const segmentIndexOf = (number: number): number => {
        const index = segments.indexOf(number);
        if (index !== -1) {
          return index;
        }
        segments[0] = number;
        const swapped = segmentLabels[0];
        if (swapped !== undefined) {
          swapped.textContent = String(number);
        }
        return 0;
      };

      return {
        start() {
          container.append(root);
          if (wheel !== null && !reducedMotion) {
            applyRotation();
            tickTimer = deps.setTimeout(tick, ROULETTE_TICK_MS);
          }
        },
        requestStop(result: EffectResult) {
          // Show exactly the result the draw engine decided.
          label.textContent = result.label ?? '';
          label.hidden = result.label === null;
          const digits = String(result.number);
          number.textContent = digits;
          // The CSS sizes the number from its digit count, so a long number still fits.
          number.style.setProperty('--roulette-digits', String(digits.length));
          stopTicking();
          // The stage stops announcing "Drawing…"; the mirror, active and empty, takes over.
          stage.setAttribute('aria-hidden', 'true');

          if (wheel === null || reducedMotion) {
            if (wheel !== null) {
              // Point the still wheel at the result's segment, through the same lookup the
              // animated landing uses. The rotation applies at once and the base wheel has no
              // transition, so reduced motion sees the pointer move through no motion at all.
              const stillIndex = segmentIndexOf(result.number);
              rotationDeg = landingRotationDeg(rotationDeg, stillIndex, segments.length);
              applyRotation();
            }
            // No wheel to land on, or no motion allowed: the result shows at once, still, and the
            // waiting dots go away.
            if (dots !== null) {
              dots.hidden = true;
            }
            announce(result);
            return Promise.resolve();
          }

          // Land on the result's segment: swap it in when the sampling left it out.
          const index = segmentIndexOf(result.number);
          const target = landingRotationDeg(rotationDeg, index, segments.length);
          const travel = target - rotationDeg;
          wheel.style.setProperty('--roulette-decel-ms', `${ROULETTE_DECEL_MS}ms`);
          wheel.style.setProperty(
            '--roulette-ease-x1',
            String(landingEaseX1(travel, ROULETTE_DECEL_MS)),
          );
          wheel.className = 'roulette-wheel roulette-wheel--landing';
          wheel.style.transform = `rotate(${target}deg)`;
          // The result scales in beside the wheel after the pointer rests; the stop settles once
          // it has scaled in.
          root.style.setProperty('--roulette-result-delay-ms', `${ROULETTE_DECEL_MS}ms`);
          root.style.setProperty('--roulette-result-ms', `${ROULETTE_RESULT_MS}ms`);
          shown.className = 'roulette-result roulette-result--landing';
          return new Promise<void>((resolve) => {
            finish = resolve;
            // A timer, not `transitionend`, which never fires in a hidden tab and would block the draw.
            settleTimer = deps.setTimeout(() => {
              announce(result);
              settle();
            }, ROULETTE_DECEL_MS + ROULETTE_RESULT_MS);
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

/** The Roulette effect, as registered with the host. */
export const rouletteEffect: EffectDefinition = createRouletteEffect();
