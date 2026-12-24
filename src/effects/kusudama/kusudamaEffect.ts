/**
 * The Kusudama (paper ball ornament) effect (#24): a paper ball hangs from a
 * string and swings with growing amplitude during the suspense; on the stop it
 * splits into two halves while a confetti burst fires and a banner unrolls
 * downward showing the label badge and the number. See `docs/effects.md` for
 * the effect interface.
 *
 * - Suspense: the swing is two CSS phases. A finite "growing" animation runs
 *   four swing periods with growing amplitude (5°, 8°, 11°, 14°) and ends at
 *   the cap moving through 0deg; an injected timer then switches the class to
 *   an infinite "capped" animation at the same amplitude and phase, so the
 *   switch is seamless and the loop runs indefinitely whatever the wait. The
 *   switch is a timer, not `animationend`, which never fires in a hidden tab
 * - Stop: the two halves fly apart and fade while the ball keeps swinging with
 *   the string (so there is no angle jump), the canvas confetti bursts from the
 *   ball, and the banner unrolls downward over them. The stop settles after
 *   {@link KUSUDAMA_STOP_MS}, on a timer
 * - Reduced motion: a still ball on its string, and the result at once
 * - Sound: drum roll while swinging, a pop on the stop, applause once the
 *   banner is readable
 */
import './kusudama.css';
import type { EffectDefinition, EffectResult } from '../types';
import { createConfettiSystem } from './confetti';

/** How long the whole stop takes until the effect has settled, in milliseconds. */
export const KUSUDAMA_STOP_MS = 1400;
/** How long the swing keeps growing before it settles at the capped amplitude, in milliseconds. */
export const KUSUDAMA_GROW_MS = 6400;
/** How long after the stop request the banner starts unrolling, in milliseconds. */
export const KUSUDAMA_BANNER_DELAY_MS = 450;
/** How long the banner unroll takes, in milliseconds. */
export const KUSUDAMA_BANNER_MS = 550;
/** How long the two halves take to fly apart, in milliseconds. */
export const KUSUDAMA_SPLIT_MS = 700;

/** The ball's center as a fraction of the container height, where the confetti bursts from. */
const BALL_CENTER_Y = 0.42;

/** The timers, frames, and randomness the effect uses. Injected so tests control time; globals by default. */
export interface KusudamaEffectDeps {
  readonly setTimeout: (callback: () => void, ms: number) => unknown;
  readonly clearTimeout: (id: unknown) => void;
  readonly requestFrame: (callback: (time: number) => void) => unknown;
  readonly cancelFrame: (id: unknown) => void;
  /** Uniform random numbers in [0, 1), for the confetti burst. */
  readonly rng: () => number;
}

const DEFAULT_DEPS: KusudamaEffectDeps = {
  setTimeout: (callback, ms) => globalThis.setTimeout(callback, ms),
  clearTimeout: (id) => globalThis.clearTimeout(id as ReturnType<typeof setTimeout>),
  requestFrame: (callback) => globalThis.requestAnimationFrame(callback),
  cancelFrame: (id) => globalThis.cancelAnimationFrame(id as number),
  rng: Math.random,
};

