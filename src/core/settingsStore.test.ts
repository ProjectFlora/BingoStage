import { describe, expect, it } from 'vitest';
import { createGameState, DEFAULT_SETTINGS, type GameSettings } from './gameState';
import { GAME_STORAGE_KEY, type KeyValueStorage } from './gameStore';
import {
  createSettingsStore,
  SETTINGS_SCHEMA_VERSION,
  SETTINGS_STORAGE_KEY,
} from './settingsStore';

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

const envelope = (fields: Record<string, unknown>) => JSON.stringify(fields);

/** Settings that differ from the defaults in every field, so a round trip is unambiguous. */
const CUSTOM_SETTINGS: GameSettings = {
  effectMode: 'random',
  fixedEffect: 'slot',
  enabledEffects: ['slot', 'roulette'],
  milestoneInterval: 10,
  milestoneEffect: 'kusudama',
  reachMode: 'highlight',
  reachEffect: 'fireworks',
  minSpinMs: 3500,
  volume: 0.4,
  muted: true,
  // A raffle pool (#38): 10–59 without column labels.
  poolMin: 10,
  poolMax: 59,
  columnLabels: false,
  boardTextSize: 'large',
};

describe('createSettingsStore', () => {
  it('saves and loads the settings back', () => {
    const store = createSettingsStore({ storage: memoryStorage() });
    expect(store.save(CUSTOM_SETTINGS)).toEqual({ ok: true });
    expect(store.load()).toEqual({ status: 'loaded', settings: CUSTOM_SETTINGS });
  });

  it('loads nothing from an empty store', () => {
    const store = createSettingsStore({ storage: memoryStorage() });
    expect(store.load()).toEqual({ status: 'empty' });
  });

  it('stores under its own key, separate from the game', () => {
    const storage = memoryStorage();
    const store = createSettingsStore({ storage });
    store.save(CUSTOM_SETTINGS);
    expect(SETTINGS_STORAGE_KEY).not.toBe(GAME_STORAGE_KEY);
    expect(storage.data.has(SETTINGS_STORAGE_KEY)).toBe(true);
    expect(storage.data.has(GAME_STORAGE_KEY)).toBe(false);
    // The envelope records the schema version it was written with.
    expect(JSON.parse(storage.data.get(SETTINGS_STORAGE_KEY) as string).schemaVersion).toBe(
      SETTINGS_SCHEMA_VERSION,
    );
  });

  it('overwrites the previous settings on each save', () => {
    const storage = memoryStorage();
    const store = createSettingsStore({ storage });
    store.save(CUSTOM_SETTINGS);
    const quieter: GameSettings = { ...CUSTOM_SETTINGS, volume: 0.1 };
    store.save(quieter);
    expect(store.load()).toEqual({ status: 'loaded', settings: quieter });
  });
});

describe('settings survive a new game', () => {
  it('a new game seeded from the stored settings keeps them', () => {
    const store = createSettingsStore({ storage: memoryStorage() });
    store.save(CUSTOM_SETTINGS);

    // "Start new game": load the stored settings and seed a fresh game with them.
    const loaded = store.load();
    if (loaded.status !== 'loaded') {
      throw new Error('expected the settings to load');
    }
    expect(createGameState({ settings: loaded.settings }).settings).toEqual(CUSTOM_SETTINGS);
  });

  it('clearing the saved game leaves the settings in place', () => {
    const storage = memoryStorage({ [GAME_STORAGE_KEY]: envelope({ schemaVersion: 1 }) });
    const store = createSettingsStore({ storage });
    store.save(CUSTOM_SETTINGS);
    storage.removeItem(GAME_STORAGE_KEY); // "Start new game" removes the saved game
    expect(store.load()).toEqual({ status: 'loaded', settings: CUSTOM_SETTINGS });
    expect(storage.data.has(SETTINGS_STORAGE_KEY)).toBe(true);
  });
});

describe('reset to defaults', () => {
  it('clear removes the stored settings and the next game starts from the defaults', () => {
    const storage = memoryStorage();
    const store = createSettingsStore({ storage });
    store.save(CUSTOM_SETTINGS);
    expect(store.clear()).toBe(true);
    expect(store.load()).toEqual({ status: 'empty' });
    expect(storage.data.has(SETTINGS_STORAGE_KEY)).toBe(false);
    // With nothing stored, a new game uses the defaults.
    expect(createGameState().settings).toEqual(DEFAULT_SETTINGS);
  });

  it('clear on an empty store succeeds', () => {
    const store = createSettingsStore({ storage: memoryStorage() });
    expect(store.clear()).toBe(true);
  });
});

