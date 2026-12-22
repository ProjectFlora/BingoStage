import { describe, expect, it } from 'vitest';
import {
  createGameState,
  type GameState,
  recordDraw,
  setDisplayMode,
  setReachReserved,
  updateSettings,
} from './gameState';
import {
  createGameStore,
  GAME_BACKUP_KEY,
  GAME_SCHEMA_VERSION,
  GAME_STORAGE_KEY,
  type KeyValueStorage,
} from './gameStore';

const SAVED_AT = 1_766_400_000_000;

/** An in-memory storage. `fail` lists the methods that throw. */
function memoryStorage(
  initial: Record<string, string> = {},
  fail: ReadonlyArray<keyof KeyValueStorage> = [],
): KeyValueStorage & { data: Map<string, string> } {
  const data = new Map(Object.entries(initial));
  const guard = (method: keyof KeyValueStorage) => {
    if (fail.includes(method)) {
      throw new Error(`${method} failed`);
    }
  };
  return {
    data,
    getItem(key) {
      guard('getItem');
      return data.get(key) ?? null;
    },
    setItem(key, value) {
      guard('setItem');
      data.set(key, value);
    },
    removeItem(key) {
      guard('removeItem');
      data.delete(key);
    },
  };
}

/** A game in progress: draws, a reach reservation, changed settings, and the board view. */
function gameInProgress(): GameState {
  let state = createGameState({
    settings: { effectMode: 'random', enabledEffects: ['simple', 'slot'] },
  });
  state = recordDraw(state, {
    number: 7,
    label: 'B',
    timestamp: 1000,
    effect: 'simple',
    reason: 'normal',
  });
  state = setReachReserved(state, true);
  state = recordDraw(state, {
    number: 42,
    label: 'N',
    timestamp: 2000,
    effect: 'slot',
    reason: 'milestone',
  });
  state = updateSettings(state, { volume: 0.5, muted: true, milestoneInterval: 10 });
  return setDisplayMode(state, 'board');
}

const envelope = (fields: Record<string, unknown>) => JSON.stringify(fields);

describe('createGameStore', () => {
  it('rejects an invalid schema version', () => {
    for (const schemaVersion of [0, -1, 1.5, Number.NaN]) {
      expect(() =>
        createGameStore({ storage: memoryStorage(), now: () => 0, schemaVersion }),
      ).toThrow(RangeError);
    }
  });
});

describe('save and load', () => {
  it('round-trips the game state and the save time', () => {
    const storage = memoryStorage();
    const store = createGameStore({ storage, now: () => SAVED_AT });
    const state = gameInProgress();

    expect(store.save(state)).toEqual({ ok: true, savedAt: SAVED_AT });
    expect(store.load()).toEqual({ status: 'loaded', state, savedAt: SAVED_AT });
  });

  it('restores the same history and settings after a reload', () => {
    const storage = memoryStorage();
    const state = gameInProgress();
    createGameStore({ storage, now: () => SAVED_AT }).save(state);

    // A reload creates a new store on the same storage.
    const result = createGameStore({ storage, now: () => 0 }).load();

    expect(result.status).toBe('loaded');
    if (result.status === 'loaded') {
      expect(result.state.history).toEqual(state.history);
      expect(result.state.settings).toEqual(state.settings);
      expect(result.state).toEqual(state);
    }
  });

  it('writes the documented format under the game key', () => {
    const storage = memoryStorage();
    const state = gameInProgress();
    createGameStore({ storage, now: () => SAVED_AT }).save(state);

    const raw = storage.data.get(GAME_STORAGE_KEY);
    expect(raw).toBeDefined();
    expect(JSON.parse(raw as string)).toEqual({ schemaVersion: 1, savedAt: SAVED_AT, state });
    expect(GAME_SCHEMA_VERSION).toBe(1);
    expect(GAME_STORAGE_KEY).toBe('bingostage.game');
    expect(GAME_BACKUP_KEY).toBe('bingostage.game.backup');
  });

  it('overwrites the previous save', () => {
    const storage = memoryStorage();
    let time = 1;
    const store = createGameStore({ storage, now: () => time });
    store.save(createGameState());
    time = 2;
    const state = gameInProgress();
    store.save(state);

    expect(store.load()).toEqual({ status: 'loaded', state, savedAt: 2 });
  });

  it('reports empty storage', () => {
    expect(createGameStore({ storage: memoryStorage(), now: () => 0 }).load()).toEqual({
      status: 'empty',
    });
  });
});

