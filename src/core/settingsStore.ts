/**
 * The settings store: saves the {@link GameSettings} to a key-value storage under a key separate
 * from the game, so the settings survive "Start new game" and can be reset to the defaults.
 *
 * The storage is injected (the host passes `localStorage`), so this module reads no browser
 * globals. Every storage call is wrapped in try/catch: storage can be blocked, unavailable, or
 * full, and none of that may stop the game. Results are data, not text; the UI picks the message.
 *
 * Stored format, under {@link SETTINGS_STORAGE_KEY}:
 *
 * ```json
 * { "schemaVersion": 1, "settings": { ...GameSettings } }
 * ```
 *
 * Data that cannot be read (broken JSON, an invalid envelope or settings, or a version newer than
 * this app supports) is removed and the load reports `corrupt`; the caller then falls back to
 * `DEFAULT_SETTINGS`. Unlike the game store, corrupt settings are not copied to a backup key first:
 * settings are re-configurable, and falling back to the defaults loses nothing precious.
 *
 * The store starts at version 1 and has no migrations, so only the current version can be read.
 * When the format changes, add a migration step here, as the game store does.
 */

import { type GameSettings, parseGameSettings } from './gameState';
import { type KeyValueStorage } from './gameStore';

/** The key the settings are saved under, separate from the game's `bingostage.game` key. */
export const SETTINGS_STORAGE_KEY = 'bingostage.settings';

/** The version of the stored format this app writes. */
export const SETTINGS_SCHEMA_VERSION = 1;

export type SettingsSaveResult =
  | { readonly ok: true }
  /**
   * Nothing was written: the storage failed (blocked, unavailable, or full). The previous save is
   * kept.
   */
  | { readonly ok: false; readonly reason: 'unavailable' };

export type SettingsLoadResult =
  /** Nothing is saved. */
  | { readonly status: 'empty' }
  | { readonly status: 'loaded'; readonly settings: GameSettings }
  /**
   * The saved data could not be read and was removed. The caller falls back to the defaults.
   */
  | { readonly status: 'corrupt' }
  /** The storage could not be read. */
  | { readonly status: 'unavailable' };

export interface SettingsStore {
  /** Saves the settings. Never throws. */
  save(settings: GameSettings): SettingsSaveResult;
  /** Loads the saved settings. Never throws. */
  load(): SettingsLoadResult;
  /**
   * Removes the saved settings, which resets them to the defaults. Returns `false` if the storage
   * failed. Never throws.
   */
  clear(): boolean;
}

export interface CreateSettingsStoreOptions {
  readonly storage: KeyValueStorage;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isVersion(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1;
}

/**
 * Creates a store that saves the settings under {@link SETTINGS_STORAGE_KEY}.
 *
 * The settings are a single record, so unlike the game store there is no `savedAt` timestamp and no
 * migration table: a save is valid at the one supported version, and a load of any other version is
 * corrupt.
 */
export function createSettingsStore(options: CreateSettingsStoreOptions): SettingsStore {
  const { storage } = options;

  /** Reads the stored text into settings, or throws. */
  function decode(raw: string): GameSettings {
    const envelope: unknown = JSON.parse(raw);
    if (!isRecord(envelope)) {
      throw new RangeError('the saved settings must be an object');
    }
    const { schemaVersion, settings } = envelope;
    if (!isVersion(schemaVersion)) {
      throw new RangeError(
        `schemaVersion must be a positive integer, got ${String(schemaVersion)}`,
      );
    }
    if (schemaVersion > SETTINGS_SCHEMA_VERSION) {
      throw new RangeError(
        `schemaVersion ${schemaVersion} is newer than ${SETTINGS_SCHEMA_VERSION}`,
      );
    }
    return parseGameSettings(settings);
  }

  return {
    save(settings) {
      try {
        storage.setItem(
          SETTINGS_STORAGE_KEY,
          JSON.stringify({ schemaVersion: SETTINGS_SCHEMA_VERSION, settings }),
        );
        return { ok: true };
      } catch {
        return { ok: false, reason: 'unavailable' };
      }
    },

    load() {
      let raw: string | null;
      try {
        raw = storage.getItem(SETTINGS_STORAGE_KEY);
      } catch {
        return { status: 'unavailable' };
      }
      if (raw === null) {
        return { status: 'empty' };
      }
      try {
        return { status: 'loaded', settings: decode(raw) };
      } catch {
        // Corrupt or an unsupported version: remove it so the next load starts clean. If the
        // removal fails, leave the data in place rather than lose it.
        try {
          storage.removeItem(SETTINGS_STORAGE_KEY);
        } catch {
          // The data stays; a later successful save overwrites it.
        }
        return { status: 'corrupt' };
      }
    },

    clear() {
      try {
        storage.removeItem(SETTINGS_STORAGE_KEY);
        return true;
      } catch {
        return false;
      }
    },
  };
}
