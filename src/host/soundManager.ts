/**
 * The sound manager: plays the bundled effect sounds through the Web Audio API.
 *
 * - Silent until `unlock()`, which must run inside a user gesture (the startup screen button).
 *   No `AudioContext` exists before it, so nothing can make a sound
 * - `preload()` loads every bundled sound once; `play()` and `loop()` never load anything
 * - One master gain applies the volume and mute to every sound, playing or not yet started
 * - Never throws and never leaves a promise rejection unhandled: a sound that cannot be loaded,
 *   decoded, or played logs a warning and is skipped
 *
 * `play(id)` and `loop(id)` match the sound player the effect runner uses (#14).
 */
import type { SoundRegistry } from './sounds';
import { LOG_PREFIX, type Logger } from './windowMessaging';

/** The parts of the Web Audio API the manager uses. A real `AudioContext` fits these. */
export interface AudioParamLike {
  value: number;
}

export interface AudioNodeLike {
  connect(destination: AudioNodeLike): unknown;
}

export interface GainNodeLike extends AudioNodeLike {
  readonly gain: AudioParamLike;
}

export interface AudioBufferSourceNodeLike extends AudioNodeLike {
  buffer: object | null;
  loop: boolean;
  start(): void;
  stop(): void;
}

export interface AudioContextLike {
  readonly destination: AudioNodeLike;
  createGain(): GainNodeLike;
  createBufferSource(): AudioBufferSourceNodeLike;
  decodeAudioData(data: ArrayBuffer): Promise<object>;
  resume(): Promise<void>;
}

export interface SoundManagerDeps {
  /** The sounds to preload, by id. */
  readonly sounds: SoundRegistry;
  /** Creates the audio context. Called once, by `unlock()`. */
  readonly createContext: () => AudioContextLike;
  /** Loads the bytes of a bundled sound. */
  readonly loadSound: (url: string) => Promise<ArrayBuffer>;
  readonly logger: Logger;
}

export interface SoundManager {
  /** Loads every bundled sound. Makes no sound, so it may run before `unlock()`. Never rejects. */
  preload(): Promise<void>;
  /**
   * Creates and resumes the audio context, then decodes the preloaded sounds. Call it from a user
   * gesture handler; later calls return the first call's promise. Never rejects.
   */
  unlock(): Promise<void>;
  isUnlocked(): boolean;
  /** Plays a sound once. */
  play(id: string): void;
  /** Plays a sound on repeat. Returns a function that stops it; calling that again does nothing. */
  loop(id: string): () => void;
  /** Stops every looping sound. */
  stopAll(): void;
  /** Sets the master volume, from 0 to 1. Values outside are clamped; `NaN` is ignored. */
  setVolume(volume: number): void;
  setMuted(muted: boolean): void;
}

const noop = (): void => {};

export function createSoundManager(deps: SoundManagerDeps): SoundManager {
  const { sounds, logger } = deps;
  /** The bytes of each sound, or `null` if it could not be loaded. */
  const loading = new Map<string, Promise<ArrayBuffer | null>>();
  const decoded = new Map<string, object>();
  const loops = new Set<AudioBufferSourceNodeLike>();
  let context: AudioContextLike | null = null;
  let master: GainNodeLike | null = null;
  let unlocking: Promise<void> | null = null;
  let volume = 1;
  let muted = false;

  const warn = (message: string, error?: unknown): void => {
    if (error === undefined) {
      logger.warn(LOG_PREFIX, message);
    } else {
      logger.warn(LOG_PREFIX, message, error);
    }
  };

  const applyGain = (): void => {
    if (master) {
      master.gain.value = muted ? 0 : volume;
    }
  };

  const load = (id: string, url: string): Promise<ArrayBuffer | null> => {
    let bytes = loading.get(id);
    if (!bytes) {
      bytes = Promise.resolve()
        .then(() => deps.loadSound(url))
        .catch((error: unknown) => {
          warn(`could not load sound "${id}"`, error);
          return null;
        });
      loading.set(id, bytes);
    }
    return bytes;
  };

  const preload = async (): Promise<void> => {
    await Promise.all(Object.entries(sounds).map(([id, url]) => load(id, url)));
  };

  const decode = async (audio: AudioContextLike, id: string, url: string): Promise<void> => {
    const bytes = await load(id, url);
    if (!bytes) {
      return;
    }
    try {
      decoded.set(id, await audio.decodeAudioData(bytes));
    } catch (error) {
      warn(`could not decode sound "${id}"`, error);
    }
  };

  const unlock = (): Promise<void> => {
    if (unlocking) {
      return unlocking;
    }
    // Create and resume the context synchronously, while the user gesture is still active.
    let audio: AudioContextLike;
    try {
      audio = deps.createContext();
      const gain = audio.createGain();
      gain.connect(audio.destination);
      context = audio;
      master = gain;
    } catch (error) {
      warn('could not start audio', error);
      return Promise.resolve();
    }
    applyGain();
    let resuming: Promise<void>;
    try {
      resuming = audio.resume();
    } catch (error) {
      resuming = Promise.reject(error);
    }
    const resumed = resuming.catch((error: unknown) => warn('could not resume audio', error));
    unlocking = Promise.all([
      resumed,
      ...Object.entries(sounds).map(([id, url]) => decode(audio, id, url)),
    ]).then(noop);
    return unlocking;
  };

  /** Starts a sound, or warns and returns `null` if it cannot play. */
  const start = (id: string, repeat: boolean): AudioBufferSourceNodeLike | null => {
    if (!context || !master) {
      warn(`sound "${id}" skipped: audio is not unlocked yet`);
      return null;
    }
    if (!Object.hasOwn(sounds, id)) {
      warn(`unknown sound "${id}"`);
      return null;
    }
    const buffer = decoded.get(id);
    if (!buffer) {
      warn(`sound "${id}" skipped: not loaded`);
      return null;
    }
    try {
      const source = context.createBufferSource();
      source.buffer = buffer;
      source.loop = repeat;
      source.connect(master);
      source.start();
      return source;
    } catch (error) {
      warn(`could not play sound "${id}"`, error);
      return null;
    }
  };

  const stopLoop = (source: AudioBufferSourceNodeLike): void => {
    if (!loops.delete(source)) {
      return;
    }
    try {
      source.stop();
    } catch (error) {
      warn('could not stop a looping sound', error);
    }
  };

  return {
    preload,
    unlock,
    isUnlocked: () => context !== null,
    play(id) {
      start(id, false);
    },
    loop(id) {
      const source = start(id, true);
      if (!source) {
        return noop;
      }
      loops.add(source);
      return () => stopLoop(source);
    },
    stopAll() {
      for (const source of [...loops]) {
        stopLoop(source);
      }
    },
    setVolume(value) {
      if (Number.isNaN(value)) {
        return;
      }
      volume = Math.min(1, Math.max(0, value));
      applyGain();
    },
    setMuted(value) {
      muted = value;
      applyGain();
    },
  };
}

