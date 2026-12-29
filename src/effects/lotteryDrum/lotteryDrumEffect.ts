/**
 * The Lottery drum (garagara) effect: an octagonal drum rotates during the suspense, then slows
 * to a stop while a ball rolls out of it and grows toward the center, until the label badge and
 * the number, landing on top, are readable. See `docs/effects.md` for the effect interface.
 *
 * - Suspense: the drum spins with an `infinite` CSS animation and three beads jiggle inside it,
 *   so it can run indefinitely. The drum roll loops through the host's `loop` cue
 * - Stop: the deceleration continues the spin from the exact angle it reached (the effect knows
 *   the spin period and the start time), then the ball rolls out and grows, and the result lands
 *   over it. The stop settles after {@link LOTTERY_DRUM_STOP_MS}, on a timer rather than
 *   `animationend`, which never fires in a hidden tab
 * - Reduced motion: a still drum, and the result at once
 * - Sound: drum roll while spinning, one clunk on the stop, a chime once the result is visible
 */
import './lotteryDrum.css';
import type { EffectDefinition, EffectResult } from '../types';

/** How long the whole stop takes until the effect has settled, in milliseconds. */
export const LOTTERY_DRUM_STOP_MS = 1800;
/** How long the drum deceleration takes after the stop is requested, in milliseconds. */
export const LOTTERY_DRUM_SLOW_MS = 900;
/** How long after the stop request the ball starts rolling out, in milliseconds. */
export const LOTTERY_DRUM_BALL_DELAY_MS = 400;
/** How long the ball takes to roll out to the center while growing, in milliseconds. */
export const LOTTERY_DRUM_BALL_MS = 800;
/** How long after the stop request the result starts landing, in milliseconds. */
export const LOTTERY_DRUM_RESULT_DELAY_MS = 1200;
/** How long the result landing takes, in milliseconds. */
export const LOTTERY_DRUM_RESULT_MS = 600;

/**
 * One revolution of the suspense spin, in milliseconds. The CSS spin animation reads the same
 * value, so the effect can compute the drum's exact angle when the stop is requested.
 */
const LOTTERY_DRUM_SPIN_MS = 1600;

/** The timers and the clock the effect uses. Injected so tests control time; the globals by default. */
export interface LotteryDrumEffectDeps {
  readonly setTimeout: (callback: () => void, ms: number) => unknown;
  readonly clearTimeout: (id: unknown) => void;
  /** The current time in milliseconds, like `performance.now`. */
  readonly now: () => number;
}

const DEFAULT_DEPS: LotteryDrumEffectDeps = {
  setTimeout: (callback, ms) => globalThis.setTimeout(callback, ms),
  clearTimeout: (id) => globalThis.clearTimeout(id as ReturnType<typeof setTimeout>),
  now: () => globalThis.performance.now(),
};

export function createLotteryDrumEffect(
  deps: LotteryDrumEffectDeps = DEFAULT_DEPS,
): EffectDefinition {
  return {
    id: 'lottery-drum',
    rendering: 'dom',
    sounds: { loop: 'drum-roll', stop: 'stop', reveal: 'chime' },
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
      const baseClass = reducedMotion ? 'lottery-drum lottery-drum--reduced' : 'lottery-drum';
      const root = element('div', baseClass);
      const stage = element('div', 'lottery-drum-stage', root);
      stage.setAttribute('role', 'img');
      stage.setAttribute('aria-label', messages.effectDrawing);
      const shell = element('div', 'lottery-drum-shell', stage);
      for (let i = 0; i < 3; i++) {
        element('div', 'lottery-drum-bead', shell);
      }
      // The escaping ball is shown only by the CSS stop sequence, so the effect never touches it.
      element('div', 'lottery-drum-ball', root);
      const shown = element('div', 'lottery-drum-result', root);
      shown.hidden = true;
      shown.setAttribute('aria-live', 'polite');
      const label = element('span', 'lottery-drum-label', shown);
      const number = element('span', 'lottery-drum-number', shown);

      let timer: unknown = null;
      let finish: (() => void) | null = null;
      let spinStartedAt: number | null = null;
      const settle = () => {
        timer = null;
        // The stop sequence is over: the stage and the ball have faded out and
        // the result has landed. Rest on a static settled state - the stage and
        // the ball are hidden outright, and the result drops its landing class -
        // so showing the slot again cannot replay any of it. A display-mode
        // switch hides the main column with `display: none`, which cancels the
        // animations, and showing it again would restart them (#106).
        root.className = `${baseClass} lottery-drum--settled`;
        shown.className = 'lottery-drum-result';
        const resolve = finish;
        finish = null;
        resolve?.();
      };

      /**
       * The drum's angle now, from the spin period and the start time, so the deceleration
       * continues the spin instead of jumping. The CSS animation starts on the first frame after
       * `start()`, so the computed angle can lag it by at most one frame: imperceptible on a spin.
       */
      const spinAngle = (): string => {
        if (spinStartedAt === null) {
          return '0.0deg';
        }
        const elapsed = Math.max(0, deps.now() - spinStartedAt);
        return `${(((elapsed % LOTTERY_DRUM_SPIN_MS) / LOTTERY_DRUM_SPIN_MS) * 360).toFixed(1)}deg`;
      };

      return {
        start() {
          spinStartedAt = deps.now();
          container.append(root);
        },
        requestStop(result: EffectResult) {
          // Show exactly the result the draw engine decided.
          label.textContent = result.label ?? '';
          label.hidden = result.label === null;
          const digits = String(result.number);
          number.textContent = digits;
          // The CSS sizes the number from its digit count, so a long number still fits the slot.
          number.style.setProperty('--lottery-drum-digits', String(digits.length));
          if (reducedMotion) {
            stage.hidden = true;
            shown.hidden = false;
            return Promise.resolve();
          }
          // Hand the phase timings and the spin angle to the CSS, so both read one source.
          root.style.setProperty('--lottery-drum-angle', spinAngle());
          root.style.setProperty('--lottery-drum-slow-ms', `${LOTTERY_DRUM_SLOW_MS}ms`);
          root.style.setProperty('--lottery-drum-ball-delay-ms', `${LOTTERY_DRUM_BALL_DELAY_MS}ms`);
          root.style.setProperty('--lottery-drum-ball-ms', `${LOTTERY_DRUM_BALL_MS}ms`);
          root.style.setProperty(
            '--lottery-drum-result-delay-ms',
            `${LOTTERY_DRUM_RESULT_DELAY_MS}ms`,
          );
          root.style.setProperty('--lottery-drum-result-ms', `${LOTTERY_DRUM_RESULT_MS}ms`);
          root.className = `${baseClass} lottery-drum--stopping`;
          shown.className = 'lottery-drum-result lottery-drum-result--landing';
          shown.hidden = false;
          return new Promise<void>((resolve) => {
            finish = resolve;
            // A timer, not `animationend`, which never fires in a hidden tab and would block the draw.
            timer = deps.setTimeout(settle, LOTTERY_DRUM_STOP_MS);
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

/** The Lottery drum effect, as registered with the host. */
export const lotteryDrumEffect: EffectDefinition = createLotteryDrumEffect();
