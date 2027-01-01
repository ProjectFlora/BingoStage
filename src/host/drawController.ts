/**
 * The draw flow of the window that owns the game (the operator window, or the single-screen
 * window): `waiting` → press → `spinning` → press → `revealing` → settled → `waiting`.
 *
 * - First press: effect selection picks the effect, the draw engine draws the number, and the draw
 *   is recorded in the state at once (so a close during the spin keeps it). The projection side
 *   gets `effect-start`, and the effect's `loop` cue starts. A reserved reach round in highlight
 *   mode also plays the bundled `reach` call at the start (#120)
 * - Second press: once the minimum spin time has elapsed since the start, the projection side gets
 *   `effect-stop-request`, the loop stops, and a single `stop` sound plays at once
 * - `effect-stopping` for the round (the projection side has asked its effect to land, at a time it
 *   reports) starts a timed `stop` cue, each sound at its time from that moment. Timing them from
 *   the projection side's own stop time, not from the send or the receipt, keeps them on the
 *   landing however late the stop request is handled there or the report arrives here. Without a
 *   projection side to send the stop to, the cue starts at once and the round ends with it
 * - `effect-settled` for the round plays the `reveal` cue and ends the round. Timed `stop` sounds
 *   that have not started are dropped then, and on reset and dispose
 * - A round whose `effect-settled` does not arrive within `SETTLE_TIMEOUT_MS` after a delivered
 *   stop ends by itself (#105): a hidden projection window runs its effect timers throttled, so
 *   its settle can be very late, and the next draw must not wait for it
 *
 * This window plays the sounds: the sound manager lives here and is unlocked by the startup
 * gesture, while the projection window never gets a gesture of its own. The clock, the timers, the
 * sound player, and the projection side are injected, so the flow is tested without a DOM.
 */
import {
  createDrawEngine,
  drawnNumbers,
  type DrawEngine,
  type EffectId,
  type GameState,
  type RandomSource,
  recordDraw,
  remainingCount,
  remainingNumbers,
  selectEffect,
} from '../core';
import type { EffectSounds } from '../effects';
import type { EffectSoundPlayer } from './effectRunner';
import type { EffectStartPayload, ToProjectionMessage } from './protocol';
import { type CancelSounds, NOTHING_SCHEDULED, scheduleSounds } from './soundSchedule';

/** Where the current round is. */
export type DrawPhase = 'waiting' | 'spinning' | 'revealing';

/**
 * How long the window waits for `effect-settled` after a delivered stop request before it ends
 * the round by itself (#105). Chrome throttles the timers of a hidden projection window, so its
 * effects can take minutes to settle; the longest visible landing measured so far is about 4 s
 * (Split-flap, as designed), so this never fires on a legitimate landing.
 */
export const SETTLE_TIMEOUT_MS = 10_000;

/** The id of the bundled sound the light reach highlight plays when its round starts (#120). */
const REACH_HIGHLIGHT_SOUND = 'reach';

export interface DrawControllerDeps {
  /** The current game state. */
  readonly getState: () => GameState;
  /**
   * Stores a new state, after a draw. The owner saves it, syncs it to the projection side, and
   * updates the screen. Called after `effect-start` is sent.
   */
  readonly setState: (state: GameState) => void;
  /** The random source for the draw engine and for effect selection. */
  readonly random: RandomSource;
  /**
   * The current time in milliseconds since the Unix epoch, for the recorded draw time and for the
   * `effect-stopping` comparison with the projection side, whose `at` is a wall-clock time too.
   */
  readonly now: () => number;
  /**
   * Monotonic milliseconds, like `performance.now`, for measuring the spin: setting the system
   * clock back during a spin must not postpone the stop (#96). Not comparable across windows,
   * unlike {@link now}.
   */
  readonly monotonicNow: () => number;
  readonly setTimeout: (callback: () => void, ms: number) => unknown;
  readonly clearTimeout: (id: unknown) => void;
  readonly sounds: EffectSoundPlayer;
  /** The sound cues of an effect, or none for an effect that is not registered. */
  readonly soundsFor: (effect: EffectId) => EffectSounds;
  /** Sends a message to the projection side. Returns `false` if it could not be sent. */
  readonly send: (message: ToProjectionMessage) => boolean;
  /**
   * Called when a round settles before it was asked to stop: its projection window went away
   * during the spin. Other views of the round (the operator window's preview) never get a stop
   * request for it, so the owner ends the round there.
   */
  readonly interrupted?: (round: number) => void;
}

