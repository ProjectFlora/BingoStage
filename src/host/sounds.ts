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
import heartbeatUrl from '../../assets/sounds/heartbeat.wav?url';
import flipUrl from '../../assets/sounds/flip.wav?url';
import murmurUrl from '../../assets/sounds/murmur.wav?url';
import whooshUrl from '../../assets/sounds/whoosh.wav?url';
import popUrl from '../../assets/sounds/pop.wav?url';
import tickUrl from '../../assets/sounds/tick.wav?url';
import beepUrl from '../../assets/sounds/beep.wav?url';
import beepHighUrl from '../../assets/sounds/beep-high.wav?url';
import applauseUrl from '../../assets/sounds/applause.wav?url';
import flapUrl from '../../assets/sounds/flap.wav?url';
import distantPopsUrl from '../../assets/sounds/distant-pops.wav?url';
import whistleUrl from '../../assets/sounds/whistle.wav?url';
import boomUrl from '../../assets/sounds/boom.wav?url';
import reachUrl from '../../assets/sounds/reach.wav?url';

/** Sound URLs by sound id. Only URLs of bundled assets belong here. */
export type SoundRegistry = Readonly<Record<string, string>>;

/**
 * The shared sounds for the cues an effect declares (see `src/effects/types.ts`):
 * - `drum-roll`: the loop cue, a suspense roll while the draw spins
 * - `stop`: the stop cue, played once when the operator stops the draw
 * - `chime`: the reveal cue, played once when the result is fully visible
 *
 * Sounds an effect brings for itself (see the effect that added each):
 * - `heartbeat`: the Card flip effect's loop cue, a low heartbeat that speeds up
 * - `flip`: the Card flip effect's stop cue, a card swoosh ending in a snap
 * - `murmur`: the Number shuffle effect's loop cue, an electronic murmur
 * - `whoosh`: the Number shuffle effect's stop cue, a soft air swoosh
 * - `pop`: the Kusudama effect's stop cue, a balloon pop
 * - `tick`: the Roulette effect's deceleration clicks, a short bright tick
 * - `beep`: the Countdown effect's countdown beeps, one per digit
 * - `beep-high`: the Countdown effect's high tone at the result
 * - `flap`: the Split-flap display effect's stop clacks, a dry flap clack
 * - `applause`: the Kusudama effect's reveal cue, a swell of applause
 * - `distant-pops`: the Fireworks effect's loop cue, distant firework pops over a night bed
 * - `whistle`: the Fireworks effect's stop cue, the large shell's launch whistle
 * - `boom`: the Fireworks effect's stop cue, the shell's burst
 *
 * A sound the owning window plays itself, not an effect cue:
 * - `reach`: the light reach highlight's call (#120), played once when a reserved reach round
 *   starts in highlight mode
 */
export const BUNDLED_SOUNDS: SoundRegistry = Object.freeze({
  'drum-roll': drumRollUrl,
  stop: stopUrl,
  chime: chimeUrl,
  heartbeat: heartbeatUrl,
  flip: flipUrl,
  murmur: murmurUrl,
  whoosh: whooshUrl,
  pop: popUrl,
  tick: tickUrl,
  beep: beepUrl,
  'beep-high': beepHighUrl,
  applause: applauseUrl,
  flap: flapUrl,
  'distant-pops': distantPopsUrl,
  whistle: whistleUrl,
  boom: boomUrl,
  reach: reachUrl,
});
