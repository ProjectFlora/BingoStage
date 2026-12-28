import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createGameState,
  createGameStore,
  createSettingsStore,
  type GameState,
  type KeyValueStorage,
  SETTINGS_STORAGE_KEY,
} from '../core';
import { en } from '../i18n/messages/en';
import { mountOperatorView } from './operatorView';
import { saveGame, saveSettings, type SessionServices } from './session';
import { mountSingleView } from './singleView';
import { mountStartupFlow } from './startupView';

// The views need a real browser; these tests check what the startup flow hands them.
vi.mock('./operatorView', () => ({ mountOperatorView: vi.fn() }));
vi.mock('./singleView', () => ({ mountSingleView: vi.fn() }));
vi.mock('./soundManager', () => ({
  browserSoundDeps: () => ({}),
  createSoundManager: () => ({ preload: () => Promise.resolve(), unlock: () => Promise.resolve() }),
}));

/** Just enough of an element for the startup screen: children, text, and click listeners. */
class FakeElement {
  children: FakeElement[] = [];
  className = '';
  type = '';
  textContent = '';
  readonly classList = { add: () => {}, remove: () => {} };
  private readonly clicks: Array<() => void> = [];

  setAttribute(): void {}

  append(...nodes: FakeElement[]): void {
    this.children.push(...nodes);
  }

  replaceChildren(...nodes: FakeElement[]): void {
    this.children = nodes;
  }

  addEventListener(_type: string, listener: () => void): void {
    this.clicks.push(listener);
  }

  click(): void {
    for (const listener of this.clicks) {
      listener();
    }
  }

  find(text: string): FakeElement | undefined {
    if (this.textContent === text) {
      return this;
    }
    for (const child of this.children) {
      const found = child.find(text);
      if (found !== undefined) {
        return found;
      }
    }
    return undefined;
  }
}

function memoryStorage(): KeyValueStorage {
  const data = new Map<string, string>();
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value);
    },
    removeItem: (key) => {
      data.delete(key);
    },
  };
}

/** Opens the startup screen over `storage` and clicks the button labeled `label`. */
function start(storage: KeyValueStorage | null, label: string): void {
  vi.stubGlobal('localStorage', storage);
  vi.stubGlobal('document', {
    createElement: () => new FakeElement(),
    documentElement: { requestFullscreen: () => Promise.resolve() },
  });
  const root = new FakeElement();
  mountStartupFlow(root as unknown as HTMLElement, en, 'en');
  const button = root.find(label);
  if (button === undefined) {
    throw new Error(`no "${label}" button`);
  }
  button.click();
}

/** The services and the state the operator view was mounted with. */
function operatorSession(): { services: SessionServices; state: GameState | undefined } {
  const call = vi.mocked(mountOperatorView).mock.calls[0];
  if (call === undefined) {
    throw new Error('the operator view was not mounted');
  }
  return { services: call[2], state: call[3]?.state };
}

const settings = { ...createGameState().settings, volume: 0.3, minSpinMs: 5000 };

