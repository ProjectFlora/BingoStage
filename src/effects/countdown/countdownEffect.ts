/**
 * The Countdown effect (#25): a "READY?" pulse during the suspense, then on stop a 3-2-1
 * countdown with a ring per digit and a beep per digit, and the result about three seconds after
 * the stop request. See `docs/effects.md` for the effect interface.
 *
 * - Suspense: the "READY?" text (from i18n, never hard-coded) pulses slowly with a CSS animation
 *   of `transform` and `opacity`; no script runs during the suspense loop. The countdown digits
 *   are the locale-neutral numerals 3, 2, 1, like the slot reels' and roulette's numbers
 * - Stop: the digits appear one {@link COUNTDOWN_STEP_MS} apart, each with a one-shot ring ping,
 *   on injected timers, so the effect never depends on `animationend`, which never fires in a
 *   hidden tab. The result appears at {@link COUNTDOWN_RESULT_AT_MS}, scales in for
 *   {@link COUNTDOWN_RESULT_ANIM_MS}, and the stop settles at {@link COUNTDOWN_SETTLE_MS} on a
 *   timer
 * - The first beat starts {@link COUNTDOWN_LEAD_IN_MS} after the stop request and every timed stop
 *   sound has a time greater than zero (the roulette and split-flap precedent): a result shown at
 *   once settles at once, and the host drops every timed sound, so an instant result is never
 *   followed by a late beep
 * - Sound: one beep per digit and a high tone at the result as a timed `stop` cue, and a chime as
 *   the `reveal` cue once the result is fully visible
 * - Accessibility follows the roulette effect: the stage is a `role="img"` named by
 *   `messages.effectDrawing` while the number is not shown yet, and the complete result is
 *   mirrored into a screen-reader-only `aria-live` region as one update once the result is
 *   visible: at once in reduced motion, and with the settle timer otherwise
 * - Reduced motion: the READY? stands still, and `requestStop` shows the result at once and
 *   resolves at once
 * - Dispose at any time: the timers stop, everything is removed, and a pending stop resolves
 */
import './countdown.css';
import type { EffectDefinition, EffectResult, TimedSound } from '../types';

/** The delay from the stop request to the first beat, in milliseconds. */
export const COUNTDOWN_LEAD_IN_MS = 150;
/** How long each countdown digit stays on screen, in milliseconds. */
export const COUNTDOWN_STEP_MS = 1000;
/** The digits of the countdown, in the order they appear. Locale-neutral numerals. */
export const COUNTDOWN_DIGITS: readonly string[] = Object.freeze(['3', '2', '1']);
/**
 * When the result appears after the stop request, in milliseconds: one step after the last digit,
 * so the digits at 150/1150/2150 ms and the result at 3150 ms — about three seconds, as the
 * issue and the settings description say.
 */
export const COUNTDOWN_RESULT_AT_MS =
  COUNTDOWN_LEAD_IN_MS + COUNTDOWN_DIGITS.length * COUNTDOWN_STEP_MS;
/** How long the result takes to scale in, in milliseconds. The stop settles after it. */
export const COUNTDOWN_RESULT_ANIM_MS = 400;
/** When the stop settles after the stop request, in milliseconds. */
export const COUNTDOWN_SETTLE_MS = COUNTDOWN_RESULT_AT_MS + COUNTDOWN_RESULT_ANIM_MS;

/**
 * The stop cue: one beep as each digit appears and the high tone at the result. Every time is
 * greater than zero, so a result shown at once settles at once and the host drops all of them.
 */
export const STOP_SOUNDS: readonly TimedSound[] = Object.freeze([
  Object.freeze({ sound: 'beep', atMs: COUNTDOWN_LEAD_IN_MS }),
  Object.freeze({ sound: 'beep', atMs: COUNTDOWN_LEAD_IN_MS + COUNTDOWN_STEP_MS }),
  Object.freeze({ sound: 'beep', atMs: COUNTDOWN_LEAD_IN_MS + 2 * COUNTDOWN_STEP_MS }),
  Object.freeze({ sound: 'beep-high', atMs: COUNTDOWN_RESULT_AT_MS }),
]);

/** One beat of the stop sequence: it runs at `atMs` after the stop request. */
interface CountdownStep {
  readonly atMs: number;
  readonly run: () => void;
}

/** The timers the effect uses. Injected so tests control time; the globals by default. */
export interface CountdownEffectDeps {
  readonly setTimeout: (callback: () => void, ms: number) => unknown;
  readonly clearTimeout: (id: unknown) => void;
}

const DEFAULT_DEPS: CountdownEffectDeps = {
  setTimeout: (callback, ms) => globalThis.setTimeout(callback, ms),
  clearTimeout: (id) => globalThis.clearTimeout(id as ReturnType<typeof setTimeout>),
};

