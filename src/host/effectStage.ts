/**
 * Plays the draw effects of a projection view (the projection window, the single-screen mode, and
 * the operator screen's preview): mounts the effect of a draw into the view's effect container,
 * lands it on the drawn number, and removes it.
 *
 * The window that owns the game already plays the sound cues and enforces the minimum spin time
 * (see `drawController.ts`), so the stage runs its effects silently and stops them as soon as it is
 * asked. It never blocks a draw: an effect that is not registered, or that fails to start, is not
 * played, and the caller shows the number at once instead.
 */
import { EFFECTS, type EffectDefinition } from '../effects';
import type { Messages } from '../i18n';
import {
  createEffectRunner,
  type EffectRunnerDeps,
  type RunningEffect,
  SILENT_SOUND_PLAYER,
  type StopOutcome,
} from './effectRunner';
import type { EffectStartPayload } from './protocol';
import { LOG_PREFIX, type Logger } from './windowMessaging';

export interface EffectStage {
  /**
   * Removes the playing effect, if any, then mounts and starts the effect of this draw. Returns
   * `false` if it cannot be played: the effect is not registered, or it threw while starting.
   */
  play(draw: EffectStartPayload): boolean;
  /**
   * Lands the playing effect on its draw. Resolves `'settled'` once the number is fully visible,
   * `'failed'` if the effect failed to land (the draw still goes on, but the effect may not show
   * the number, so the caller shows it instead), or `'disposed'` if the effect is removed first or
   * none is playing.
   */
  stop(): Promise<StopOutcome>;
  /** Removes the playing effect, if any. */
  clear(): void;
}

export interface EffectStageDeps {
  /** The effects that can be played. */
  readonly effects: readonly EffectDefinition[];
  /** The clock and timers for the effect runner. */
  readonly now: EffectRunnerDeps['now'];
  readonly setTimeout: EffectRunnerDeps['setTimeout'];
  readonly clearTimeout: EffectRunnerDeps['clearTimeout'];
  /** The element the effects render into. */
  readonly container: HTMLElement;
  readonly messages: Messages;
  /** Whether the viewer asked for reduced motion. */
  readonly reducedMotion: boolean;
  readonly logger: Logger;
}

export function createEffectStage(deps: EffectStageDeps): EffectStage {
  // The window that owns the game plays the sounds, so the effects here play none.
  const runner = createEffectRunner({
    now: deps.now,
    setTimeout: deps.setTimeout,
    clearTimeout: deps.clearTimeout,
    sounds: SILENT_SOUND_PLAYER,
    logger: deps.logger,
  });
  let playing: { readonly draw: EffectStartPayload; readonly effect: RunningEffect } | null = null;

  const clear = () => {
    const current = playing;
    playing = null;
    current?.effect.dispose();
  };

  return {
    play(draw) {
      clear();
      const definition = deps.effects.find((effect) => effect.id === draw.effect);
      if (definition === undefined) {
        return false;
      }
      try {
        const effect = runner.run(
          definition,
          {
            container: deps.container,
            messages: deps.messages,
            reducedMotion: deps.reducedMotion,
            // The pool the draw was made from, for effects that show it (Number shuffle). A draw
            // without it leaves the field out, and the effect falls back to its waiting state.
            ...(draw.remaining === undefined ? {} : { remaining: draw.remaining }),
            // The pool's largest number, for effects that size their digits from it (Slot,
            // Split-flap). A draw without it leaves the field out, and the effect falls back to
            // its standard two-digit display.
            ...(draw.poolMax === undefined ? {} : { poolMax: draw.poolMax }),
          },
          // The owning window has already waited for the minimum spin time before the stop.
          { minSpinMs: 0 },
        );
        playing = { draw, effect };
        return true;
      } catch (error) {
        deps.logger.warn(LOG_PREFIX, `Effect ${definition.id} failed to start:`, error);
        // Drop whatever the effect added before it threw.
        deps.container.replaceChildren();
        return false;
      }
    },
    stop() {
      if (playing === null) {
        return Promise.resolve('disposed');
      }
      const { draw, effect } = playing;
      return effect.requestStop({ number: draw.number, label: draw.label, reason: draw.reason });
    },
    clear,
  };
}

/**
 * The stage of a projection view in this window: the registered effects, the browser's clock and
 * timers, and the viewer's reduced-motion preference.
 */
export function createWindowEffectStage(container: HTMLElement, messages: Messages): EffectStage {
  return createEffectStage({
    effects: EFFECTS,
    now: () => performance.now(),
    setTimeout: (callback, ms) => window.setTimeout(callback, ms),
    clearTimeout: (id) => window.clearTimeout(id as number),
    container,
    messages,
    reducedMotion: window.matchMedia('(prefers-reduced-motion: reduce)').matches,
    logger: console,
  });
}
