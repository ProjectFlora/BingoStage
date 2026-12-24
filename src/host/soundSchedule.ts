/**
 * Plays an effect's `stop` cue (see `StopSound` in `src/effects/types.ts`), shared by the two
 * places that play cues: the draw controller and the effect runner.
 *
 * A plain sound id, and any timed sound that is already due, plays at once. Every other timed
 * sound gets its own timer. `elapsedMs` says how long ago the moment that `atMs` counts from was,
 * so a caller that hears of the stop late still plays each sound at its time. The returned function cancels the sounds that have not started yet, so the
 * caller can drop them when the round settles, is reset, or is disposed.
 */
import type { StopSound } from '../effects';

export interface SoundScheduleDeps {
  /** Plays a sound once. */
  readonly play: (id: string) => void;
  readonly setTimeout: (callback: () => void, ms: number) => unknown;
  readonly clearTimeout: (id: unknown) => void;
}

/** Cancels the scheduled sounds that have not started. Calling it again does nothing. */
export type CancelSounds = () => void;

/** A cancel function for when nothing is scheduled. */
export const NOTHING_SCHEDULED: CancelSounds = () => {};

/**
 * Plays `cue` as if it had started `elapsedMs` ago, and returns the function that cancels what has
 * not started.
 */
export function scheduleSounds(
  cue: StopSound,
  deps: SoundScheduleDeps,
  elapsedMs = 0,
): CancelSounds {
  if (typeof cue === 'string') {
    deps.play(cue);
    return NOTHING_SCHEDULED;
  }
  const pending = new Set<unknown>();
  for (const { sound, atMs } of cue) {
    const delay = atMs - elapsedMs;
    if (delay <= 0) {
      deps.play(sound);
      continue;
    }
    const timer = deps.setTimeout(() => {
      pending.delete(timer);
      deps.play(sound);
    }, delay);
    pending.add(timer);
  }
  if (pending.size === 0) {
    return NOTHING_SCHEDULED;
  }
  return () => {
    for (const timer of pending) {
      deps.clearTimeout(timer);
    }
    pending.clear();
  };
}