export function createCountdownEffect(deps: CountdownEffectDeps = DEFAULT_DEPS): EffectDefinition {
  return {
    id: 'countdown',
    rendering: 'dom',
    sounds: { stop: STOP_SOUNDS, reveal: 'chime' },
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
      const baseClassName = reducedMotion ? 'countdown countdown--reduced' : 'countdown';
      const root = element('div', baseClassName);

      // The waiting state: the stage announces "drawing…"; inside it the READY? pulses.
      const stage = element('div', 'countdown-stage', root);
      stage.setAttribute('role', 'img');
      stage.setAttribute('aria-label', messages.effectDrawing);
      const ready = element('span', 'countdown-ready', stage);
      ready.textContent = messages.effectCountdownReady;

      // The countdown display: one digit element, and one ring per digit. Each ring pings once,
      // the moment its digit appears, so its one-shot CSS animation runs from its start with no
      // animation-restart trick.
      const display = element('div', 'countdown-display', root);
      display.hidden = true;
      const digit = element('span', 'countdown-digit', display);
      const rings: HTMLElement[] = [];
      for (let i = 0; i < COUNTDOWN_DIGITS.length; i++) {
        const ring = element('span', 'countdown-ring', display);
        ring.hidden = true;
        rings.push(ring);
      }

      // The result: the label badge and the number, shown once the countdown ends. Rendered from
      // the start so its space is reserved and the layout never shifts on the landing; empty
      // until the result arrives.
      const shown = element('div', 'countdown-result', root);
      shown.hidden = true;
      const label = element('span', 'countdown-label', shown);
      // The badge shows no text before the result: hide it so the reserved space stays empty.
      label.hidden = true;
      const number = element('span', 'countdown-number', shown);

      // The screen-reader mirror of the result: the only place the number is announced from. It
      // stays rendered but empty until the result arrives, so the text changes inside an active
      // live region (the CSS clips it to a visually hidden box; `hidden` would drop it from the
      // accessibility tree and the change would go unannounced).
      const mirror = element('div', 'countdown-mirror', root);
      mirror.setAttribute('aria-live', 'polite');

      let stepTimers: unknown[] = [];
      let finish: (() => void) | null = null;

      const settle = () => {
        // The result's scale-in has run to its end: rest on the static result, so
        // showing the slot again cannot replay the landing. A display-mode switch
        // hides the main column with `display: none`, which cancels the animation,
        // and showing it again would restart it from invisible (#106).
        shown.className = 'countdown-result';
        const resolve = finish;
        finish = null;
        resolve?.();
      };

      /**
       * Writes the complete result into the live region as one update, so a screen reader reads
       * the label and the number together as a single phrase.
       */
      const announce = (result: EffectResult) => {
        const parts = result.label === null ? [] : [result.label];
        parts.push(String(result.number));
        mirror.textContent = parts.join(' ');
      };

      /** Shows the digit at `index` of the countdown with its ring ping. */
      const showDigit = (index: number) => {
        digit.textContent = COUNTDOWN_DIGITS[index] ?? '';
        const ring = rings[index];
        if (ring !== undefined) {
          ring.hidden = false;
          ring.className = 'countdown-ring countdown-ring--ping';
        }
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
          // The CSS sizes the number from its digit count, so a long number still fits.
          number.style.setProperty('--countdown-digits', String(digits.length));
          // The READY? goes away; the mirror, active and empty, takes over the announcement.
          stage.setAttribute('aria-hidden', 'true');
          stage.hidden = true;

          if (reducedMotion) {
            // No motion allowed: the result shows at once, still, and the stop resolves at once.
            shown.hidden = false;
            announce(result);
            return Promise.resolve();
          }

          display.hidden = false;
          const steps: CountdownStep[] = [
            ...COUNTDOWN_DIGITS.map((_, index) => ({
              atMs: COUNTDOWN_LEAD_IN_MS + index * COUNTDOWN_STEP_MS,
              run: () => showDigit(index),
            })),
            {
              atMs: COUNTDOWN_RESULT_AT_MS,
              run: () => {
                display.hidden = true;
                shown.hidden = false;
                // The result scales in beside where the countdown was; the animation reads the
                // same duration the settle timer uses.
                shown.style.setProperty('--countdown-result-ms', `${COUNTDOWN_RESULT_ANIM_MS}ms`);
                shown.className = 'countdown-result countdown-result--landing';
              },
            },
            {
              atMs: COUNTDOWN_SETTLE_MS,
              run: () => {
                announce(result);
                settle();
              },
            },
          ];
          return new Promise<void>((resolve) => {
            finish = resolve;
            // Timers, not `animationend`, which never fires in a hidden tab and would block the
            // draw: one timer per step, at its absolute time from the stop request.
            stepTimers = steps.map((step) => deps.setTimeout(step.run, step.atMs));
          });
        },
        dispose() {
          for (const id of stepTimers) {
            deps.clearTimeout(id);
          }
          stepTimers = [];
          root.remove();
          settle();
        },
      };
    },
  };
}

/** The Countdown effect, as registered with the host. */
export const countdownEffect: EffectDefinition = createCountdownEffect();