describe('corrupt and unsupported data', () => {
  const cases: ReadonlyArray<readonly [string, string]> = [
    ['broken JSON', '{not json'],
    ['a non-object envelope', '[1,2,3]'],
    ['a missing schemaVersion', envelope({ settings: DEFAULT_SETTINGS })],
    [
      'a future schemaVersion',
      envelope({ schemaVersion: SETTINGS_SCHEMA_VERSION + 1, settings: DEFAULT_SETTINGS }),
    ],
    ['an invalid schemaVersion', envelope({ schemaVersion: 'one', settings: DEFAULT_SETTINGS })],
    ['missing settings', envelope({ schemaVersion: SETTINGS_SCHEMA_VERSION })],
    [
      'invalid settings',
      envelope({
        schemaVersion: SETTINGS_SCHEMA_VERSION,
        settings: { ...DEFAULT_SETTINGS, volume: 2 },
      }),
    ],
  ];

  it.each(cases)('reports %s as corrupt and removes it', (_name, raw) => {
    const storage = memoryStorage({ [SETTINGS_STORAGE_KEY]: raw });
    const store = createSettingsStore({ storage });
    expect(store.load()).toEqual({ status: 'corrupt' });
    expect(storage.data.has(SETTINGS_STORAGE_KEY)).toBe(false);
  });

  it('a load after a corrupt one starts clean', () => {
    const storage = memoryStorage({ [SETTINGS_STORAGE_KEY]: '{oops' });
    const store = createSettingsStore({ storage });
    expect(store.load()).toEqual({ status: 'corrupt' });
    expect(store.load()).toEqual({ status: 'empty' });
  });

  it('drops unknown settings fields on load', () => {
    const storage = memoryStorage({
      [SETTINGS_STORAGE_KEY]: envelope({
        schemaVersion: SETTINGS_SCHEMA_VERSION,
        settings: { ...DEFAULT_SETTINGS, extra: 1 },
      }),
    });
    const store = createSettingsStore({ storage });
    expect(store.load()).toEqual({ status: 'loaded', settings: DEFAULT_SETTINGS });
  });

  it('loads settings saved before reachMode existed, with the default mode', () => {
    const legacy: Record<string, unknown> = { ...DEFAULT_SETTINGS };
    delete legacy.reachMode;
    const storage = memoryStorage({
      [SETTINGS_STORAGE_KEY]: envelope({
        schemaVersion: SETTINGS_SCHEMA_VERSION,
        settings: legacy,
      }),
    });
    const store = createSettingsStore({ storage });
    expect(store.load()).toEqual({ status: 'loaded', settings: DEFAULT_SETTINGS });
  });

  it('loads settings saved before the pool fields with the pool defaults (#38)', () => {
    // The settings of an older version: every field but the pool ones (#38) added later.
    const legacy: Record<string, unknown> = { ...DEFAULT_SETTINGS };
    delete legacy.poolMin;
    delete legacy.poolMax;
    delete legacy.columnLabels;
    const storage = memoryStorage({
      [SETTINGS_STORAGE_KEY]: envelope({
        schemaVersion: SETTINGS_SCHEMA_VERSION,
        settings: legacy,
      }),
    });
    const store = createSettingsStore({ storage });
    // The load fills in the pool defaults: the standard bingo pool (#38).
    expect(store.load()).toEqual({
      status: 'loaded',
      settings: { ...DEFAULT_SETTINGS, poolMin: 1, poolMax: 75, columnLabels: true },
    });
  });
});

describe('storage failures', () => {
  it('save reports unavailable when the write throws', () => {
    const store = createSettingsStore({ storage: memoryStorage({}, ['setItem']) });
    expect(store.save(CUSTOM_SETTINGS)).toEqual({ ok: false, reason: 'unavailable' });
  });

  it('load reports unavailable when the read throws', () => {
    const store = createSettingsStore({ storage: memoryStorage({}, ['getItem']) });
    expect(store.load()).toEqual({ status: 'unavailable' });
  });

  it('clear reports false when the removal throws', () => {
    const store = createSettingsStore({ storage: memoryStorage({}, ['removeItem']) });
    expect(store.clear()).toBe(false);
  });

  it('leaves the data in place when a corrupt load cannot remove it', () => {
    const storage = memoryStorage({ [SETTINGS_STORAGE_KEY]: '{oops' }, ['removeItem']);
    const store = createSettingsStore({ storage });
    expect(store.load()).toEqual({ status: 'corrupt' });
    expect(storage.data.get(SETTINGS_STORAGE_KEY)).toBe('{oops');
  });
});
