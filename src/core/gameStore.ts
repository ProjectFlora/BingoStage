/**
 * The game store: saves the game state to a key-value storage and loads it back after a reload.
 *
 * The storage is injected (the host passes `localStorage`), so this module reads no browser
 * globals. Every storage call is wrapped in try/catch: storage can be blocked, unavailable, or
 * full, and none of that may stop the game. Results are data, not text; the UI picks the message.
 *
 * Stored format, under {@link GAME_STORAGE_KEY}:
 *
 * ```json
 * { "schemaVersion": 1, "savedAt": 1766400000000, "state": { ...GameState } }
 * ```
 *
 * Data that cannot be read (broken JSON, an invalid envelope or state, a failed migration, or a
 * version newer than this app supports) is copied as raw text to {@link GAME_BACKUP_KEY} and
 * removed, and the load reports a fresh start.
 */

import { type GameState, parseGameState } from './gameState';

/** The part of the Web Storage API the store needs. `localStorage` satisfies it. */
export interface KeyValueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** The key the game is saved under. */
export const GAME_STORAGE_KEY = 'bingostage.game';

/** The key unreadable saved data is copied to before a fresh start. */
export const GAME_BACKUP_KEY = 'bingostage.game.backup';

/** The version of the stored format this app writes. */
export const GAME_SCHEMA_VERSION = 1;

/**
 * Upgrades a stored state by one version. It receives the `state` of an envelope of version `n`
 * and returns the `state` for version `n + 1`. It may throw if the data cannot be upgraded.
 */
export type Migration = (state: unknown) => unknown;

/** Migrations keyed by the version they upgrade from. */
export type Migrations = Readonly<Record<number, Migration>>;

/** The migrations of this app. Version 1 is the first format, so there are none yet. */
export const GAME_MIGRATIONS: Migrations = Object.freeze({});

/** Why saved data was discarded. */
export type GameResetReason = 'corrupt' | 'unsupported-version';

export type SaveResult =
  | { readonly ok: true; readonly savedAt: number }
  /**
   * Nothing was written: the storage failed (blocked, unavailable, or full), or the clock failed
   * or returned a time that could not be loaded back. The previous save is kept.
   */
  | { readonly ok: false; readonly reason: 'unavailable' };

export type LoadResult =
  /** Nothing is saved. */
  | { readonly status: 'empty' }
  | { readonly status: 'loaded'; readonly state: GameState; readonly savedAt: number }
  /**
   * The saved data could not be read and was discarded. `backedUp` tells whether its raw text was
   * copied to {@link GAME_BACKUP_KEY}. If the copy failed, the data is left in place.
   */
  | { readonly status: 'reset'; readonly reason: GameResetReason; readonly backedUp: boolean }
  /** The storage could not be read. */
  | { readonly status: 'unavailable' };

export interface GameStore {
  /** Saves the state. Never throws. */
  save(state: GameState): SaveResult;
  /** Loads the saved state. Never throws. */
  load(): LoadResult;
  /** Removes the saved game, for a new game. Returns `false` if the storage failed. Never throws. */
  clear(): boolean;
}

export interface CreateGameStoreOptions {
  readonly storage: KeyValueStorage;
  /** The current time in milliseconds since the Unix epoch, recorded as `savedAt`. */
  readonly now: () => number;
  /** The version to write and to migrate up to. Defaults to {@link GAME_SCHEMA_VERSION}. */
  readonly schemaVersion?: number;
  /** Defaults to {@link GAME_MIGRATIONS}. */
  readonly migrations?: Migrations;
}

/** Thrown inside `load` to turn a stored version newer than the app into a reset. */
class UnsupportedVersionError extends Error {}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isVersion(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1;
}

function isTimestamp(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

/**
 * Creates a store that saves the game under {@link GAME_STORAGE_KEY}.
 *
 * @throws {RangeError} If `schemaVersion` is not a positive integer.
 */
export function createGameStore(options: CreateGameStoreOptions): GameStore {
  const { storage, now } = options;
  const schemaVersion = options.schemaVersion ?? GAME_SCHEMA_VERSION;
  const migrations = options.migrations ?? GAME_MIGRATIONS;
  if (!isVersion(schemaVersion)) {
    throw new RangeError(`schemaVersion must be a positive integer, got ${String(schemaVersion)}`);
  }

  /** Reads the stored text into a state and its save time, or throws. */
  function decode(raw: string): { state: GameState; savedAt: number } {
    const envelope: unknown = JSON.parse(raw);
    if (!isRecord(envelope)) {
      throw new RangeError('the saved game must be an object');
    }
    const { schemaVersion: version, savedAt } = envelope;
    if (!isVersion(version)) {
      throw new RangeError(`schemaVersion must be a positive integer, got ${String(version)}`);
    }
    if (version > schemaVersion) {
      throw new UnsupportedVersionError(`schemaVersion ${version} is newer than ${schemaVersion}`);
    }
    if (!isTimestamp(savedAt)) {
      throw new RangeError(`savedAt must be a non-negative finite number, got ${String(savedAt)}`);
    }
    let state: unknown = envelope.state;
    for (let from = version; from < schemaVersion; from++) {
      const migrate = Object.hasOwn(migrations, from) ? migrations[from] : undefined;
      if (typeof migrate !== 'function') {
        throw new RangeError(`no migration from schemaVersion ${from}`);
      }
      state = migrate(state);
    }
    return { state: parseGameState(state), savedAt };
  }

  /** Copies unreadable data to the backup key, then removes it. */
  function reset(raw: string, reason: GameResetReason): LoadResult {
    let backedUp = false;
    try {
      storage.setItem(GAME_BACKUP_KEY, raw);
      backedUp = true;
      storage.removeItem(GAME_STORAGE_KEY);
    } catch {
      // Without a backup, keep the data in place rather than lose it.
    }
    return { status: 'reset', reason, backedUp };
  }

  return {
    save(state) {
      try {
        const savedAt = now();
        if (!isTimestamp(savedAt)) {
          // `load` would discard this save, so keep the previous one instead of overwriting it.
          return { ok: false, reason: 'unavailable' };
        }
        storage.setItem(GAME_STORAGE_KEY, JSON.stringify({ schemaVersion, savedAt, state }));
        return { ok: true, savedAt };
      } catch {
        return { ok: false, reason: 'unavailable' };
      }
    },

    load() {
      let raw: string | null;
      try {
        raw = storage.getItem(GAME_STORAGE_KEY);
      } catch {
        return { status: 'unavailable' };
      }
      if (raw === null) {
        return { status: 'empty' };
      }
      try {
        return { status: 'loaded', ...decode(raw) };
      } catch (error) {
        return reset(
          raw,
          error instanceof UnsupportedVersionError ? 'unsupported-version' : 'corrupt',
        );
      }
    },

    clear() {
      try {
        storage.removeItem(GAME_STORAGE_KEY);
        return true;
      } catch {
        return false;
      }
    },
  };
}
