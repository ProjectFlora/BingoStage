/**
 * The Fireworks effect (#26): small fireworks launch and burst over a night
 * skyline during the suspense; on the stop a large shell launches with a white
 * trail and bursts, and the label and number glow in the center and stay after
 * the sparks fade. See `docs/effects.md` for the effect interface.
 *
 * - Rendering: canvas, which `docs/effects.md` names for fireworks (many
 *   independent moving objects). The particle system lives in `fireworks.ts`;
 *   the final label and number are DOM text over the canvas, so they land
 *   exactly on the result and stay readable and accessible. The view shows
 *   the effect container only after `start()` returns, so the canvas sizing
 *   retries on frames until the container has size; a stop that arrives while
 *   it retries keeps the stop phase: no new small launches, and the shell
 *   starts at its elapsed position
 * - Suspense: one `requestAnimationFrame` loop from `start()` drives the
 *   system, which launches small fireworks at rng-driven intervals until the
 *   stop; the loop runs on through the stop sequence and stops at the settle
 * - Stop timeline, in milliseconds from the stop request: at
 *   {@link FIREWORKS_SHELL_DELAY_MS} the shell launches (whistle), after the
 *   {@link FIREWORKS_SHELL_RISE_S} climb it bursts (boom) at
 *   {@link FIREWORKS_BURST_MS}, the result starts glowing in
 *   {@link FIREWORKS_RESULT_DELAY_MS} after the burst and is fully visible
 *   {@link FIREWORKS_RESULT_MS} later, and the stop settles on a timer at
 *   {@link FIREWORKS_STOP_MS}, after every spark has faded, so the result stays
 *   over the quiet night. The shell's climb is anchored on the wall clock: it
 *   counts only the time past the scheduled launch, so a frame gap spanning
 *   the launch cannot burst the shell before the boom. The timed sounds keep
 *   every `atMs` above 0 and before the settle, so an at-once settle
 *   (reduced motion) drops all of them
 * - The skyline is static CSS: unlike the Kusudama effect there is no infinite
 *   animation behind the settled result, so the stage stays visible and the
 *   settle clears the canvas instead
 * - Accessibility follows the Roulette effect: the stage is a `role="img"` named
 *   by `messages.effectDrawing` and gets `aria-hidden` on the stop; the complete
 *   result is mirrored into a screen-reader-only `aria-live` region as one
 *   update once the result is visible: at once in reduced motion and with the
 *   settle timer otherwise
 * - Reduced motion: a still skyline, no canvas and no loop; `requestStop` shows
 *   the result at once and resolves at once
 * - Sound: distant pops while the fireworks spin (loop), the shell's whistle and
 *   its burst (timed stop), and a chime once the result is visible (reveal)
 */
import './fireworks.css';
import type { EffectDefinition, EffectResult, TimedSound } from '../types';
import {
  createFireworksSystem,
  FIREWORKS_SHELL_ANCHOR_Y,
  FIREWORKS_SHELL_RISE_S,
} from './fireworks';

/** How long after the stop request the large shell launches, in milliseconds. */
export const FIREWORKS_SHELL_DELAY_MS = 120;
/**
 * The moment the shell bursts, from the stop request: the launch delay plus the
 * climb, in milliseconds. The boom sounds here, and the result starts glowing
 * in {@link FIREWORKS_RESULT_DELAY_MS} after it.
 */
export const FIREWORKS_BURST_MS =
  FIREWORKS_SHELL_DELAY_MS + Math.round(FIREWORKS_SHELL_RISE_S * 1000);
/** How long after the burst the result starts glowing in, in milliseconds. */
export const FIREWORKS_RESULT_DELAY_MS = 350;
/** How long the result takes to glow in, in milliseconds. */
export const FIREWORKS_RESULT_MS = 450;
/** How long the whole stop takes until the effect has settled, in milliseconds. */
export const FIREWORKS_STOP_MS = 2500;

/**
 * The shell's whistle at its launch and its boom at the burst, as the timed
 * `stop` cue. Every time is above 0, so a result shown at once settles at once
 * and the host drops both; both are before {@link FIREWORKS_STOP_MS}, so a
 * normal landing hears them before it settles.
 */
const STOP_SOUNDS: readonly TimedSound[] = Object.freeze([
  Object.freeze({ sound: 'whistle', atMs: FIREWORKS_SHELL_DELAY_MS }),
  Object.freeze({ sound: 'boom', atMs: FIREWORKS_BURST_MS }),
]);

