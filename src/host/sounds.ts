/**
 * The bundled sounds: every sound the app can play, by id.
 *
 * Sound files live in the repository and are bundled by Vite, so they are served from the app's
 * own origin and nothing is fetched from the network. To add a sound, import its file with the
 * `?url` suffix and add an entry:
 *
 * ```ts
 * import drumRollUrl from './sounds/drum-roll.mp3?url';
 * export const BUNDLED_SOUNDS: SoundRegistry = { 'drum-roll': drumRollUrl };
 * ```
 *
 * The sound files themselves come with #29.
 */

/** Sound URLs by sound id. Only URLs of bundled assets belong here. */
export type SoundRegistry = Readonly<Record<string, string>>;

export const BUNDLED_SOUNDS: SoundRegistry = Object.freeze({});