describe('unreadable data', () => {
  function loadRaw(raw: string) {
    const storage = memoryStorage({ [GAME_STORAGE_KEY]: raw });
    const store = createGameStore({ storage, now: () => 0 });
    return { storage, store, result: store.load() };
  }

  it('backs up corrupt JSON and starts fresh', () => {
    const raw = '{"schemaVersion":1,"savedAt":';
    const { storage, store, result } = loadRaw(raw);

    expect(result).toEqual({ status: 'reset', reason: 'corrupt', backedUp: true });
    expect(storage.data.get(GAME_BACKUP_KEY)).toBe(raw);
    expect(storage.data.has(GAME_STORAGE_KEY)).toBe(false);
    expect(store.load()).toEqual({ status: 'empty' });
  });

  it.each([
    ['a non-object', '[1, 2]'],
    ['null', 'null'],
    ['a missing schemaVersion', envelope({ savedAt: 0, state: createGameState() })],
    [
      'a non-integer schemaVersion',
      envelope({ schemaVersion: 1.5, savedAt: 0, state: createGameState() }),
    ],
    ['a zero schemaVersion', envelope({ schemaVersion: 0, savedAt: 0, state: createGameState() })],
    [
      'a string schemaVersion',
      envelope({ schemaVersion: '1', savedAt: 0, state: createGameState() }),
    ],
    ['a missing savedAt', envelope({ schemaVersion: 1, state: createGameState() })],
    ['a negative savedAt', envelope({ schemaVersion: 1, savedAt: -1, state: createGameState() })],
    ['a missing state', envelope({ schemaVersion: 1, savedAt: 0 })],
    [
      'a state with a duplicate number',
      envelope({
        schemaVersion: 1,
        savedAt: 0,
        state: {
          ...createGameState(),
          history: [
            { number: 7, label: 'B', round: 1, timestamp: 0, effect: 'simple', reason: 'normal' },
            { number: 7, label: 'B', round: 2, timestamp: 0, effect: 'simple', reason: 'normal' },
          ],
        },
      }),
    ],
  ])('treats %s as corrupt', (_name, raw) => {
    const { storage, result } = loadRaw(raw);

    expect(result).toEqual({ status: 'reset', reason: 'corrupt', backedUp: true });
    expect(storage.data.get(GAME_BACKUP_KEY)).toBe(raw);
    expect(storage.data.has(GAME_STORAGE_KEY)).toBe(false);
  });

  it('backs up a version newer than the app supports', () => {
    const raw = envelope({ schemaVersion: GAME_SCHEMA_VERSION + 1, savedAt: 0, state: {} });
    const { storage, result } = loadRaw(raw);

    expect(result).toEqual({ status: 'reset', reason: 'unsupported-version', backedUp: true });
    expect(storage.data.get(GAME_BACKUP_KEY)).toBe(raw);
    expect(storage.data.has(GAME_STORAGE_KEY)).toBe(false);
  });

  it('replaces an older backup', () => {
    const storage = memoryStorage({ [GAME_STORAGE_KEY]: 'second', [GAME_BACKUP_KEY]: 'first' });
    createGameStore({ storage, now: () => 0 }).load();

    expect(storage.data.get(GAME_BACKUP_KEY)).toBe('second');
  });

  it('keeps the data in place when the backup cannot be written', () => {
    const storage = memoryStorage({ [GAME_STORAGE_KEY]: 'broken' }, ['setItem']);
    const result = createGameStore({ storage, now: () => 0 }).load();

    expect(result).toEqual({ status: 'reset', reason: 'corrupt', backedUp: false });
    expect(storage.data.get(GAME_STORAGE_KEY)).toBe('broken');
    expect(storage.data.has(GAME_BACKUP_KEY)).toBe(false);
  });

  it('reports the backup when the data cannot be removed', () => {
    const storage = memoryStorage({ [GAME_STORAGE_KEY]: 'broken' }, ['removeItem']);
    const result = createGameStore({ storage, now: () => 0 }).load();

    expect(result).toEqual({ status: 'reset', reason: 'corrupt', backedUp: true });
    expect(storage.data.get(GAME_BACKUP_KEY)).toBe('broken');
  });
});