export interface DrawController {
  readonly phase: DrawPhase;
  /** Whether the pool still has numbers to draw. */
  readonly canDraw: boolean;
  /**
   * The draw button: starts a round while waiting, or asks the running round to stop. Ignored
   * while a stop is already waiting for the minimum spin time, and while revealing.
   */
  press(): void;
  /**
   * The projection side reports that it has asked the effect of `round` to land, at `at` (the same
   * clock as `now`; the current time if left out): a timed `stop` cue plays from that moment.
   * Ignored unless that round is revealing, and after the first report for it.
   */
  stopping(round: number, at?: number): void;
  /** The projection side reports that the effect of `round` has settled. */
  settled(round: number): void;
  /**
   * The messages that bring a projection side that has just connected into the running round: its
   * `effect-start` while spinning, followed by its `effect-stop-request` once the stop was sent.
   * Empty while waiting. A projection window opened mid-spin never got the `effect-start`, so
   * without them it would show the number early and could not settle the round.
   */
  resumeMessages(): ToProjectionMessage[];
  /**
   * Forgets the draw engine, after the game was replaced (a new game). Ends a running round
   * without sound.
   */
  reset(): void;
  /** Calls `listener` whenever the phase or `canDraw` may have changed. */
  onChange(listener: () => void): () => void;
  /** Stops the timers and the sounds. */
  dispose(): void;
}

