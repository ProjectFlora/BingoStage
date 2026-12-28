import { afterEach, describe, expect, it, vi } from 'vitest';
import { createGameState, type GameSettings, type GameState, setDisplayMode } from '../core';
import { en } from '../i18n/messages/en';
import { boardColorProperties } from './boardColors';
import type { SessionServices } from './session';
import { mountSingleView } from './singleView';

/**
 * Just enough of a DOM for the single-screen view: a tree of nodes with the attributes, text,
 * styles, classes, and event listeners the view writes, plus stubbed `document`, `window`, and
 * `ResizeObserver` globals. The tests run without a browser DOM, as the projection layout tests do.
 * The CSS that shows the board in the `board` display mode is checked with screenshots instead
 * (#76), because a DOM-less harness cannot lay out.
 */
class FakeElement {
  readonly children: FakeElement[] = [];
  parent: FakeElement | null = null;
  className = '';
  id = '';
  hidden = false;
  textContent = '';
  readonly dataset: Record<string, string> = {};
  readonly attributes = new Map<string, string>();
  readonly style = {
    properties: new Map<string, string>(),
    setProperty(name: string, value: string): void {
      this.properties.set(name, value);
    },
    removeProperty(name: string): void {
      this.properties.delete(name);
    },
  };
  readonly classes = new Set<string>();
  readonly classList = {
    add: (...names: string[]): void => {
      for (const name of names) {
        this.classes.add(name);
      }
    },
    remove: (...names: string[]): void => {
      for (const name of names) {
        this.classes.delete(name);
      }
    },
    contains: (name: string): boolean => this.classes.has(name),
  };
  readonly listeners = new Map<string, Array<(event: never) => void>>();
  readonly clientWidth = 0;
  readonly clientHeight = 0;
  readonly scrollWidth = 0;
  readonly scrollHeight = 0;
  type = '';
  disabled = false;

  constructor(readonly tag: string) {}

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
  }

  append(...nodes: FakeElement[]): void {
    for (const node of nodes) {
      node.parent = this;
      this.children.push(node);
    }
  }

  replaceChildren(...nodes: FakeElement[]): void {
    this.children.length = 0;
    this.append(...nodes);
  }

  addEventListener(type: string, listener: (event: never) => void): void {
    const list = this.listeners.get(type) ?? [];
    list.push(listener);
    this.listeners.set(type, list);
  }

  removeEventListener(type: string, listener: (event: never) => void): void {
    const list = this.listeners.get(type) ?? [];
    this.listeners.set(
      type,
      list.filter((registered) => registered !== listener),
    );
  }

  dispatch(type: string, event: unknown): void {
    for (const listener of this.listeners.get(type) ?? []) {
      (listener as (event: unknown) => void)(event);
    }
  }

  contains(node: unknown): boolean {
    for (const descendant of this.walk()) {
      if (descendant === node) {
        return true;
      }
    }
    return false;
  }

  /** This node and every node below it, depth first. */
  *walk(): Generator<FakeElement> {
    yield this;
    for (const child of this.children) {
      yield* child.walk();
    }
  }
}

interface Harness {
  readonly root: FakeElement;
  /** Every state handed to the store, in order. */
  readonly saved: GameState[];
  /** Every settings record handed to the settings store, in order. */
  readonly savedSettings: GameSettings[];
  /** Presses a key on the window, as `keydown` from the browser. */
  pressKey(code: string): void;
  /** The toolbar button that switches the display mode, found by its label. */
  displayButton(): FakeElement | undefined;
  /** Clicks that button. */
  clickDisplayButton(): void;
  /** The display mode label of the projection layout. */
  displayModeLabel(): FakeElement | undefined;
}

