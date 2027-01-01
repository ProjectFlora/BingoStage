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
import { findEffect, resolveEffectSounds } from '../effects';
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

/** The settings stores whose last save failed, so that they may still hold older settings. */
const outdatedSettings = new WeakSet<SettingsStore>();

/**
 * Saves the game. Returns `false` if it could not be saved (no storage counts as a failure).
 *
 * The next startup prefers the stored settings to those of the game. When the last save of the
 * settings failed, the saved game holds the newer ones, so the settings are saved again, or else
 * the older ones are removed and the game stays as the only copy (#95).
 */
export function saveGame(services: SessionServices, state: GameState): boolean {
  const { store, settingsStore } = services;
  const saved = store?.save(state).ok ?? false;
  if (saved && settingsStore !== null && outdatedSettings.has(settingsStore)) {
    if (settingsStore.save(state.settings).ok || settingsStore.clear()) {
      outdatedSettings.delete(settingsStore);
    }
  }
  return saved;
}

/**
 * Saves the settings for the games to come. A failure is only logged: the settings stay in effect
 * in this game, and the next successful {@link saveGame} keeps them with the game. Returns `false`
 * if they could not be saved (no storage counts as a failure).
 */
export function saveSettings(services: SessionServices, settings: GameSettings): boolean {
  const { settingsStore } = services;
  if (settingsStore === null) {
    return false;
  }
  if (settingsStore.save(settings).ok) {
    outdatedSettings.delete(settingsStore);
    return true;
  }
  outdatedSettings.add(settingsStore);
  console.warn(LOG_PREFIX, 'The settings could not be saved; a new game may not keep them.');
  return false;
}

/**
 * Discards the saved game for the new game `next`, without losing the settings (#95): a game saved
 * before the settings had their own store holds the only copy of them. `settingsStored` tells
 * whether the settings store already holds the settings of `next`.
 *
 * When the settings cannot be saved, for example because the storage is full, the new game replaces
 * the saved one in place. That needs no extra space, keeps the settings with it, and can free the
 * space for the settings. If they still cannot be saved, the game in the storage stays as their
 * only copy: the new game, or the old one if the storage rejects every write.
 *
 * Returns `false` if the old game had to be removed but is still in the storage.
 */
export function discardSavedGame(
  services: SessionServices,
  next: GameState,
  settingsStored: boolean,
): boolean {
  const { store, settingsStore } = services;
  if (store === null) {
    return true;
  }
  if (!settingsStored && settingsStore?.save(next.settings).ok !== true) {
    const replaced = store.save(next).ok;
    if (!saveSettings(services, next.settings)) {
      return true;
    }
    // The old game is already gone once it is replaced, so a failed removal does not matter then.
    return store.clear() || replaced;
  }
  return store.clear();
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
    monotonicNow: () => performance.now(),
    setTimeout: (callback, ms) => window.setTimeout(callback, ms),
    clearTimeout: (id) => window.clearTimeout(id as number),
    sounds: services.sound,
    soundsFor: (effect, pool) => resolveEffectSounds(findEffect(effect)?.sounds ?? {}, pool),
  });
}
