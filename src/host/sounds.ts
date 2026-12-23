/**
 * The bundled sounds: every sound the app can play, by id.
 *
 * Sound files live in the repository and are bundled by Vite, so they are served from the app's
 * own origin and nothing is fetched from the network. The files are synthesized by
 * `scripts/generate-sounds.py`; see `assets/sounds/LICENSES.md`. To add a sound, put its file in
 * `assets/sounds/`, import it with the `?url` suffix, and add an entry:
 *
 * ```ts
 * import drumRollUrl from '../../assets/sounds/drum-roll.wav?url';
 * export const BUNDLED_SOUNDS: SoundRegistry = { 'drum-roll': drumRollUrl };
 * ```
 */
import drumRollUrl from '../../assets/sounds/drum-roll.wav?url';
import chimeUrl from '../../assets/sounds/chime.wav?url';
import stopUrl from '../../assets/sounds/stop.wav?url';

/** Sound URLs by sound id. Only URLs of bundled assets belong here. */
export type SoundRegistry = Readonly<Record<string, string>>;

/**
 * The shared sounds for the cues an effect declares (see `src/effects/types.ts`):
 * - `drum-roll`: the loop cue, a suspense roll while the draw spins
 * - `stop`: the stop cue, played once when the operator stops the draw
 * - `chime`: the reveal cue, played once when the result is fully visible
 */
export const BUNDLED_SOUNDS: SoundRegistry = Object.freeze({
  'drum-roll': drumRollUrl,
  stop: stopUrl,
  chime: chimeUrl,
});