function setup(state?: GameState): Harness {
  vi.stubGlobal('document', {
    title: '',
    activeElement: null,
    createElement: (tag: string) => new FakeElement(tag),
    createTextNode: (text: string) =>
      Object.assign(new FakeElement('#text'), { textContent: text }),
    addEventListener: () => {},
    removeEventListener: () => {},
  });
  const keydownListeners: Array<(event: KeyboardEvent) => void> = [];
  vi.stubGlobal('window', {
    addEventListener: (type: string, listener: (event: KeyboardEvent) => void) => {
      if (type === 'keydown') {
        keydownListeners.push(listener);
      }
    },
    removeEventListener: () => {},
    // The toolbar auto-hide and the effect stage schedule timers; the tests never wait for one.
    setTimeout: () => 0,
    clearTimeout: () => {},
    matchMedia: () => ({ matches: false }),
  });
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe(): void {}
      disconnect(): void {}
    },
  );

  const saved: GameState[] = [];
  const savedSettings: GameSettings[] = [];
  const services: SessionServices = {
    store: {
      save: (next: GameState) => {
        saved.push(next);
        return { ok: true, savedAt: 0 };
      },
      load: () => ({ status: 'empty' }),
      clear: () => true,
    },
    settingsStore: {
      save: (settings: GameSettings) => {
        savedSettings.push(settings);
        return { ok: true };
      },
      load: () => ({ status: 'empty' }),
      clear: () => true,
    },
    sound: {
      preload: () => Promise.resolve(),
      unlock: () => Promise.resolve(),
      isUnlocked: () => true,
      play: () => {},
      loop: () => () => {},
      stopAll: () => {},
      setVolume: () => {},
      setMuted: () => {},
    },
    locale: 'en',
  };

  const root = new FakeElement('div');
  mountSingleView(root as unknown as HTMLElement, en, services, state);

  const displayButton = (): FakeElement | undefined =>
    [...root.walk()].find(
      (node) =>
        node.className === 'single-toolbar-button' &&
        (node.textContent === en.showBoard || node.textContent === en.showEffect),
    );

  return {
    root,
    saved,
    savedSettings,
    pressKey: (code: string) => {
      const event = {
        code,
        key: '',
        repeat: false,
        ctrlKey: false,
        metaKey: false,
        altKey: false,
        target: new FakeElement('body'),
        preventDefault: () => {},
      };
      for (const listener of keydownListeners) {
        listener(event as unknown as KeyboardEvent);
      }
    },
    displayButton,
    clickDisplayButton: () => {
      displayButton()?.dispatch('click', {});
    },
    displayModeLabel: () =>
      [...root.walk()].find((node) => node.className === 'projection-display-mode'),
  };
}

describe('mountSingleView display mode (#76)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('shows the board of a game saved in board mode', () => {
    const { root, displayButton, displayModeLabel } = setup(
      setDisplayMode(createGameState(), 'board'),
    );
    expect(root.dataset.displayMode).toBe('board');
    expect(displayModeLabel()?.textContent).toBe(en.projectionDisplayMode.board);
    expect(displayButton()?.textContent).toBe(en.showEffect);
  });

  it('starts a new game in the effect view', () => {
    const { root, displayButton, displayModeLabel } = setup();
    expect(root.dataset.displayMode).toBe('effect');
    expect(displayModeLabel()?.textContent).toBe(en.projectionDisplayMode.effect);
    expect(displayButton()?.textContent).toBe(en.showBoard);
  });

  it('sets the board state colors the stylesheet reads, as the projection window does', () => {
    const { root } = setup();
    for (const [name, value] of boardColorProperties()) {
      expect(root.style.properties.get(name)).toBe(value);
    }
  });

  it('switches the view, the label, and the saved mode with B, both ways', () => {
    const { root, saved, pressKey, displayButton, displayModeLabel } = setup();

    pressKey('KeyB');
    expect(root.dataset.displayMode).toBe('board');
    expect(displayModeLabel()?.textContent).toBe(en.projectionDisplayMode.board);
    expect(displayButton()?.textContent).toBe(en.showEffect);
    expect(saved.at(-1)?.displayMode).toBe('board');

    pressKey('KeyB');
    expect(root.dataset.displayMode).toBe('effect');
    expect(displayModeLabel()?.textContent).toBe(en.projectionDisplayMode.effect);
    expect(displayButton()?.textContent).toBe(en.showBoard);
    expect(saved.at(-1)?.displayMode).toBe('effect');
  });

  it('switches the view with the toolbar button, both ways', () => {
    const { root, saved, clickDisplayButton, displayModeLabel } = setup(
      setDisplayMode(createGameState(), 'board'),
    );

    clickDisplayButton();
    expect(root.dataset.displayMode).toBe('effect');
    expect(displayModeLabel()?.textContent).toBe(en.projectionDisplayMode.effect);
    expect(saved.at(-1)?.displayMode).toBe('effect');

    clickDisplayButton();
    expect(root.dataset.displayMode).toBe('board');
    expect(displayModeLabel()?.textContent).toBe(en.projectionDisplayMode.board);
    expect(saved.at(-1)?.displayMode).toBe('board');
  });
});

describe('mountSingleView settings (#95)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('saves the settings when M toggles mute, and only then', () => {
    const { savedSettings, pressKey } = setup();

    pressKey('KeyB');
    expect(savedSettings).toEqual([]);

    pressKey('KeyM');
    pressKey('KeyM');
    expect(savedSettings.map((settings) => settings.muted)).toEqual([true, false]);
  });
});
