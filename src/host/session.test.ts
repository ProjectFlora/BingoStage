import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, type SettingsStore } from '../core';
import { saveSettings, type SessionServices } from './session';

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