describe('migrations', () => {
  /** Version 1 stored the state under `game`; version 2 is the current `GameState`. */
  const unwrap = (state: unknown) => (state as { game: unknown }).game;

  it('migrates an older version up to the current one', () => {
    const state = gameInProgress();
    const storage = memoryStorage({
      [GAME_STORAGE_KEY]: envelope({ schemaVersion: 1, savedAt: SAVED_AT, state: { game: state } }),
    });
    const store = createGameStore({
      storage,
      now: () => 0,
      schemaVersion: 2,
      migrations: { 1: unwrap },
    });

    expect(store.load()).toEqual({ status: 'loaded', state, savedAt: SAVED_AT });
  });

  it('applies the migrations in order', () => {
    const state = gameInProgress();
    const calls: number[] = [];
    const storage = memoryStorage({
      [GAME_STORAGE_KEY]: envelope({
        schemaVersion: 1,
        savedAt: 0,
        state: { game: { game: state } },
      }),
    });
    const store = createGameStore({
      storage,
      now: () => 0,
      schemaVersion: 3,
      migrations: {
        1: (s) => (calls.push(1), unwrap(s)),
        2: (s) => (calls.push(2), unwrap(s)),
      },
    });

    expect(store.load()).toMatchObject({ status: 'loaded', state });
    expect(calls).toEqual([1, 2]);
  });

  it('writes the current version after a migration', () => {
    const storage = memoryStorage();
    const store = createGameStore({
      storage,
      now: () => 0,
      schemaVersion: 2,
      migrations: { 1: unwrap },
    });
    store.save(createGameState());

    expect(JSON.parse(storage.data.get(GAME_STORAGE_KEY) as string).schemaVersion).toBe(2);
  });

  it.each([
    ['is missing', {}],
    [
      'throws',
      {
        1: () => {
          throw new Error('cannot migrate');
        },
      },
    ],
    ['yields an invalid state', { 1: () => ({ history: 'none' }) }],
    ['is not a function', { 1: 'unwrap' as unknown as () => unknown }],
  ])('treats the data as corrupt when the migration %s', (_name, migrations) => {
    const raw = envelope({ schemaVersion: 1, savedAt: 0, state: { game: createGameState() } });
    const storage = memoryStorage({ [GAME_STORAGE_KEY]: raw });
    const store = createGameStore({ storage, now: () => 0, schemaVersion: 2, migrations });

    expect(store.load()).toEqual({ status: 'reset', reason: 'corrupt', backedUp: true });
    expect(storage.data.get(GAME_BACKUP_KEY)).toBe(raw);
  });

  it('ignores inherited properties of the migration table', () => {
    const raw = envelope({ schemaVersion: 1, savedAt: 0, state: { game: createGameState() } });
    const storage = memoryStorage({ [GAME_STORAGE_KEY]: raw });
    const migrations = Object.create({ 1: unwrap }) as Record<number, (s: unknown) => unknown>;
    const store = createGameStore({ storage, now: () => 0, schemaVersion: 2, migrations });

    expect(store.load()).toMatchObject({ status: 'reset', reason: 'corrupt' });
  });
});

describe('unavailable storage', () => {
  it('reports a storage that cannot be read', () => {
    const storage = memoryStorage({}, ['getItem', 'setItem', 'removeItem']);

    expect(createGameStore({ storage, now: () => 0 }).load()).toEqual({ status: 'unavailable' });
  });

  it('reports a storage that cannot be written, such as a full one', () => {
    const storage = memoryStorage({}, ['setItem']);

    expect(createGameStore({ storage, now: () => 0 }).save(gameInProgress())).toEqual({
      ok: false,
      reason: 'unavailable',
    });
  });

  it('reports a failing clock as a failed save', () => {
    const storage = memoryStorage();
    const now = () => {
      throw new Error('no clock');
    };

    expect(createGameStore({ storage, now }).save(createGameState())).toEqual({
      ok: false,
      reason: 'unavailable',
    });
    expect(storage.data.size).toBe(0);
  });

  it.each([Number.NaN, Number.POSITIVE_INFINITY, -1])(
    'keeps the previous save when the clock returns %s',
    (savedAt) => {
      const storage = memoryStorage();
      const state = gameInProgress();
      createGameStore({ storage, now: () => SAVED_AT }).save(state);

      const result = createGameStore({ storage, now: () => savedAt }).save(createGameState());

      expect(result).toEqual({ ok: false, reason: 'unavailable' });
      expect(createGameStore({ storage, now: () => 0 }).load()).toEqual({
        status: 'loaded',
        state,
        savedAt: SAVED_AT,
      });
    },
  );
});

describe('clear', () => {
  it('removes the saved game and keeps the backup', () => {
    const storage = memoryStorage({ [GAME_BACKUP_KEY]: 'old' });
    const store = createGameStore({ storage, now: () => 0 });
    store.save(gameInProgress());

    expect(store.clear()).toBe(true);
    expect(store.load()).toEqual({ status: 'empty' });
    expect(storage.data.get(GAME_BACKUP_KEY)).toBe('old');
  });

  it('reports a storage that cannot be written', () => {
    const storage = memoryStorage({}, ['removeItem']);

    expect(createGameStore({ storage, now: () => 0 }).clear()).toBe(false);
  });
});
