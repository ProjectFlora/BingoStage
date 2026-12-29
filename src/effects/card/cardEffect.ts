/**
 * The Card flip effect: a face-down card trembles during the suspense, with the glow behind it
 * growing the longer the wait lasts, then lifts and flips in 3D (`rotateY`) to show the label and
 * the number. See `docs/effects.md` for the effect interface.
 *
 * - Suspense: an injected tick (40 ms apart, like the Slot's) derives one intensity from the
 *   elapsed time,
 *   `min(1, elapsed / CARD_RAMP_MS)`, and writes it as `--card-flip-intensity` on the root. The
 *   CSS grows the glow from it; the effect writes the trembling transform (sine offsets scaled by
 *   the intensity) on the card. The intensity is capped at `CARD_RAMP_MS`, so a long wait looks
 *   the same as a long one, and the tick is stateless, so the suspense can run indefinitely
 * - Stop: the tick stops, the trembling is cleared, and the CSS takes over: the card lifts, the
 *   inner 3D container turns `rotateY(0 → 180deg)` after a short delay, and the glow fades out
 *   from the intensity it had at the stop. The stop settles after {@link CARD_LAND_MS}, on a
 *   timer rather than `animationend`, which never fires in a hidden tab
 * - The number and the label are written on the card back as the result decides them, and mirrored
 *   into a screen-reader-only `aria-live` region, because the stage is a `role="img"` and its
 *   subtree is not announced. The mirror is rendered (visually clipped by its CSS) and empty from
 *   the start, so the result is written into a live region that is already active and gets
 *   announced; a region that is only unhidden after its text is written can be missed. The mirror
 *   takes the complete result as one `textContent` update, so the label and the number are read as
 *   one phrase, and it is written once the result is visible: at once in reduced motion, and when
 *   the card lands otherwise, so the announcement never runs ahead of the flip
 * - Reduced motion: a still card face-down with a still glow; the back shows at once, without
 *   turning, and `requestStop` resolves at once
 * - Sound: a low heartbeat that speeds up while spinning, a flip on the stop, a chime once the
 *   result is visible
 */
import './card.css';
import type { EffectDefinition, EffectResult } from '../types';

/** How long the whole stop takes until the effect has settled, in milliseconds. */
export const CARD_LAND_MS = 900;
/** How long the suspense takes to reach its capped intensity, in milliseconds. */
export const CARD_RAMP_MS = 12000;

/** How long the suspense tick waits between two intensity updates, in milliseconds. */
const CARD_TICK_MS = 40;
/** How long the card takes to lift and settle back during the stop, in milliseconds. */
const CARD_LIFT_MS = 240;
/** How long after the stop request the flip starts, in milliseconds. */
const CARD_FLIP_DELAY_MS = 120;
/** How long the `rotateY` turn takes, in milliseconds. */
const CARD_FLIP_TURN_MS = 600;
/** How long the glow takes to fade out after the stop, in milliseconds. */
const CARD_GLOW_FADE_MS = 350;

/** The timers and the clock the effect uses. Injected so tests control time; the globals by default. */
export interface CardEffectDeps {
  readonly setTimeout: (callback: () => void, ms: number) => unknown;
  readonly clearTimeout: (id: unknown) => void;
  /** The current time in milliseconds, like `performance.now`. */
  readonly now: () => number;
}

const DEFAULT_DEPS: CardEffectDeps = {
  setTimeout: (callback, ms) => globalThis.setTimeout(callback, ms),
  clearTimeout: (id) => globalThis.clearTimeout(id as ReturnType<typeof setTimeout>),
  now: () => globalThis.performance.now(),
};

