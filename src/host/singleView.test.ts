import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createGameState,
  type GameSettings,
  type GameState,
  recordDraw,
  setDisplayMode,
} from '../core';
import { en } from '../i18n/messages/en';
import { boardColorProperties } from './boardColors';
import { createBoardPageControl, type BoardPageControl } from './boardPageControl';
import type { SessionServices } from './session';
import { mountSingleView } from './singleView';

// The operator view is mocked for the handoff tests (#97): its real mount needs a far larger DOM
// than this harness, and the tests only check what the single-screen mode hands over.
const { mountOperatorView, createProjectionWindowLink } = vi.hoisted(() => ({
  mountOperatorView: vi.fn(),
  createProjectionWindowLink: vi.fn(() => ({
    open: () => 'opened',
    dispose: () => {},
  })),
}));
vi.mock('./operatorView', () => ({
  createProjectionWindowLink,
  mountOperatorView,
}));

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

  removeAttribute(name: string): void {
    this.attributes.delete(name);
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
  /** Makes the saves that follow fail (`false`) or succeed (`true`) (#97). */
  setSaveOk(ok: boolean): void;
  /** The save-failure badge in the toolbar (#97). */
  saveBadge(): FakeElement | undefined;
  /** Clicks "Back to two screens" (#97). */
  clickBackButton(): void;
}