export function createKusudamaEffect(deps: KusudamaEffectDeps = DEFAULT_DEPS): EffectDefinition {
  return {
    id: 'kusudama',
    rendering: 'dom',
    sounds: { loop: 'drum-roll', stop: 'pop', reveal: 'applause' },
    create({ container, messages, reducedMotion }) {
      const doc = container.ownerDocument;
      const element = (
        tag: 'div' | 'span' | 'canvas',
        className: string,
        parent?: HTMLElement,
      ): HTMLElement => {
        const node = doc.createElement(tag);
        node.className = className;
        parent?.append(node);
        return node;
      };

      // Build everything now, but add it to the container only on start().
      const baseClass = reducedMotion ? 'kusudama kusudama--reduced' : 'kusudama';
      const root = element('div', baseClass);
      const stage = element('div', 'kusudama-stage', root);
      stage.setAttribute('role', 'img');
      stage.setAttribute('aria-label', messages.effectDrawing);
      const swing = element('div', 'kusudama-swing', stage);
      element('div', 'kusudama-string', swing);
      const ball = element('div', 'kusudama-ball', swing);
      element('div', 'kusudama-half kusudama-half--left', ball);
      element('div', 'kusudama-half kusudama-half--right', ball);
      const canvas = element('canvas', 'kusudama-confetti', root) as HTMLCanvasElement;
      canvas.setAttribute('aria-hidden', 'true');
      const banner = element('div', 'kusudama-banner', root);
      banner.hidden = true;
      banner.setAttribute('aria-live', 'polite');
      const sheet = element('div', 'kusudama-banner-sheet', banner);
      const label = element('span', 'kusudama-label', sheet);
      const number = element('span', 'kusudama-number', sheet);
      element('div', 'kusudama-banner-rod', sheet);

      let growTimer: unknown = null;
      let timer: unknown = null;
      let finish: (() => void) | null = null;
      const settle = () => {
        timer = null;
        const resolve = finish;
        finish = null;
        resolve?.();
      };

      // The confetti state, live only between the stop and the end of the burst.
      const confetti = createConfettiSystem({ rng: deps.rng });
      let frameId: unknown = null;
      let confettiCtx: CanvasRenderingContext2D | null = null;
      let confettiWidth = 0;
      let confettiHeight = 0;
      let lastFrameAt: number | null = null;

      const frame = (time: number) => {
        frameId = null;
        const dt = lastFrameAt === null ? 1 / 60 : Math.min(0.05, (time - lastFrameAt) / 1000);
        lastFrameAt = time;
        if (confettiCtx !== null) {
          confetti.update(dt);
          confettiCtx.clearRect(0, 0, confettiWidth, confettiHeight);
          confetti.draw(confettiCtx);
        }
        if (!confetti.done) {
          frameId = deps.requestFrame(frame);
        }
      };

      /** Sizes the canvas for the container and `devicePixelRatio`, then fires the burst. */
      const startConfetti = () => {
        const width = container.clientWidth;
        const height = container.clientHeight;
        if (width <= 0 || height <= 0) {
          return;
        }
        const dpr = container.ownerDocument.defaultView?.devicePixelRatio ?? 1;
        canvas.width = Math.round(width * dpr);
        canvas.height = Math.round(height * dpr);
        const ctx = canvas.getContext('2d');
        if (ctx === null) {
          return;
        }
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        confettiCtx = ctx;
        confettiWidth = width;
        confettiHeight = height;
        lastFrameAt = null;
        confetti.burst(width / 2, height * BALL_CENTER_Y);
        frameId = deps.requestFrame(frame);
      };

      return {
        start() {
          container.append(root);
          if (!reducedMotion) {
            // Hand the swing over to the capped animation when the growth ends.
            growTimer = deps.setTimeout(() => {
              growTimer = null;
              swing.className = 'kusudama-swing kusudama-swing--capped';
            }, KUSUDAMA_GROW_MS);
          }
        },
        requestStop(result: EffectResult) {
          if (growTimer !== null) {
            deps.clearTimeout(growTimer);
            growTimer = null;
          }
          // Show exactly the result the draw engine decided.
          label.textContent = result.label ?? '';
          label.hidden = result.label === null;
          const digits = String(result.number);
          number.textContent = digits;
          // The CSS sizes the number from its digit count, so a long number still fits the banner.
          number.style.setProperty('--kusudama-digits', String(digits.length));
          if (reducedMotion) {
            stage.hidden = true;
            banner.hidden = false;
            return Promise.resolve();
          }
          // Hand the phase timings to the CSS, so both read one source. The swing keeps running:
          // the halves fly apart inside it, so there is no angle jump at the stop.
          root.style.setProperty('--kusudama-split-ms', `${KUSUDAMA_SPLIT_MS}ms`);
          root.style.setProperty('--kusudama-banner-delay-ms', `${KUSUDAMA_BANNER_DELAY_MS}ms`);
          root.style.setProperty('--kusudama-banner-ms', `${KUSUDAMA_BANNER_MS}ms`);
          root.className = `${baseClass} kusudama--stopping`;
          banner.hidden = false;
          startConfetti();
          return new Promise<void>((resolve) => {
            finish = resolve;
            // A timer, not `animationend`, which never fires in a hidden tab and would block the draw.
            timer = deps.setTimeout(settle, KUSUDAMA_STOP_MS);
          });
        },
        dispose() {
          if (growTimer !== null) {
            deps.clearTimeout(growTimer);
          }
          if (timer !== null) {
            deps.clearTimeout(timer);
          }
          if (frameId !== null) {
            deps.cancelFrame(frameId);
          }
          frameId = null;
          confettiCtx = null;
          root.remove();
          settle();
        },
      };
    },
  };
}

/** The Kusudama effect, as registered with the host. */
export const kusudamaEffect: EffectDefinition = createKusudamaEffect();