export function createCardEffect(deps: CardEffectDeps = DEFAULT_DEPS): EffectDefinition {
  return {
    id: 'card',
    rendering: 'dom',
    sounds: { loop: 'heartbeat', stop: 'flip', reveal: 'chime' },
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
      const baseClassName = reducedMotion ? 'card-flip card-flip--reduced' : 'card-flip';
      const root = element('div', baseClassName);

      // The waiting state: the stage announces "drawing…"; the card inside shows its face-down
      // front. The stage is a role="img", so its subtree is not announced: the result is mirrored
      // into the aria-live region below instead.
      const stage = element('div', 'card-flip-stage', root);
      stage.setAttribute('role', 'img');
      stage.setAttribute('aria-label', messages.effectDrawing);
      const glow = element('div', 'card-flip-glow', stage);
      glow.setAttribute('aria-hidden', 'true');
      const card = element('div', 'card-flip-card', stage);
      const inner = element('div', 'card-flip-inner', card);
      element('div', 'card-flip-face card-flip-face--front', inner);
      const back = element('div', 'card-flip-face card-flip-face--back', inner);
      const label = element('span', 'card-flip-label', back);
      const number = element('span', 'card-flip-number', back);

      // The screen-reader mirror of the result: the only place the number is announced from. It
      // stays rendered but empty until the result arrives, so the text changes inside an active
      // live region (the CSS clips it to a visually hidden box; `hidden` would drop it from the
      // accessibility tree and the change would go unannounced).
      const shown = element('div', 'card-flip-shown', root);
      shown.setAttribute('aria-live', 'polite');

      /**
       * Writes the complete result into the live region as one update, so a screen reader reads
       * the label and the number together as a single phrase. Called once the result is visible:
       * at once in reduced motion, and when the card lands in normal motion. A cancelled stop
       * disposes before the landing timer fires, and the region keeps its empty text.
       */
      const announce = (result: EffectResult) => {
        const parts = result.label === null ? [] : [result.label];
        parts.push(String(result.number));
        shown.textContent = parts.join(' ');
      };

      let tickTimer: unknown = null;
      let settleTimer: unknown = null;
      let startedAt: number | null = null;
      let finish: (() => void) | null = null;

      const settle = () => {
        settleTimer = null;
        // The turn and the glow fade have run to their ends: rest on the turned
        // card and the gone glow as static styles, so showing the slot again
        // cannot replay the stop. A display-mode switch hides the main column
        // with `display: none`, which cancels the animations, and showing it
        // again would restart the turn from the face-down side (#106).
        root.className = `${baseClassName} card-flip--settled`;
        const resolve = finish;
        finish = null;
        resolve?.();
      };

      /**
       * Writes the current suspense state: the intensity (which the CSS grows the glow from) and
       * the trembling transform. Both derive from the elapsed time alone, so the tick can run as
       * long as the operator waits and needs no bookkeeping. The offsets are fast sine waves with
       * different periods (about 85 to 140 ms), sampled every tick: at 40 ms apart they read as an
       * irregular tremble without any randomness, and the amplitudes scale with the intensity.
       */
      const applySuspense = () => {
        const elapsed = startedAt === null ? 0 : Math.max(0, deps.now() - startedAt);
        const intensity = Math.min(1, elapsed / CARD_RAMP_MS);
        root.style.setProperty('--card-flip-intensity', intensity.toFixed(3));
        const dx = 1.6 * intensity * Math.sin(elapsed / 17);
        const dy = 1.1 * intensity * Math.sin(elapsed / 13 + 1.7);
        const rotation = 1.4 * intensity * Math.sin(elapsed / 22 + 0.9);
        card.style.transform =
          `translate(${dx.toFixed(3)}%, ${dy.toFixed(3)}%) ` + `rotate(${rotation.toFixed(3)}deg)`;
      };

      const tick = () => {
        tickTimer = null;
        applySuspense();
        tickTimer = deps.setTimeout(tick, CARD_TICK_MS);
      };

      const stopTicking = () => {
        if (tickTimer !== null) {
          deps.clearTimeout(tickTimer);
          tickTimer = null;
        }
      };

      return {
        start() {
          startedAt = deps.now();
          container.append(root);
          if (!reducedMotion) {
            applySuspense();
            tickTimer = deps.setTimeout(tick, CARD_TICK_MS);
          }
        },
        requestStop(result: EffectResult) {
          // Show exactly the result the draw engine decided.
          label.textContent = result.label ?? '';
          label.hidden = result.label === null;
          const digits = String(result.number);
          number.textContent = digits;
          // The CSS sizes the number from its digit count, so a long number still fits the card.
          number.style.setProperty('--card-flip-digits', String(digits.length));
          stopTicking();
          // Hand the phase timings to the CSS, so both read one source. The glow fades out from
          // the intensity it had at the stop: the tick is over, so the property keeps its last
          // value, and the CSS keyframes read it.
          root.style.setProperty('--card-flip-lift-ms', `${CARD_LIFT_MS}ms`);
          root.style.setProperty('--card-flip-delay-ms', `${CARD_FLIP_DELAY_MS}ms`);
          root.style.setProperty('--card-flip-turn-ms', `${CARD_FLIP_TURN_MS}ms`);
          root.style.setProperty('--card-flip-stop-ms', `${CARD_LAND_MS}ms`);
          root.style.setProperty('--card-flip-glow-fade-ms', `${CARD_GLOW_FADE_MS}ms`);
          card.style.transform = '';

          if (reducedMotion) {
            // No turn: the back shows at once, still, and the result can be announced at once.
            root.className = `${baseClassName} card-flip--instant`;
            stage.setAttribute('aria-hidden', 'true');
            announce(result);
            return Promise.resolve();
          }

          root.className = `${baseClassName} card-flip--stopping`;
          // The stage stops announcing "Drawing…"; the mirror, active and empty, takes over when
          // the card lands.
          stage.setAttribute('aria-hidden', 'true');
          return new Promise<void>((resolve) => {
            finish = resolve;
            // A timer, not `animationend`, which never fires in a hidden tab and would block the draw.
            // The result is announced with the settle, once the card has landed: until then the
            // back face is still turning and the number is not visible.
            settleTimer = deps.setTimeout(() => {
              announce(result);
              settle();
            }, CARD_LAND_MS);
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

/** The Card flip effect, as registered with the host. */
export const cardEffect: EffectDefinition = createCardEffect();
