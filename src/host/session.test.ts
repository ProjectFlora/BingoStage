import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createGameState,
  createGameStore,
  createSettingsStore,
  DEFAULT_SETTINGS,
  GAME_STORAGE_KEY,
  type KeyValueStorage,
  SETTINGS_STORAGE_KEY,
  type SettingsStore,
} from '../core';
import { saveGame, saveSettings, type SessionServices } from './session';

function servicesWith(settingsStore: SettingsStore | null): SessionServices {
  // `saveSettings` only uses the settings store.
  return { settingsStore } as SessionServices;
}

function storeWith(save: SettingsStore['save']): SettingsStore {
  return { save, load: () => ({ status: 'empty' }), clear: () => true };
}

describe('saveSettings (#95)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('saves the settings to the settings store', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const save = vi.fn<SettingsStore['save']>(() => ({ ok: true }));
    saveSettings(servicesWith(storeWith(save)), DEFAULT_SETTINGS);
    expect(save).toHaveBeenCalledExactlyOnceWith(DEFAULT_SETTINGS);
    expect(warn).not.toHaveBeenCalled();
  });

  it('logs a failed save and goes on', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    saveSettings(
      servicesWith(storeWith(() => ({ ok: false, reason: 'unavailable' }))),
      DEFAULT_SETTINGS,
    );
    expect(warn).toHaveBeenCalledOnce();
  });

  it('does nothing without storage, which the startup flow has already logged', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    saveSettings(servicesWith(null), DEFAULT_SETTINGS);
    expect(warn).not.toHaveBeenCalled();
  });
});

describe('saveGame after a failed settings save (#95)', () => {
  const older = { ...DEFAULT_SETTINGS, volume: 0.8 };
  const newer = { ...DEFAULT_SETTINGS, volume: 0.3 };
  /** The keys whose writes fail. */
  const full = new Set<string>();
  let services: SessionServices;

  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    full.clear();
    const data = new Map<string, string>();
    const storage: KeyValueStorage = {
      getItem: (key) => data.get(key) ?? null,
      setItem: (key, value) => {
        if (full.has(key)) {
          throw new Error('the storage is full');
        }
        data.set(key, value);
      },
      removeItem: (key) => {
        data.delete(key);
      },
    };
    services = {
      store: createGameStore({ storage, now: () => 0 }),
      settingsStore: createSettingsStore({ storage }),
    } as SessionServices;
    services.settingsStore?.save(older);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('removes the older settings when the newer ones are only in the game', () => {
    full.add(SETTINGS_STORAGE_KEY);
    saveSettings(services, newer);
    expect(saveGame(services, createGameState({ settings: newer }))).toBe(true);
    expect(services.settingsStore?.load()).toEqual({ status: 'empty' });
    expect(services.store?.load()).toMatchObject({ status: 'loaded', state: { settings: newer } });
  });

  it('keeps the older settings until a game with the newer ones is saved', () => {
    full.add(SETTINGS_STORAGE_KEY).add(GAME_STORAGE_KEY);
    saveSettings(services, newer);
    expect(saveGame(services, createGameState({ settings: newer }))).toBe(false);
    expect(services.settingsStore?.load()).toEqual({ status: 'loaded', settings: older });

    // Space for the game is free again by the next save, for example at the next draw.
    full.delete(GAME_STORAGE_KEY);
    expect(saveGame(services, createGameState({ settings: newer }))).toBe(true);
    expect(services.settingsStore?.load()).toEqual({ status: 'empty' });
  });

  it('saves the newer settings again once there is space', () => {
    full.add(SETTINGS_STORAGE_KEY);
    saveSettings(services, newer);
    full.clear();
    saveGame(services, createGameState({ settings: newer }));
    expect(services.settingsStore?.load()).toEqual({ status: 'loaded', settings: newer });
  });

  it('leaves newer stored settings alone when an older game is resumed', () => {
    saveSettings(services, newer);
    saveGame(services, createGameState({ settings: older }));
    expect(services.settingsStore?.load()).toEqual({ status: 'loaded', settings: newer });
  });
});
