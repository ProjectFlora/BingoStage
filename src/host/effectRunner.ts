/**
 * Drives one draw effect through its lifecycle (see `src/effects/types.ts`) and applies the rules
 * the host owns, so that every effect gets them the same way:
 * - The minimum spin time: a stop requested earlier waits until it has elapsed since `start()`
 * - Sound: the runner plays the cues the effect declares, through the sound player
 *   (`loop` from start until the stop is forwarded, `stop` then, and `reveal` once settled).
 *   Timed `stop` sounds that have not started are dropped when the effect settles or is disposed
 *
 * The clock, the timers, and the sound player are injected, so the runner is tested without a DOM.
 */
import {
  resolveEffectSounds,
  type EffectContext,
  type EffectDefinition,
  type EffectResult,
} from '../effects';
import { type CancelSounds, NOTHING_SCHEDULED, scheduleSounds } from './soundSchedule';
import { LOG_PREFIX, type Logger } from './windowMessaging';

/** The part of the sound manager the runner uses. */
export interface EffectSoundPlayer {
  /** Plays a sound once. */
  play(id: string): void;
  /** Plays a sound on repeat. Returns a function that stops it. */
  loop(id: string): () => void;
}

/** A sound player that plays nothing, for hosts without sound. */
export const SILENT_SOUND_PLAYER: EffectSoundPlayer = {
  play() {},
  loop: () => () => {},
};

export interface EffectRunnerDeps {
  /** The current time in milliseconds, like `performance.now`. */
  readonly now: () => number;
  readonly setTimeout: (callback: () => void, ms: number) => unknown;
  readonly clearTimeout: (id: unknown) => void;
  readonly sounds: EffectSoundPlayer;
  readonly logger: Logger;
}

export interface RunEffectOptions {
  /** The minimum time the effect spins before a stop reaches it, in milliseconds. */
  readonly minSpinMs: number;
}

/**
 * How a stop request ended: the result is fully visible (`settled`), the effect failed to land on
 * it and may not show it (`failed`), or the effect was disposed first (`disposed`).
 */
export type StopOutcome = 'settled' | 'failed' | 'disposed';

export interface RunningEffect {
  /**
   * Asks the effect to land on `result`, once the minimum spin time has elapsed. Resolves with
   * `'settled'` when the effect has landed, with `'failed'` if it rejected or threw instead, or
   * with `'disposed'` if it is disposed first. Calling it again returns
   * the same promise and does not ask the effect twice.
   */
  requestStop(result: EffectResult): Promise<StopOutcome>;
  /** Cancels a stop that is still waiting, stops the sounds, and disposes the effect. */
  dispose(): void;
}

export interface EffectRunner {
  /** Creates the effect and starts it at once. */
  run(
    definition: EffectDefinition,
    context: EffectContext,
    options: RunEffectOptions,
  ): RunningEffect;
}

export function createEffectRunner(deps: EffectRunnerDeps): EffectRunner {
  return {
    run(definition, context, { minSpinMs }) {
      // The cues may depend on the pool (Slot's clacks follow its reel count), so they are
      // resolved once with the context the effect was created with.
      const sounds = resolveEffectSounds(definition.sounds, context);
      const instance = definition.create(context);
      instance.start();
      const startedAt = deps.now();
      let stopLoop: (() => void) | null =
        sounds.loop === undefined ? null : deps.sounds.loop(sounds.loop);

      let disposed = false;
      let timer: unknown = null;
      let stopPromise: Promise<StopOutcome> | null = null;
      let finish: ((outcome: StopOutcome) => void) | null = null;
      let cancelStopSounds: CancelSounds = NOTHING_SCHEDULED;

      const endLoop = () => {
        stopLoop?.();
        stopLoop = null;
      };

      const settle = (outcome: StopOutcome) => {
        cancelStopSounds();
        cancelStopSounds = NOTHING_SCHEDULED;
        const resolve = finish;
        finish = null;
        resolve?.(outcome);
      };

      const forwardStop = (result: EffectResult) => {
        timer = null;
        endLoop();
        if (sounds.stop !== undefined) {
          cancelStopSounds = scheduleSounds(sounds.stop, {
            play: (id) => deps.sounds.play(id),
            setTimeout: deps.setTimeout,
            clearTimeout: deps.clearTimeout,
          });
        }
        const landed = (failed: boolean, error?: unknown) => {
          if (disposed) {
            return;
          }
          if (failed) {
            // Never leave the draw stuck: the stop still ends, and the host shows the number itself.
            deps.logger.warn(LOG_PREFIX, `Effect ${definition.id} failed to stop:`, error);
            settle('failed');
            return;
          }
          if (sounds.reveal !== undefined) {
            deps.sounds.play(sounds.reveal);
          }
          settle('settled');
        };
        try {
          instance.requestStop(result).then(
            () => landed(false),
            (error: unknown) => landed(true, error),
          );
        } catch (error) {
          // An effect can also throw before it returns a promise.
          landed(true, error);
        }
      };

      return {
        requestStop(result) {
          if (stopPromise !== null) {
            return stopPromise;
          }
          if (disposed) {
            stopPromise = Promise.resolve('disposed');
            return stopPromise;
          }
          stopPromise = new Promise<StopOutcome>((resolve) => {
            finish = resolve;
          });
          const remaining = startedAt + minSpinMs - deps.now();
          if (remaining > 0) {
            timer = deps.setTimeout(() => forwardStop(result), remaining);
          } else {
            forwardStop(result);
          }
          return stopPromise;
        },
        dispose() {
          if (disposed) {
            return;
          }
          disposed = true;
          if (timer !== null) {
            deps.clearTimeout(timer);
            timer = null;
          }
          endLoop();
          instance.dispose();
          settle('disposed');
        },
      };
    },
  };
}
