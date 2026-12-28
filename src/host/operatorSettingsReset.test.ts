import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createGameState,
  createGameStore,
  createSettingsStore,
  DEFAULT_SETTINGS,
  type GameState,
  type KeyValueStorage,
  recordDraw,
} from '../core';
import { en } from '../i18n/messages/en';
import { mountOperatorView } from './operatorView';
import type { SessionServices } from './session';

/** Just enough of an element to mount the operator view and use its buttons and dialogs. */
class FakeElement {
  children: FakeElement[] = [];
  className = '';
  textContent = '';
  hidden = false;
  disabled = false;
  value = '';
  open = false;
  readonly contentWindow = null;
  readonly dataset: Record<string, string> = {};
  readonly classList = { add: () => {}, remove: () => {} };
  readonly style = { setProperty: () => {} };
  private readonly clicks: Array<() => void> = [];

  constructor(readonly tag: string) {}

  setAttribute(): void {}

  focus(): void {}

  append(...nodes: FakeElement[]): void {
    this.children.push(...nodes);
  }

  replaceChildren(...nodes: FakeElement[]): void {
    this.children = nodes;
  }

  querySelector(tag: string): FakeElement | null {
    return this.all().find((node) => node !== this && node.tag === tag) ?? null;
  }

  addEventListener(type: string, listener: () => void): void {
    if (type === 'click') {
      this.clicks.push(listener);
    }
  }

  showModal(): void {
    this.open = true;
  }

  close(): void {
    this.open = false;
  }

  click(): void {
    for (const listener of this.clicks) {
      listener();
    }
  }

  /** This element and every element below it. */
  all(): FakeElement[] {
    return [this, ...this.children.flatMap((child) => child.all())];
  }

  button(text: string): FakeElement {
    const found = this.all().find((node) => node.tag === 'button' && node.textContent === text);
    if (found === undefined) {
      throw new Error(`no "${text}" button`);
    }
    return found;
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

const settings = { ...DEFAULT_SETTINGS, volume: 0.3, minSpinMs: 5000 };

describe('resetting the settings in the operator window (#95)', () => {
  let storage: KeyValueStorage;
  let state: GameState;
  let root: FakeElement;
  let dialog: FakeElement;
  const setVolume = vi.fn();

  const savedSettings = () => createSettingsStore({ storage }).load();
  const savedGame = () => createGameStore({ storage, now: () => 0 }).load();

  beforeEach(() => {
    setVolume.mockClear();
    vi.stubGlobal('document', {
      title: '',
      activeElement: null,
      createElement: (tag: string) => new FakeElement(tag),
      addEventListener: () => {},
      querySelectorAll: () => [],
    });
    vi.stubGlobal('window', {
      location: { origin: 'https://example.test', href: 'https://example.test/' },
      addEventListener: () => {},
      removeEventListener: () => {},
      setInterval: () => 1,
      clearInterval: () => {},
      setTimeout: () => 1,
      clearTimeout: () => {},
    });
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe(): void {}
        disconnect(): void {}
      },
    );

    storage = memoryStorage();
    state = recordDraw(createGameState({ settings }), {
      number: 7,
      label: 'B',
      timestamp: 0,
      effect: settings.fixedEffect,
      reason: 'normal',
    });
    const services: SessionServices = {
      store: createGameStore({ storage, now: () => 0 }),
      settingsStore: createSettingsStore({ storage }),
      sound: {
        preload: () => Promise.resolve(),
        unlock: () => Promise.resolve(),
        isUnlocked: () => true,
        play: () => {},
        loop: () => () => {},
        stopAll: () => {},
        setVolume,
        setMuted: () => {},
      },
      locale: 'en',
    };
    services.store?.save(state);
    services.settingsStore?.save(settings);

    root = new FakeElement('div');
    mountOperatorView(root as unknown as HTMLElement, en, services, { state });
    root.button(en.settingsReset).click();
    const opened = root.all().find((node) => node.tag === 'dialog' && node.open);
    if (opened === undefined) {
      throw new Error('the reset button opened no confirmation');
    }
    dialog = opened;
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('asks first, and changes nothing until it is confirmed', () => {
    expect(dialog.all().map((node) => node.textContent)).toContain(en.settingsResetConfirm);
    expect(savedSettings()).toEqual({ status: 'loaded', settings });
    expect(savedGame()).toMatchObject({ status: 'loaded', state });
  });

  it('keeps the settings on Cancel', () => {
    dialog.button(en.cancel).click();
    expect(dialog.open).toBe(false);
    expect(savedSettings()).toEqual({ status: 'loaded', settings });
    expect(savedGame()).toMatchObject({ status: 'loaded', state });
    expect(setVolume).not.toHaveBeenCalledWith(DEFAULT_SETTINGS.volume);
  });

  it('resets the saved settings on confirm and keeps the drawn numbers', () => {
    dialog.button(en.settingsResetConfirmYes).click();
    expect(dialog.open).toBe(false);
    expect(setVolume).toHaveBeenLastCalledWith(DEFAULT_SETTINGS.volume);
    // What a reload reads: the defaults, for a new game and for the resumed one.
    expect(savedSettings()).toEqual({ status: 'loaded', settings: DEFAULT_SETTINGS });
    expect(savedGame()).toMatchObject({
      status: 'loaded',
      state: { history: state.history, settings: DEFAULT_SETTINGS },
    });
  });
});