describe('mountStartupFlow settings (#95)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('keeps the settings on "Start new" and discards the saved game', () => {
    const storage = memoryStorage();
    const games = createGameStore({ storage, now: () => 0 });
    games.save(createGameState());
    createSettingsStore({ storage }).save(settings);

    start(storage, en.startupStartNew);
    expect(operatorSession().state).toEqual(createGameState({ settings }));
    expect(games.load()).toEqual({ status: 'empty' });
  });

  it('saves the settings of a game without stored settings before "Start new" discards it', () => {
    const storage = memoryStorage();
    const games = createGameStore({ storage, now: () => 0 });
    games.save(createGameState({ settings }));
    const settingsWhenDiscarded: unknown[] = [];
    const recording: KeyValueStorage = {
      ...storage,
      removeItem: (key) => {
        settingsWhenDiscarded.push(createSettingsStore({ storage }).load());
        storage.removeItem(key);
      },
    };

    start(recording, en.startupStartNew);
    expect(operatorSession().state).toEqual(createGameState({ settings }));
    expect(settingsWhenDiscarded).toEqual([{ status: 'loaded', settings }]);
    expect(games.load()).toEqual({ status: 'empty' });

    // The app is reloaded before anything else is saved.
    vi.clearAllMocks();
    start(storage, en.startupStart);
    expect(operatorSession().state).toEqual(createGameState({ settings }));
  });

  it('keeps the settings when their first write fails and the app reloads at once', () => {
    const storage = memoryStorage();
    const games = createGameStore({ storage, now: () => 0 });
    games.save(createGameState({ settings }));
    let writes = 0;
    const fullAtFirst: KeyValueStorage = {
      ...storage,
      setItem: (key, value) => {
        writes += 1;
        if (writes === 1) {
          throw new Error('the storage is full');
        }
        storage.setItem(key, value);
      },
    };

    start(fullAtFirst, en.startupStartNew);
    expect(operatorSession().state).toEqual(createGameState({ settings }));
    expect(games.load()).toEqual({ status: 'empty' });

    vi.clearAllMocks();
    start(storage, en.startupStart);
    expect(operatorSession().state).toEqual(createGameState({ settings }));
  });

  it('starts the new game when it replaced the old one but cannot be removed afterwards', () => {
    const storage = memoryStorage();
    const games = createGameStore({ storage, now: () => 0 });
    games.save({ ...createGameState({ settings }), reachReserved: true });
    let writes = 0;
    const failing: KeyValueStorage = {
      ...storage,
      setItem: (key, value) => {
        writes += 1;
        if (writes === 1) {
          throw new Error('the storage is full');
        }
        storage.setItem(key, value);
      },
      removeItem: () => {
        throw new Error('the storage rejects removals');
      },
    };

    start(failing, en.startupStartNew);
    expect(operatorSession().state).toEqual(createGameState({ settings }));
    // A reload reads the new game, not the old one, and the settings.
    expect(games.load()).toMatchObject({ status: 'loaded', state: createGameState({ settings }) });
    expect(createSettingsStore({ storage }).load()).toEqual({ status: 'loaded', settings });
  });

  it('keeps the settings in the new game when the settings store rejects every write', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const storage = memoryStorage();
    const games = createGameStore({ storage, now: () => 0 });
    games.save({ ...createGameState({ settings }), reachReserved: true });
    const noSettings: KeyValueStorage = {
      ...storage,
      setItem: (key, value) => {
        if (key === SETTINGS_STORAGE_KEY) {
          throw new Error('the storage is full');
        }
        storage.setItem(key, value);
      },
    };

    start(noSettings, en.startupStartNew);
    // The old game is gone; the new one stands in for it, with the settings.
    expect(games.load()).toMatchObject({ status: 'loaded', state: createGameState({ settings }) });

    vi.clearAllMocks();
    start(storage, en.startupStartNew);
    expect(operatorSession().state).toEqual(createGameState({ settings }));
  });

  it('still starts a new game, and keeps the old save, when the storage rejects every write', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const storage = memoryStorage();
    const games = createGameStore({ storage, now: () => 0 });
    games.save(createGameState({ settings }));
    const full: KeyValueStorage = {
      ...storage,
      setItem: () => {
        throw new Error('the storage is full');
      },
    };

    start(full, en.startupStartNew);
    expect(operatorSession().state).toEqual(createGameState({ settings }));
    expect(warn).toHaveBeenCalledOnce();
    // The old save holds the only copy of the settings, so the next start still finds them.
    expect(games.load()).toMatchObject({ status: 'loaded', state: { settings } });
  });

  it('discards the saved game when the settings are already stored, even if writes fail', () => {
    const storage = memoryStorage();
    const games = createGameStore({ storage, now: () => 0 });
    games.save(createGameState());
    createSettingsStore({ storage }).save(settings);
    const full: KeyValueStorage = {
      ...storage,
      setItem: () => {
        throw new Error('the storage is full');
      },
    };

    start(full, en.startupStartNew);
    expect(games.load()).toEqual({ status: 'empty' });
    expect(createSettingsStore({ storage }).load()).toEqual({ status: 'loaded', settings });
  });

  it('keeps the settings on "Start" without a saved game', () => {
    const storage = memoryStorage();
    createSettingsStore({ storage }).save(settings);

    start(storage, en.startupStart);
    expect(operatorSession().state).toEqual(createGameState({ settings }));
  });

  it('keeps the settings in single-screen mode', () => {
    const storage = memoryStorage();
    createSettingsStore({ storage }).save(settings);

    start(storage, en.startupStartSingle);
    expect(vi.mocked(mountSingleView).mock.calls[0]?.[3]).toEqual(createGameState({ settings }));
  });

  it('hands the view a settings store that the next startup reads', () => {
    const storage = memoryStorage();
    start(storage, en.startupStart);
    operatorSession().services.settingsStore?.save(settings);

    vi.clearAllMocks();
    start(storage, en.startupStart);
    expect(operatorSession().state?.settings).toEqual(settings);
  });

  it('keeps a settings change that only the game could store, after a reload and "Start new"', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const storage = memoryStorage();
    createSettingsStore({ storage }).save(createGameState().settings);
    const noSettings: KeyValueStorage = {
      ...storage,
      setItem: (key, value) => {
        if (key === SETTINGS_STORAGE_KEY) {
          throw new Error('the storage is full');
        }
        storage.setItem(key, value);
      },
    };
    start(noSettings, en.startupStart);
    // What both views do on a settings change.
    const { services } = operatorSession();
    saveSettings(services, settings);
    expect(saveGame(services, createGameState({ settings }))).toBe(true);

    vi.clearAllMocks();
    start(storage, en.startupStartNew);
    expect(operatorSession().state).toEqual(createGameState({ settings }));
    expect(createSettingsStore({ storage }).load()).toEqual({ status: 'loaded', settings });
  });

  it('starts with the defaults when the browser storage is unavailable', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    start(null, en.startupStart);
    expect(operatorSession().state).toEqual(createGameState());
    expect(operatorSession().services.settingsStore).toBeNull();
  });
});