function setup(
  state?: GameState,
  options: { saveOk?: boolean; boardPage?: BoardPageControl } = {},
): Harness {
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
  // The recap's scroll loop schedules frames; the tests never tick one, so the frame never runs.
  vi.stubGlobal('requestAnimationFrame', () => 1);
  vi.stubGlobal('cancelAnimationFrame', () => {});

  const saved: GameState[] = [];
  // Whether the saves that follow fail; the tests flip it to exercise the save-failure badge (#97).
  const saveOk = { value: options.saveOk ?? true };
  const savedSettings: GameSettings[] = [];
  const services: SessionServices = {
    store: {
      save: (next: GameState) => {
        saved.push(next);
        return saveOk.value ? { ok: true, savedAt: 0 } : { ok: false, reason: 'unavailable' };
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
  mountSingleView(root as unknown as HTMLElement, en, services, state, {
    boardPage: options.boardPage,
  });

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
    setSaveOk: (ok: boolean) => {
      saveOk.value = ok;
    },
    saveBadge: () =>
      [...root.walk()].find(
        (node) => node.className === 'single-toolbar-mark single-toolbar-save-failed',
      ),
    clickBackButton: () => {
      const back = [...root.walk()].find((node) => node.textContent === en.singleBackToTwoScreens);
      back?.dispatch('click', {});
    },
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

describe('mountSingleView board page buttons (#64)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  /** A 1-2,000 game (14 pages of 150) in the board display mode. */
  const bigBoard = setDisplayMode(
    createGameState({ pool: { min: 1, max: 2_000 }, settings: { minSpinMs: 0 } }),
    'board',
  );

  const button = (root: FakeElement, text: string): FakeElement => {
    const found = [...root.walk()].find(
      (node) => node.className === 'single-toolbar-button' && node.textContent === text,
    );
    if (found === undefined) {
      throw new Error(`no "${text}" button`);
    }
    return found;
  };
  const indicator = (root: FakeElement): FakeElement | undefined =>
    [...root.walk()].find((node) => node.className === 'projection-board-page');

  it('shows the buttons only for a paged pool in the board mode', () => {
    const paged = setup(bigBoard);
    expect(button(paged.root, en.boardPrevPage).hidden).toBe(false);
    expect(button(paged.root, en.boardNextPage).hidden).toBe(false);

    const effectMode = setup(setDisplayMode(bigBoard, 'effect'));
    expect(button(effectMode.root, en.boardPrevPage).hidden).toBe(true);
    expect(button(effectMode.root, en.boardNextPage).hidden).toBe(true);

    const singlePage = setup(createGameState());
    expect(button(singlePage.root, en.boardPrevPage).hidden).toBe(true);
    expect(button(singlePage.root, en.boardNextPage).hidden).toBe(true);
  });

  it('shows the buttons when the board text size pages the pool (#118)', () => {
    // 1-150 fits one 10×15 page at the standard size, but not a 10×10 page.
    const sizeBoard = (size: 'standard' | 'large'): GameState =>
      setDisplayMode(
        createGameState({
          pool: { min: 1, max: 150 },
          settings: { minSpinMs: 0, boardTextSize: size },
        }),
        'board',
      );
    const standard = setup(sizeBoard('standard'));
    expect(button(standard.root, en.boardPrevPage).hidden).toBe(true);
    expect(button(standard.root, en.boardNextPage).hidden).toBe(true);

    const large = setup(sizeBoard('large'));
    expect(button(large.root, en.boardPrevPage).hidden).toBe(false);
    expect(button(large.root, en.boardNextPage).hidden).toBe(false);
    // The large size pages 1-150 into two pages, and the indicator counts them.
    button(large.root, en.boardNextPage).dispatch('click', {});
    expect(indicator(large.root)?.textContent).toBe(en.boardPageIndicator(2, 2));
  });

  it('steps the shown page with the buttons, clamped at both ends', () => {
    const { root } = setup(bigBoard);
    expect(indicator(root)?.textContent).toBe(en.boardPageIndicator(1, 14));

    button(root, en.boardNextPage).dispatch('click', {});
    expect(indicator(root)?.textContent).toBe(en.boardPageIndicator(2, 14));

    button(root, en.boardPrevPage).dispatch('click', {});
    button(root, en.boardPrevPage).dispatch('click', {});
    // Clamped at the first page.
    expect(indicator(root)?.textContent).toBe(en.boardPageIndicator(1, 14));
  });

  /** A page control pinned one page past the first, as the operator window hands one over. */
  const pinnedControl = (): BoardPageControl => {
    const control = createBoardPageControl();
    control.sync(bigBoard.pool, null, 'standard');
    control.step(1);
    return control;
  };

  it('shows the handed-over pinned page on mount', () => {
    const { root } = setup(bigBoard, { boardPage: pinnedControl() });
    expect(indicator(root)?.textContent).toBe(en.boardPageIndicator(2, 14));
  });

  it('hands the pinned board page to the operator screen on the mode switch', () => {
    const { root, clickBackButton } = setup(bigBoard);
    button(root, en.boardNextPage).dispatch('click', {});
    clickBackButton();

    expect(mountOperatorView).toHaveBeenCalledOnce();
    const options = mountOperatorView.mock.calls[0]?.[3] as
      { boardPage?: BoardPageControl } | undefined;
    expect(options?.boardPage?.page()).toBe(1);
  });
});

describe('mountSingleView save-failure badge (#97)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  /** Any state change saves the game, so a key press drives the save path. */
  it('shows the badge after a failed save, with its i18n text', () => {
    const { saveBadge, pressKey, setSaveOk } = setup();
    expect(saveBadge()?.hidden).toBe(true);

    setSaveOk(false);
    pressKey('KeyB');
    expect(saveBadge()?.hidden).toBe(false);
    expect(saveBadge()?.textContent).toBe(en.singleSaveFailed);
  });

  it('hides the badge again once a save succeeds', () => {
    const { saveBadge, pressKey, setSaveOk } = setup();

    setSaveOk(false);
    pressKey('KeyB');
    expect(saveBadge()?.hidden).toBe(false);

    setSaveOk(true);
    pressKey('KeyB');
    expect(saveBadge()?.hidden).toBe(true);
  });

  it('keeps the badge hidden while every save succeeds', () => {
    const { saveBadge, pressKey } = setup();
    pressKey('KeyB');
    expect(saveBadge()?.hidden).toBe(true);
  });

  /**
   * A keyboard draw or B saves without revealing the toolbar (#10), so a failed save could show its
   * badge inside the hidden toolbar and go unseen. The auto-hide timer never fires in this
   * harness, so the test hides the toolbar as the timer would, then triggers the failed save by
   * key and checks that the warning is visible.
   */
  it('reveals the hidden toolbar when a keyboard-triggered save fails', () => {
    const { root, saveBadge, pressKey, setSaveOk } = setup();
    const toolbar = [...root.walk()].find((node) => node.className === 'single-toolbar');
    expect(toolbar).toBeDefined();
    toolbar!.hidden = true;

    setSaveOk(false);
    pressKey('KeyB');

    expect(toolbar!.hidden).toBe(false);
    expect(saveBadge()?.hidden).toBe(false);
  });

  it('leaves the toolbar hidden when a keyboard-triggered save succeeds', () => {
    const { root, pressKey } = setup();
    const toolbar = [...root.walk()].find((node) => node.className === 'single-toolbar');
    expect(toolbar).toBeDefined();
    toolbar!.hidden = true;

    pressKey('KeyB');

    expect(toolbar!.hidden).toBe(true);
  });

  it('hands a failed save to the operator screen on the mode switch', () => {
    const { pressKey, setSaveOk, clickBackButton } = setup();

    setSaveOk(false);
    pressKey('KeyB');
    clickBackButton();

    expect(mountOperatorView).toHaveBeenCalledOnce();
    const options = mountOperatorView.mock.calls[0]?.[3] as { saveFailed?: boolean } | undefined;
    expect(options?.saveFailed).toBe(true);
  });

  it('hands over no save failure when the last save succeeded', () => {
    const { pressKey, clickBackButton } = setup();

    pressKey('KeyB');
    clickBackButton();

    expect(mountOperatorView).toHaveBeenCalledOnce();
    const options = mountOperatorView.mock.calls[0]?.[3] as { saveFailed?: boolean } | undefined;
    expect(options?.saveFailed).toBe(false);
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

describe('mountSingleView scrolling recap (#117)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  /** A 90-ball game (no labels) with the given numbers drawn, in order. */
  const game = (drawn: readonly number[]): GameState =>
    drawn.reduce(
      (state, number) =>
        recordDraw(state, {
          number,
          label: null,
          timestamp: 1,
          effect: 'simple',
          reason: 'normal',
        }),
      createGameState({ pool: { min: 1, max: 90 }, settings: { minSpinMs: 0 } }),
    );

  const buttonWith = (root: FakeElement, text: string): FakeElement | undefined =>
    [...root.walk()].find((node) => node.tag === 'button' && node.textContent === text);
  const click = (el: FakeElement | undefined): void => el?.dispatch('click', {});
  const byClass = (root: FakeElement, className: string): FakeElement | undefined =>
    [...root.walk()].find((node) => node.className === className);

  it('disables the recap toggle before the first draw', () => {
    const { root } = setup(game([]));
    expect(buttonWith(root, en.recapStart)?.disabled).toBe(true);
  });

  it('starts the recap: the toggle offers End, the playback shows, and the list appears', () => {
    const { root } = setup(game([7, 42, 13]));
    expect(buttonWith(root, en.recapStart)?.disabled).toBe(false);
    click(buttonWith(root, en.recapStart));
    expect(buttonWith(root, en.recapStop)?.textContent).toBe(en.recapStop);
    expect(byClass(root, 'single-recap-playback')?.hidden).toBe(false);
    // The renderer shows the recap list over the screen, with one row per drawn number.
    expect(byClass(root, 'projection-recap')?.hidden).toBe(false);
    expect(byClass(root, 'projection-recap-list')?.children).toHaveLength(3);
  });

  it('enables stepping only while paused', () => {
    const { root } = setup(game([7, 42, 13]));
    click(buttonWith(root, en.recapStart));
    expect(buttonWith(root, en.recapStepBack)?.disabled).toBe(true);
    click(buttonWith(root, en.recapPause));
    expect(buttonWith(root, en.recapResume)?.textContent).toBe(en.recapResume);
    expect(buttonWith(root, en.recapStepBack)?.disabled).toBe(false);
  });

  it('ends the recap: the toggle offers Start and the playback hides', () => {
    const { root } = setup(game([7, 42, 13]));
    click(buttonWith(root, en.recapStart));
    click(buttonWith(root, en.recapStop));
    expect(buttonWith(root, en.recapStart)?.textContent).toBe(en.recapStart);
    expect(byClass(root, 'single-recap-playback')?.hidden).toBe(true);
    expect(byClass(root, 'projection-recap')?.hidden).toBe(true);
  });

  it('disables the order choice while the recap runs', () => {
    const { root } = setup(game([7, 42]));
    expect(byClass(root, 'single-toolbar-select')?.disabled).toBe(false);
    click(buttonWith(root, en.recapStart));
    expect(byClass(root, 'single-toolbar-select')?.disabled).toBe(true);
  });

  it('gives the order and speed controls an accessible name', () => {
    const { root } = setup(game([7, 42]));
    // The toolbar shows no visible field labels, so the select and the slider carry their name.
    expect(byClass(root, 'single-toolbar-select')?.attributes.get('aria-label')).toBe(
      en.recapOrder,
    );
    expect(byClass(root, 'single-toolbar-speed')?.attributes.get('aria-label')).toBe(en.recapSpeed);
  });

  it('ends the recap when a draw starts', () => {
    const { root } = setup(game([7, 42]));
    click(buttonWith(root, en.recapStart));
    expect(byClass(root, 'projection-recap')?.hidden).toBe(false);
    click(buttonWith(root, en.singleDraw));
    expect(byClass(root, 'projection-recap')?.hidden).toBe(true);
    expect(buttonWith(root, en.recapStart)?.textContent).toBe(en.recapStart);
  });
});