/** The timers, frames, and randomness the effect uses. Injected so tests control time; globals by default. */
export interface FireworksEffectDeps {
  readonly setTimeout: (callback: () => void, ms: number) => unknown;
  readonly clearTimeout: (id: unknown) => void;
  readonly requestFrame: (callback: (time: number) => void) => unknown;
  readonly cancelFrame: (id: unknown) => void;
  /** Uniform random numbers in [0, 1), for the particle system. */
  readonly rng: () => number;
  /**
   * The wall clock in milliseconds, on the same clock as the frame timestamps
   * (the `requestAnimationFrame` timestamp origin). The stop's moments are
   * anchored on it, so the shell's climb keeps the stop timeline even when
   * frames stall across the launch.
   */
  readonly now: () => number;
}

const DEFAULT_DEPS: FireworksEffectDeps = {
  setTimeout: (callback, ms) => globalThis.setTimeout(callback, ms),
  clearTimeout: (id) => globalThis.clearTimeout(id as ReturnType<typeof setTimeout>),
  requestFrame: (callback) => globalThis.requestAnimationFrame(callback),
  cancelFrame: (id) => globalThis.cancelAnimationFrame(id as number),
  rng: Math.random,
  now: () => globalThis.performance.now(),
};

export function createFireworksEffect(deps: FireworksEffectDeps = DEFAULT_DEPS): EffectDefinition {
  return {
    id: 'fireworks',
    rendering: 'canvas',
    sounds: { loop: 'distant-pops', stop: STOP_SOUNDS, reveal: 'chime' },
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
      const baseClass = reducedMotion ? 'fireworks fireworks--reduced' : 'fireworks';
      const root = element('div', baseClass);
      const stage = element('div', 'fireworks-stage', root);
      stage.setAttribute('role', 'img');
      stage.setAttribute('aria-label', messages.effectDrawing);
      element('div', 'fireworks-skyline fireworks-skyline--far', stage);
      element('div', 'fireworks-skyline fireworks-skyline--near', stage);
      const canvas = element('canvas', 'fireworks-canvas', stage) as HTMLCanvasElement;
      canvas.setAttribute('aria-hidden', 'true');

      // The result: the label badge and the number, glowing in the center of the
      // burst. Rendered from the start so its space is reserved and the layout
      // never shifts on the landing; empty until the result arrives.
      const shown = element('div', 'fireworks-result', root);
      const label = element('span', 'fireworks-label', shown);
      // The badge shows no text before the result: hide it so the reserved space stays empty.
      label.hidden = true;
      const number = element('span', 'fireworks-number', shown);
      // The result glows at the shell's burst anchor: the same normalized
      // height the particle system climbs the shell to, so the number lands in
      // the center of the burst instead of at the slot's center. The CSS reads
      // it as the panel's `top` (with a matching fallback).
      root.style.setProperty('--fireworks-burst-anchor', `${FIREWORKS_SHELL_ANCHOR_Y * 100}%`);

      // The screen-reader mirror of the result: the only place the number is announced from. It
      // stays rendered but empty until the result arrives, so the text changes inside an active
      // live region (the CSS clips it to a visually hidden box; `hidden` would drop it from the
      // accessibility tree and the change would go unannounced).
      const mirror = element('div', 'fireworks-mirror', root);
      mirror.setAttribute('aria-live', 'polite');

      const system = createFireworksSystem({ rng: deps.rng });
      let frameId: unknown = null;
      let shellTimer: unknown = null;
      let settleTimer: unknown = null;
      let finish: (() => void) | null = null;
      let ctx: CanvasRenderingContext2D | null = null;
      let width = 0;
      let height = 0;
      let lastFrameAt: number | null = null;
      /** Whether the stop has arrived: the stop phase never launches small fireworks. */
      let stopped = false;
      /**
       * When the large shell is scheduled to launch, on the wall clock: the
       * stop moment plus {@link FIREWORKS_SHELL_DELAY_MS}, the same anchor the
       * host's timed whistle and boom sounds use. The shell's climb counts only
       * the frame time past it.
       */
      let shellLaunchAtMs: number | null = null;
      /** Whether the large shell is in the system: it launches exactly once. */
      let shellLaunched = false;

      /**
       * Launches the large shell once, `climbS` seconds into its climb. The
       * canvas must be sized for the launch to reach the system: while the
       * container is hidden the launch timer's call returns without launching,
       * and the sizing retry places the shell at its elapsed position instead.
       */
      const launchShellOnce = (climbS: number): void => {
        if (shellLaunched || ctx === null) {
          return;
        }
        shellLaunched = true;
        system.launchShell(climbS);
      };

      const frame = (time: number) => {
        frameId = null;
        if (ctx === null) {
          return;
        }
        // The first frame paints at the origin; later frames advance the
        // system by the real elapsed time: bounded steps for the spark
        // physics, and the time past the shell's launch for the climbing
        // shell. The stop timeline (boom, result glow, settle) runs on
        // timers, so the climb must not lose time at a low frame rate or
        // across a stalled frame.
        const prev = lastFrameAt;
        const dt = prev === null ? 0 : (time - prev) / 1000;
        // The shell climbs only the time since its scheduled launch: a frame
        // gap spanning the launch carries time before it, and charging the
        // shell the full gap would burst it before the boom. A launch whose
        // timer fired after a frame already passed the scheduled moment is
        // picked up here at its elapsed position. With no frame before this
        // one — the canvas initialized while the shell was already climbing —
        // the climb counts from the scheduled launch, not from this frame's
        // time: the launch timer started the shell at age zero then, and the
        // boom is on the wall clock, so the first update must not restart the
        // climb here.
        let shellElapsed: number | undefined;
        if (shellLaunchAtMs !== null) {
          if (!shellLaunched && time >= shellLaunchAtMs) {
            launchShellOnce((time - shellLaunchAtMs) / 1000);
            shellElapsed = 0;
          } else {
            shellElapsed =
              Math.max(0, time - Math.max(prev ?? shellLaunchAtMs, shellLaunchAtMs)) / 1000;
          }
        }
        lastFrameAt = time;
        system.update(dt, shellElapsed);
        ctx.clearRect(0, 0, width, height);
        system.draw(ctx);
        // The loop runs through the suspense and the stop sequence; the settle
        // stops it. No frame ever ends the draw: the settle timer does, which
        // fires in a hidden tab where frames do not.
        frameId = deps.requestFrame(frame);
      };

      /**
       * Stops the loop where it is: cancels the pending frame, clears the
       * canvas, and empties the system. Settling calls this, so a hidden tab
       * cannot resume old fireworks after the draw has settled.
       */
      const stopLoop = () => {
        if (frameId !== null) {
          deps.cancelFrame(frameId);
          frameId = null;
        }
        if (ctx !== null) {
          ctx.clearRect(0, 0, width, height);
          ctx = null;
        }
        system.clear();
      };

      const settle = () => {
        settleTimer = null;
        stopLoop();
        // The skyline is static, so it stays: the settled result rests over the
        // night instead of over an empty slot.
        // The glow animation has run to its end: rest on the static result, so
        // showing the slot again cannot replay the landing. A display-mode
        // switch hides the main column with `display: none`, which cancels the
        // animation, and showing it again would restart it from invisible (#106).
        shown.className = 'fireworks-result';
        const resolve = finish;
        finish = null;
        resolve?.();
      };

      /**
       * Sizes the canvas for the container and `devicePixelRatio`, then starts
       * the suspense. Returns whether the canvas initialized: the container
       * can still be hidden (zero dimensions) when the effect starts.
       * `frameTime` is the frame timestamp the sizing runs on, or `null`
       * outside a frame: during the stop phase it anchors the first charged
       * frame and places the shell at its elapsed position.
       */
      const startCanvas = (frameTime: number | null): boolean => {
        width = container.clientWidth;
        height = container.clientHeight;
        if (width <= 0 || height <= 0) {
          return false;
        }
        const dpr = container.ownerDocument.defaultView?.devicePixelRatio ?? 1;
        canvas.width = Math.round(width * dpr);
        canvas.height = Math.round(height * dpr);
        const context = canvas.getContext('2d');
        if (context === null) {
          return false;
        }
        context.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx = context;
        system.resize(width, height, Math.min(width, height) / 600);
        if (stopped) {
          // The draw stopped while the container was hidden: the stop phase
          // never launches small fireworks, so no suspense starts here. The
          // launch timer's own call returned at zero size, so when its
          // scheduled moment has passed the shell starts now at its elapsed
          // position; otherwise the timer still launches it. The probe frame's
          // time anchors the first charged frame, so the climb keeps the
          // wall-clock schedule across the gap.
          if (frameTime !== null && shellLaunchAtMs !== null && frameTime >= shellLaunchAtMs) {
            launchShellOnce((frameTime - shellLaunchAtMs) / 1000);
          }
          lastFrameAt = frameTime;
        } else {
          system.startSuspense();
          lastFrameAt = null;
        }
        frameId = deps.requestFrame(frame);
        return true;
      };

      /**
       * Retries the canvas sizing on frames until the container has size. The
       * view shows the effect container only after `start()` returns, so the
       * first effect of a screen starts while the container is still hidden;
       * without this retry the canvas would never initialize, and the audience
       * would see a static skyline while the fireworks sounds play. Settling
       * cancels the pending probe, so a draw that never becomes visible ends
       * like any other.
       */
      const probeCanvas = (time: number): void => {
        frameId = null;
        if (startCanvas(time)) {
          // startCanvas() scheduled the frame loop.
          return;
        }
        frameId = deps.requestFrame(probeCanvas);
      };

      /**
       * Writes the complete result into the live region as one update, so a screen reader reads
       * the label and the number together as a single phrase. Called once the result is visible:
       * at once in reduced motion and with the settle otherwise.
       */
      const announce = (result: EffectResult) => {
        const parts = result.label === null ? [] : [result.label];
        parts.push(String(result.number));
        mirror.textContent = parts.join(' ');
      };

      return {
        start() {
          container.append(root);
          if (!reducedMotion) {
            if (!startCanvas(null)) {
              // The container can be hidden when the effect starts: retry on
              // frames until it has size, or the canvas never initializes.
              frameId = deps.requestFrame(probeCanvas);
            }
          }
        },
        requestStop(result: EffectResult) {
          // Show exactly the result the draw engine decided.
          label.textContent = result.label ?? '';
          label.hidden = result.label === null;
          const digits = String(result.number);
          number.textContent = digits;
          // The CSS sizes the number from its digit count, so a long number still fits the panel.
          number.style.setProperty('--fireworks-digits', String(digits.length));
          // The stage stops announcing "Drawing…"; the mirror, active and empty, takes over.
          stage.setAttribute('aria-hidden', 'true');

          if (reducedMotion) {
            // No landing animation: the result shows at once, still.
            announce(result);
            return Promise.resolve();
          }

          // The stop phase begins: no new small launches, and the shell's
          // climb is anchored on the wall clock, at the scheduled launch —
          // the same anchor the host's timed whistle and boom sounds use — so
          // a frame gap spanning the launch cannot burst the shell before the
          // boom.
          stopped = true;
          shellLaunchAtMs = deps.now() + FIREWORKS_SHELL_DELAY_MS;
          // No new small launches; those in the air finish while the shell climbs.
          system.endSuspense();
          // The glow starts after the burst: the CSS reads the delay from the root.
          root.style.setProperty(
            '--fireworks-result-delay-ms',
            `${FIREWORKS_BURST_MS + FIREWORKS_RESULT_DELAY_MS}ms`,
          );
          root.style.setProperty('--fireworks-result-ms', `${FIREWORKS_RESULT_MS}ms`);
          shown.className = 'fireworks-result fireworks-result--landing';
          // A beat after the stop, the large shell launches; it bursts
          // FIREWORKS_SHELL_RISE_S later, and the boom sounds there. While the
          // container is hidden the launch returns without launching: the
          // sizing retry places the shell at its elapsed position instead.
          shellTimer = deps.setTimeout(() => {
            shellTimer = null;
            launchShellOnce(0);
          }, FIREWORKS_SHELL_DELAY_MS);
          return new Promise<void>((resolve) => {
            finish = resolve;
            // A timer, not `animationend` or a frame, which never fire in a hidden
            // tab and would block the draw.
            settleTimer = deps.setTimeout(() => {
              announce(result);
              settle();
            }, FIREWORKS_STOP_MS);
          });
        },
        dispose() {
          if (shellTimer !== null) {
            deps.clearTimeout(shellTimer);
          }
          if (settleTimer !== null) {
            deps.clearTimeout(settleTimer);
          }
          root.remove();
          // stopLoop() cancels the pending frame and clears the canvas, and the
          // settle resolves a pending stop: dispose at any point throws nothing.
          settle();
        },
      };
    },
  };
}

/** The Fireworks effect, as registered with the host. */
export const fireworksEffect: EffectDefinition = createFireworksEffect();