/** The browser implementations of the manager's dependencies. */
export function browserSoundDeps(sounds: SoundRegistry): SoundManagerDeps {
  return {
    sounds,
    createContext: () => new AudioContext(),
    loadSound: async (url) => {
      const response = await fetch(url);
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      return response.arrayBuffer();
    },
    logger: console,
  };
}

/** The parts of a DOM input event the gesture helper reads. */
export interface GestureEvent {
  readonly type: string;
  /** `false` for events created by script, which never grant user activation. */
  readonly isTrusted: boolean;
  /** Set on pointer events: `mouse`, `pen`, or `touch`. */
  readonly pointerType?: string;
  /** Set on keyboard events. */
  readonly key?: string;
}

/** The part of a DOM event target the gesture helper uses. */
export interface GestureTarget {
  addEventListener(type: string, listener: (event: GestureEvent) => void): void;
  removeEventListener(type: string, listener: (event: GestureEvent) => void): void;
}

const GESTURE_EVENTS = ['pointerdown', 'pointerup', 'keydown'] as const;

/**
 * Whether the browser grants user activation for this event, so that `AudioContext.resume()`
 * called from its handler can start audio. Follows the HTML activation-triggering input events:
 * a mouse press on `pointerdown`, a touch or pen press only on `pointerup`, and any key but Escape.
 */
function activatesUser(event: GestureEvent): boolean {
  switch (event.type) {
    case 'pointerdown':
      return event.pointerType === 'mouse';
    case 'pointerup':
      return event.pointerType !== 'mouse';
    case 'keydown':
      return event.key !== 'Escape';
    default:
      return false;
  }
}

/** Whether the page has transient user activation now, in browsers that expose it. */
function browserHasUserActivation(): boolean {
  return globalThis.navigator?.userActivation?.isActive ?? true;
}

/**
 * Unlocks the manager on the first input event on `target` that grants user activation, then stops
 * listening. An event counts only when it is trusted, is an activation-triggering input event (see
 * `activatesUser`), and `hasUserActivation` confirms that the page has activation while it is
 * handled. Other events, such as the `pointerdown` that starts a touch or a synthetic event from a
 * script, leave the listeners in place, so a later real gesture still unlocks. Returns a function
 * that stops listening without unlocking.
 */
export function unlockOnFirstGesture(
  target: GestureTarget,
  manager: Pick<SoundManager, 'unlock'>,
  hasUserActivation: () => boolean = browserHasUserActivation,
): () => void {
  const remove = (): void => {
    for (const type of GESTURE_EVENTS) {
      target.removeEventListener(type, onGesture);
    }
  };
  function onGesture(event: GestureEvent): void {
    if (!event.isTrusted || !activatesUser(event) || !hasUserActivation()) {
      return;
    }
    remove();
    void manager.unlock();
  }
  for (const type of GESTURE_EVENTS) {
    target.addEventListener(type, onGesture);
  }
  return remove;
}