export function createDrawController(deps: DrawControllerDeps): DrawController {
  const listeners = new Set<() => void>();
  let engine: DrawEngine | null = null;
  let phase: DrawPhase = 'waiting';
  let round: number | null = null;
  let effect: EffectStartPayload | null = null;
  let sounds: EffectSounds = {};
  let startedAt = 0;
  let minSpinMs = 0;
  let stopTimer: unknown = null;
  let settleTimer: unknown = null;
  let stopLoop: (() => void) | null = null;
  let cancelStopSounds: CancelSounds = NOTHING_SCHEDULED;
  // Whether the `stop` cue of the current round has started, so that it starts only once.
  let stopSoundsStarted = false;

  const notify = () => {
    for (const listener of listeners) {
      listener();
    }
  };

  const endLoop = () => {
    stopLoop?.();
    stopLoop = null;
  };

  /** Starts the `stop` cue of the current round, once, as if it had started `elapsedMs` ago. */
  const startStopSounds = (elapsedMs = 0) => {
    if (stopSoundsStarted) {
      return;
    }
    stopSoundsStarted = true;
    if (sounds.stop !== undefined) {
      cancelStopSounds = scheduleSounds(
        sounds.stop,
        {
          play: (id) => deps.sounds.play(id),
          setTimeout: deps.setTimeout,
          clearTimeout: deps.clearTimeout,
        },
        elapsedMs,
      );
    }
  };

  /** Drops the timed `stop` sounds that have not started. */
  const endStopSounds = () => {
    cancelStopSounds();
    cancelStopSounds = NOTHING_SCHEDULED;
  };

  const clearStopTimer = () => {
    if (stopTimer !== null) {
      deps.clearTimeout(stopTimer);
      stopTimer = null;
    }
  };

  const clearSettleTimer = () => {
    if (settleTimer !== null) {
      deps.clearTimeout(settleTimer);
      settleTimer = null;
    }
  };

  /** The engine for the current state, created on first use so it sees the whole history. */
  const getEngine = (state: GameState): DrawEngine => {
    engine ??= createDrawEngine(deps.random, state.pool, drawnNumbers(state));
    return engine;
  };

  const finish = (reveal: boolean) => {
    clearStopTimer();
    clearSettleTimer();
    endLoop();
    endStopSounds();
    if (reveal && sounds.reveal !== undefined) {
      deps.sounds.play(sounds.reveal);
    }
    phase = 'waiting';
    round = null;
    effect = null;
    notify();
  };

  const start = () => {
    const state = deps.getState();
    if (remainingCount(state) === 0) {
      return;
    }
    const selection = selectEffect(state, deps.random);
    const number = getEngine(state).draw();
    if (number === null) {
      return;
    }
    const timestamp = deps.now();
    const next = recordDraw(state, {
      number,
      label: getEngine(state).labelOf(number),
      timestamp,
      effect: selection.effect,
      reason: selection.reason,
    });
    const record = next.history.at(-1);
    if (record === undefined) {
      return;
    }
    phase = 'spinning';
    round = record.round;
    // The spin is measured with the monotonic clock (#96); the record keeps the wall-clock time.
    startedAt = deps.monotonicNow();
    minSpinMs = next.settings.minSpinMs;
    // The numbers still in the pool, for effects that show it: this state does not record the draw
    // yet, so the drawn number is still in the pool until the stop lands it.
    effect = {
      round: record.round,
      number: record.number,
      label: record.label,
      effect: record.effect,
      reason: record.reason,
      remaining: remainingNumbers(state),
    };
    sounds = deps.soundsFor(record.effect);
    stopSoundsStarted = false;
    if (sounds.loop !== undefined) {
      stopLoop = deps.sounds.loop(sounds.loop);
    }
    // The light reach highlight marks its round with a distinct call at the start (#120). Mute and
    // volume apply through the sound manager, like every sound.
    if (record.reason === 'reach' && next.settings.reachMode === 'highlight') {
      deps.sounds.play(REACH_HIGHLIGHT_SOUND);
    }
    // The effect starts first, so a state sync that the new state triggers keeps the number hidden
    // on the projection side until the stop.
    deps.send({ type: 'effect-start', payload: effect });
    deps.setState(next);
    notify();
  };

  const stop = () => {
    stopTimer = null;
    if (phase !== 'spinning' || round === null) {
      return;
    }
    const current = round;
    endLoop();
    // A single stop sound marks the operator's stop and plays at once. A timed cue follows the
    // landing, so it waits for the projection side's `effect-stopping`.
    if (typeof sounds.stop === 'string') {
      startStopSounds();
    }
    phase = 'revealing';
    notify();
    // Without a projection side to settle it, the round would never end: end it here, with the
    // sounds that play at once.
    if (!deps.send({ type: 'effect-stop-request', payload: { round: current } })) {
      if (phase === 'revealing' && round === current) {
        startStopSounds();
        finish(true);
      }
      return;
    }
    // #105: a hidden projection window runs its effect timers throttled, so `effect-settled` can
    // be very late. End the round by itself when the settle does not arrive in time, with the
    // sounds a normal settle plays; a late report for the round is ignored once it has ended.
    // `send` can settle the round synchronously (the single-screen renderer settles a round whose
    // effect could not play at once): the round has then already ended, and arming a timer now
    // would leave it orphaned — it could end a later round that reuses the number, or drop the
    // handle of that round's timer, so reset and dispose could no longer cancel it.
    if (phase !== 'revealing' || round !== current) {
      return;
    }
    settleTimer = deps.setTimeout(() => {
      settleTimer = null;
      if (phase === 'revealing' && round === current) {
        finish(true);
      }
    }, SETTLE_TIMEOUT_MS);
  };

  return {
    get phase() {
      return phase;
    },
    get canDraw() {
      return remainingCount(deps.getState()) > 0;
    },
    press() {
      if (phase === 'waiting') {
        start();
        return;
      }
      if (phase !== 'spinning' || stopTimer !== null) {
        return;
      }
      // The monotonic clock keeps the wait from growing when the system clock goes back (#96);
      // the cap keeps it at `minSpinMs` even if the monotonic clock jumps backwards, for example
      // across a system sleep.
      const remaining = Math.min(startedAt + minSpinMs - deps.monotonicNow(), minSpinMs);
      if (remaining > 0) {
        stopTimer = deps.setTimeout(stop, remaining);
      } else {
        stop();
      }
    },
    stopping(stoppingRound, at) {
      if (phase !== 'revealing' || stoppingRound !== round) {
        return;
      }
      // The report may arrive late (a busy event loop here): count from when the projection side
      // asked the effect to land, and skip the sounds whose time has passed. A clock that looks
      // behind counts as no delay.
      startStopSounds(at === undefined ? 0 : Math.max(0, deps.now() - at));
    },
    settled(settledRound) {
      if (phase === 'waiting' || settledRound !== round) {
        return;
      }
      // A round settled while spinning was interrupted (its projection window went away): end it
      // quietly, since the audience never saw it land.
      const wasInterrupted = phase === 'spinning';
      finish(!wasInterrupted);
      if (wasInterrupted) {
        deps.interrupted?.(settledRound);
      }
    },
    resumeMessages() {
      if (phase === 'waiting' || effect === null) {
        return [];
      }
      const messages: ToProjectionMessage[] = [{ type: 'effect-start', payload: effect }];
      if (phase === 'revealing') {
        messages.push({ type: 'effect-stop-request', payload: { round: effect.round } });
      }
      return messages;
    },
    reset() {
      engine = null;
      if (phase !== 'waiting') {
        finish(false);
      } else {
        notify();
      }
    },
    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    dispose() {
      clearStopTimer();
      clearSettleTimer();
      endLoop();
      endStopSounds();
      listeners.clear();
    },
  };
}
