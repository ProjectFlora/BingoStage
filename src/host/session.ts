/**
 * The browser services a game session uses, shared by the operator window and the single-screen
 * mode: the game store, the settings store, the sound manager unlocked by the startup screen, and
 * the locale. Both views take them from the startup flow and hand them to each other when the mode
 * switches.
 */
import {
  createCryptoRandomSource,
  type GameSettings,
  type GameState,
  type GameStore,
  type SettingsStore,
} from '../core';
import { findEffect } from '../effects';
import type { Locale } from '../i18n';
import { createDrawController, type DrawController } from './drawController';
import type { ToProjectionMessage } from './protocol';
import type { SoundManager } from './soundManager';
import { LOG_PREFIX } from './windowMessaging';

export interface SessionServices {
  /** Saves the game, or `null` when the browser storage is unavailable. */
  readonly store: GameStore | null;
  /**
   * Saves the settings apart from the game, so that a new game keeps them (#95), or `null` when the
   * browser storage is unavailable.
   */
  readonly settingsStore: SettingsStore | null;
  readonly sound: SoundManager;
  /** The language of the screen, for formatting times. */
  readonly locale: Locale;
}

/** Saves the game. Returns `false` if it could not be saved (no storage counts as a failure). */
export function saveGame(services: SessionServices, state: GameState): boolean {
  return services.store?.save(state).ok ?? false;
}

/**
 * Saves the settings for the games to come. A failure is only logged: the settings stay in effect
 * in this game, and the save of the game itself, in the same storage, reports the problem.
 */
export function saveSettings(services: SessionServices, settings: GameSettings): void {
  if (services.settingsStore?.save(settings).ok === false) {
    console.warn(LOG_PREFIX, 'The settings could not be saved; a new game may not keep them.');
  }
}

/** Applies the volume and mute settings to the sound manager. */
export function applySoundSettings(sound: SoundManager, settings: GameSettings): void {
  sound.setVolume(settings.volume);
  sound.setMuted(settings.muted);
}

/** Creates the draw controller of a session with the browser's clock, timers, and random source. */
export function createSessionDrawController(
  services: SessionServices,
  game: {
    readonly getState: () => GameState;
    readonly setState: (state: GameState) => void;
    readonly send: (message: ToProjectionMessage) => boolean;
    readonly interrupted?: (round: number) => void;
  },
): DrawController {
  return createDrawController({
    ...game,
    random: createCryptoRandomSource(crypto),
    now: () => Date.now(),
    setTimeout: (callback, ms) => window.setTimeout(callback, ms),
    clearTimeout: (id) => window.clearTimeout(id as number),
    sounds: services.sound,
    soundsFor: (effect) => findEffect(effect)?.sounds ?? {},
  });
}
