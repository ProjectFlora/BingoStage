/**
 * The draw effect interface. Every effect plugs into the same lifecycle, so effects stay
 * independent of the host and of each other. See `docs/effects.md` for the author guide.
 *
 * Lifecycle, driven by the host:
 * 1. `create(context)`: build the effect inside `context.container`
 * 2. `start()`: the operator started the draw; enter the suspense loop, which may run indefinitely
 * 3. `requestStop(result)`: the operator stopped the draw. The draw engine has already decided the
 *    result; land on exactly it. The returned promise resolves once the result is fully visible
 *    (the effect has settled)
 * 4. `dispose()`: remove everything the effect added and stop its timers
 */
import type { DrawReason, EffectId } from '../core';
import type { Messages } from '../i18n';

/** The result of a draw, decided by the draw engine. Effects show it and never change it. */
export interface EffectResult {
  readonly number: number;
  /** The column label shown beside the number (for example `G`), or `null` for none. */
  readonly label: string | null;
  readonly reason: DrawReason;
}

/** What the host gives an effect when it creates it. */
export interface EffectContext {
  /** The element the effect renders into. The effect touches nothing outside it. */
  readonly container: HTMLElement;
  /** User-facing text. Effects never hard-code text. */
  readonly messages: Messages;
  /**
   * `true` when the viewer asked for reduced motion (`prefers-reduced-motion: reduce`). The effect
   * then shows a still waiting state, skips all motion, and shows the result at once on stop.
   */
  readonly reducedMotion: boolean;
  /**
   * The numbers still in the pool, in ascending order, or `undefined` when the host does not
   * provide them. An effect that shows the remaining numbers (Number shuffle, for example) builds
   * its display from this; with the field absent it must fall back to a still waiting state rather
   * than show numbers the host did not confirm as undrawn.
   */
  readonly remaining?: readonly number[];
  /**
   * The largest number of the pool the draw was made from, or `undefined` when the host does not
   * provide it. Fixed for the whole game: it never depends on the drawn number, so a reel or tile
   * count an effect builds from it at `create()` time cannot hint at the drawn number (Slot and
   * Split-flap size their digits with it). With the field absent an effect falls back to the
   * standard two-digit display rather than guess.
   */
  readonly poolMax?: number;
}

/**
 * The moments an effect can have a sound for. The host plays them; effects never touch audio.
 * - `loop`: repeats from `start()` until the stop is requested (for example a drum roll)
 * - `stop`: plays when the stop is requested, at once or as a timed list (see {@link StopSound})
 * - `reveal`: plays once when the result is fully visible
 */
export type SoundCue = 'loop' | 'stop' | 'reveal';

/** One sound of a timed `stop` cue: `sound` starts `atMs` milliseconds after the stop request. */
export interface TimedSound {
  readonly sound: string;
  readonly atMs: number;
}

/**
 * The `stop` cue: one sound id, played at once when the stop is requested, or a list of timed
 * sounds for effects whose landing has several beats (for example one clack per reel). The host
 * cancels timed sounds that have not started when the round settles, is reset, or is disposed, so
 * a result shown at once is never followed by late sounds.
 */
export type StopSound = string | readonly TimedSound[];

/** The sounds the effect wants for each cue. A missing cue plays nothing. */
export interface EffectSounds {
  readonly loop?: string;
  readonly stop?: StopSound;
  readonly reveal?: string;
}

/**
 * The pool facts an effect's sound cues may depend on. The effect context is one, so a cue
 * function can take the full context where it needs more than the pool.
 */
export interface EffectPoolInfo {
  /**
   * The largest number of the pool the draw was made from, or `undefined` when the host does not
   * provide it. Fixed for the whole game, never derived from the drawn number.
   */
  readonly poolMax?: number;
}

/**
 * An effect's sound cues, either fixed or computed from the pool: an effect whose cues depend on
 * the pool (Slot's stop cue clacks once per reel, and the reel count comes from `poolMax`) gives a
 * function instead. {@link resolveEffectSounds} reads either form.
 */
export type EffectSoundsSource = EffectSounds | ((pool: EffectPoolInfo) => EffectSounds);

/** Resolves an effect's sound cues: a function source is called with the pool info. */
export function resolveEffectSounds(
  source: EffectSoundsSource,
  pool: EffectPoolInfo,
): EffectSounds {
  return typeof source === 'function' ? source(pool) : source;
}

/**
 * How an effect draws: `dom` (elements animated with CSS) or `canvas`. See "DOM/CSS or canvas"
 * in `docs/effects.md`.
 */
export type EffectRendering = 'dom' | 'canvas';

/** A running effect. The host calls each method at most once, in lifecycle order. */
export interface EffectInstance {
  /** Enters the suspense loop. */
  start(): void;
  /**
   * Lands on exactly `result`. Resolves once the result is fully visible. The host calls it only
   * after `start()` and after the minimum spin time has elapsed.
   */
  requestStop(result: EffectResult): Promise<void>;
  /** Removes everything the effect added to the container and stops its timers. */
  dispose(): void;
}

/** An effect, as registered with the host. */
export interface EffectDefinition {
  readonly id: EffectId;
  readonly rendering: EffectRendering;
  readonly sounds: EffectSoundsSource;
  create(context: EffectContext): EffectInstance;
}
