import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createGameStore,
  createGameState,
  createSettingsStore,
  recordDraw,
  setDisplayMode,
  type GameState,
  type KeyValueStorage,
} from '../core';
import { en } from '../i18n/messages/en';
import { createBoardPageControl, type BoardPageControl } from './boardPageControl';
import { createOperatorLink, type OperatorLink, type ProjectionWindowHandle } from './operatorLink';
import {
  bindProjectionHidden,
  mountOperatorView,
  openProjectionWindow,
  type OperatorViewOptions,
} from './operatorView';
import { createMessage } from './protocol';
import type { SessionServices } from './session';
import type { MessageEventLike } from './windowMessaging';

// The single-screen view is mocked for the handoff tests (#64): its real mount needs the
// single-view harness, and the tests only check what the operator screen hands over.
const { mountSingleView } = vi.hoisted(() => ({ mountSingleView: vi.fn() }));
vi.mock('./singleView', () => ({ mountSingleView }));

class FakeWindow implements ProjectionWindowHandle {
  closed = false;
  readonly focus = vi.fn();
  postMessage(): void {}
}

/** A real link over fake browser services, like the ones in `operatorLink.test.ts`. */
function linkWith(openWindow: () => ProjectionWindowHandle | null): OperatorLink {
  return createOperatorLink({
    origin: 'https://example.test',
    projectionUrl: '?view=projection',
    openWindow,
    addMessageListener: () => () => {},
    getState: () => createGameState(),
    logger: { warn: vi.fn() },
    setInterval: () => 1,
    clearInterval: () => {},
  });
}

/** The notice element the helper toggles: `hidden` starts as the markup leaves it. */
function fakeNotice(): HTMLElement {
  return { hidden: true } as HTMLElement;
}

/**
 * A link whose messages the test can deliver and whose polling it can tick, as the tests in
 * `operatorLink.test.ts` drive one.
 */
function deliverableLink(): {
  link: OperatorLink;
  projection: FakeWindow;
  receive: (data: unknown, event?: Partial<MessageEventLike>) => void;
  tick: () => void;
} {
  const projection = new FakeWindow();
  let listener: ((event: MessageEventLike) => void) | null = null;
  const timers = new Map<number, () => void>();
  let nextTimer = 1;
  const link = createOperatorLink({
    origin: 'https://example.test',
    projectionUrl: '?view=projection',
    openWindow: () => projection,
    addMessageListener: (l) => {
      listener = l;
      return () => {
        listener = null;
      };
    },
    getState: () => createGameState(),
    logger: { warn: vi.fn() },
    setInterval: (callback) => {
      timers.set(nextTimer, callback);
      return nextTimer++;
    },
    clearInterval: (id) => timers.delete(id as number),
  });
  const receive = (data: unknown, event: Partial<MessageEventLike> = {}) =>
    listener?.({ data, origin: 'https://example.test', source: projection, ...event });
  const tick = () => [...timers.values()].forEach((callback) => callback());
  return { link, projection, receive, tick };
}

describe('openProjectionWindow', () => {
  it('opens the projection window and keeps the notice hidden', () => {
    const opened = new FakeWindow();
    const openWindow = vi.fn(() => opened);
    const notice = fakeNotice();
    openProjectionWindow(linkWith(openWindow), notice);
    expect(openWindow).toHaveBeenCalledOnce();
    expect(notice.hidden).toBe(true);
  });

  it('focuses the open window instead of opening another, and keeps the notice hidden', () => {
    const opened = new FakeWindow();
    const openWindow = vi.fn(() => opened);
    const link = linkWith(openWindow);
    link.open();
    const notice = fakeNotice();
    openProjectionWindow(link, notice);
    expect(openWindow).toHaveBeenCalledOnce();
    expect(opened.focus).toHaveBeenCalledOnce();
    expect(notice.hidden).toBe(true);
  });

  it('shows the notice when the browser blocked the pop-up', () => {
    const notice = fakeNotice();
    openProjectionWindow(
      linkWith(() => null),
      notice,
    );
    expect(notice.hidden).toBe(false);
  });
});

/**
 * Just enough of a DOM to mount the operator view, as `singleView.test.ts` does for the
 * single-screen view: a tree of nodes with the attributes, text, styles, classes, and event
 * listeners the view writes, plus stubbed `document`, `window`, and `ResizeObserver` globals. The
 * mount tests run without a browser DOM.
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
  /** The preview frame's window: `null` stands for a frame that never loaded. */
  readonly contentWindow: null = null;
  type = '';
  /** The value of an input or select, as the real element has it. */
  value = '';
  disabled = false;
  /** The checked state of an `<input type="checkbox">`; other tags keep it `false`. */
  checked = false;
  /** The open state of a `<dialog>`, as the real element has it; other tags keep it `false`. */
  open = false;

  constructor(readonly tag: string) {}

  showModal(): void {
    this.open = true;
  }

  close(): void {
    this.open = false;
  }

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
    this.listeners.set(
      type,
      (this.listeners.get(type) ?? []).filter((registered) => registered !== listener),
    );
  }

  /** The first descendant with the given tag, as `Element.querySelector` does for a tag name. */
  querySelector(tag: string): FakeElement | null {
    for (const node of this.walk()) {
      if (node !== this && node.tag === tag) {
        return node;
      }
    }
    return null;
  }

  /** This node and every node below it, depth first. */
  *walk(): Generator<FakeElement> {
    yield this;
    for (const child of this.children) {
      yield* child.walk();
    }
  }
}

/** Services with a working store and silent sound, as the mount tests need. */
function testServices(): SessionServices {
  return {
    store: {
      save: () => ({ ok: true, savedAt: 0 }),
      load: () => ({ status: 'empty' }),
      clear: () => true,
    },
    settingsStore: {
      save: () => ({ ok: true }),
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
}

/** Mounts the operator view over the fake DOM and returns its root. */
function mountOperator(
  options: OperatorViewOptions = {},
  services: SessionServices = testServices(),
): FakeElement {
  vi.stubGlobal('document', {
    title: '',
    activeElement: null,
    createElement: (tag: string) => new FakeElement(tag),
    addEventListener: () => {},
    removeEventListener: () => {},
    querySelectorAll: () => [],
  });
  vi.stubGlobal('window', {
    location: { origin: 'https://example.test', href: 'https://example.test/index.html' },
    addEventListener: () => {},
    removeEventListener: () => {},
    open: () => null,
    setTimeout: () => 0,
    clearTimeout: () => {},
    setInterval: () => 0,
    clearInterval: () => {},
    matchMedia: () => ({ matches: false }),
  });
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe(): void {}
      disconnect(): void {}
    },
  );

  const root = new FakeElement('div');
  mountOperatorView(root as unknown as HTMLElement, en, services, options);
  return root;
}

/** The button with the given text. */
const buttonWith = (root: FakeElement, text: string): FakeElement => {
  const found = [...root.walk()].find((node) => node.tag === 'button' && node.textContent === text);
  if (found === undefined) {
    throw new Error(`no "${text}" button`);
  }
  return found;
};

/** Runs the click listeners of an element. */
const click = (el: FakeElement): void => {
  for (const listener of el.listeners.get('click') ?? []) {
    (listener as () => void)();
  }
};

/**
 * The confirm button of the dialog holding the `text` paragraph. The new-game toolbar button and
 * its dialog's confirm share the "Start new game" label, so the confirm is reached through the
 * dialog instead of by button text alone.
 */
const dialogConfirm = (root: FakeElement, text: string, confirm: string): FakeElement => {
  for (const dialog of [...root.walk()].filter((node) => node.tag === 'dialog')) {
    if (![...dialog.walk()].some((node) => node.textContent === text)) {
      continue;
    }
    const found = [...dialog.walk()].find(
      (node) => node.tag === 'button' && node.textContent === confirm,
    );
    if (found !== undefined) {
      return found;
    }
  }
  throw new Error(`no "${confirm}" button in a dialog with "${text}"`);
};

interface Sent {
  readonly type: string;
  readonly payload?: Record<string, unknown>;
}

/**
 * The view over a projection link whose window records what it is sent, as the tests in
 * `operatorLink.test.ts` drive a link, so the test can read the messages the view sends.
 */
function mountWithLink(
  state: GameState,
  options: OperatorViewOptions = {},
): {
  root: FakeElement;
  sent: Sent[];
  receive: (data: unknown) => void;
  clear: () => void;
} {
  const sent: Sent[] = [];
  class RecordingWindow implements ProjectionWindowHandle {
    closed = false;
    focus(): void {}
    postMessage(message: unknown): void {
      sent.push(message as Sent);
    }
  }
  const projection = new RecordingWindow();
  let listener: ((event: MessageEventLike) => void) | null = null;
  const link = createOperatorLink({
    origin: 'https://example.test',
    projectionUrl: '?view=projection',
    openWindow: () => projection,
    addMessageListener: (l) => {
      listener = l;
      return () => {
        listener = null;
      };
    },
    getState: () => state,
    logger: { warn: vi.fn() },
    setInterval: () => 1,
    clearInterval: () => {},
  });
  link.open();
  const root = mountOperator({ state, existingLink: link, ...options });
  return {
    root,
    sent,
    receive: (data) => listener?.({ data, origin: 'https://example.test', source: projection }),
    clear: () => {
      sent.length = 0;
    },
  };
}

describe('mountOperatorView save notice (#97)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  /** The save-failure notice, found by its text. */
  const saveNotice = (root: FakeElement): FakeElement | undefined =>
    [...root.walk()].find(
      (node) => node.textContent === en.saveFailed && node.className === 'notice',
    );

  it('keeps the save notice hidden on mount', () => {
    const root = mountOperator();
    expect(saveNotice(root)?.hidden).toBe(true);
  });

  it('shows the save notice at once when the handed-over save failed', () => {
    const root = mountOperator({ saveFailed: true });
    expect(saveNotice(root)?.hidden).toBe(false);
  });
});

describe('board page ownership (#64)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  /** The select inside the settings label with the given text (#118). */
  const boardTextSizeSelect = (root: FakeElement): FakeElement => {
    for (const label of [...root.walk()].filter((node) => node.tag === 'label')) {
      const labeled = [...label.walk()].some(
        (node) => node.tag === 'span' && node.textContent === en.settingsBoardTextSize,
      );
      if (!labeled) {
        continue;
      }
      const found = [...label.walk()].find((node) => node.tag === 'select');
      if (found === undefined) {
        throw new Error('the board text size label holds no select');
      }
      return found;
    }
    throw new Error(`no "${en.settingsBoardTextSize}" setting`);
  };
  /** A 1-2,000 game (14 pages of 150) without a minimum spin, with `drawn` recorded. */
  const bigGame = (drawn: readonly number[] = [], mode: 'board' | 'effect' = 'board'): GameState =>
    setDisplayMode(
      drawn.reduce(
        (state, number) =>
          recordDraw(state, {
            number,
            label: null,
            timestamp: 1,
            effect: 'simple',
            reason: 'normal',
          }),
        createGameState({
          pool: { min: 1, max: 2_000 },
          // The settings' pool matches the game's pool, as in a real game (#38): a new game
          // derives its pool from the settings, so they must not diverge.
          settings: { minSpinMs: 0, poolMin: 1, poolMax: 2_000, columnLabels: false },
        }),
      ),
      mode,
    );

  it('shows the page buttons only for a paged pool in the board mode', () => {
    const paged = mountOperator({ state: bigGame() });
    expect(buttonWith(paged, en.boardPrevPage).hidden).toBe(false);
    expect(buttonWith(paged, en.boardNextPage).hidden).toBe(false);

    const effectMode = mountOperator({ state: bigGame([], 'effect') });
    expect(buttonWith(effectMode, en.boardPrevPage).hidden).toBe(true);
    expect(buttonWith(effectMode, en.boardNextPage).hidden).toBe(true);

    const singlePage = mountOperator({ state: createGameState() });
    expect(buttonWith(singlePage, en.boardPrevPage).hidden).toBe(true);
    expect(buttonWith(singlePage, en.boardNextPage).hidden).toBe(true);
  });

  /** A board-mode game of a 1-150 pool at the given text size (#118). */
  const sizeGame = (size: 'standard' | 'large'): GameState =>
    setDisplayMode(
      createGameState({
        pool: { min: 1, max: 150 },
        settings: { minSpinMs: 0, boardTextSize: size },
      }),
      'board',
    );

  it('shows the page buttons when the text size pages the pool (#118)', () => {
    // 1-150 fits one 10×15 page at the standard size, but not a 10×10 page.
    const standard = mountOperator({ state: sizeGame('standard') });
    expect(buttonWith(standard, en.boardPrevPage).hidden).toBe(true);
    expect(buttonWith(standard, en.boardNextPage).hidden).toBe(true);

    const large = mountOperator({ state: sizeGame('large') });
    expect(buttonWith(large, en.boardPrevPage).hidden).toBe(false);
    expect(buttonWith(large, en.boardNextPage).hidden).toBe(false);
  });

  it('changes the board text size at once and syncs it (#118)', () => {
    const h = mountWithLink(createGameState());
    const select = boardTextSizeSelect(h.root);
    // The select offers the named sizes and starts at the standard one.
    expect(select.children.map((option) => option.textContent)).toEqual([
      en.boardTextSize.standard,
      en.boardTextSize.large,
    ]);
    expect(select.value).toBe('standard');
    h.clear();

    select.value = 'large';
    for (const listener of select.listeners.get('change') ?? []) {
      (listener as () => void)();
    }
    // The setting lands in the synced state right away.
    const synced = h.sent.filter((message) => message.type === 'state-sync').at(-1);
    const settings = (synced?.payload?.state as GameState | undefined)?.settings;
    expect(settings?.boardTextSize).toBe('large');
    // The refreshed select keeps the new value.
    expect(select.value).toBe('large');
  });

  it('re-pages the board control when the text size changes during a spin (#118)', () => {
    // 1-150: one page at the standard size (no page buttons), two at the large one.
    const h = mountWithLink(sizeGame('standard'));
    expect(buttonWith(h.root, en.boardPrevPage).hidden).toBe(true);
    h.clear();

    click(buttonWith(h.root, en.drawStart));
    // The draw is spinning, and the standard board is still unpaged.
    expect(h.sent.some((message) => message.type === 'effect-start')).toBe(true);

    // Switching to the large size during the spin re-pages the control at once, instead of
    // leaving it unpaged while the page buttons and the displays show two pages.
    const select = boardTextSizeSelect(h.root);
    select.value = 'large';
    for (const listener of select.listeners.get('change') ?? []) {
      (listener as () => void)();
    }
    expect(buttonWith(h.root, en.boardNextPage).hidden).toBe(false);
    h.clear();

    // The page buttons step the control: the second page goes out with the click.
    click(buttonWith(h.root, en.boardNextPage));
    expect(h.sent.map((message) => message.payload)).toEqual([{ page: 1 }]);
  });

  it('sends the stepped page on a click, clamped at both ends', () => {
    const h = mountWithLink(bigGame());
    // The handed-over link got the page with its state sync on mount.
    expect(h.sent.map((message) => message.type)).toEqual(['board-page', 'state-sync']);
    h.clear();

    click(buttonWith(h.root, en.boardNextPage));
    expect(h.sent).toEqual([
      { app: 'bingostage', version: 1, type: 'board-page', payload: { page: 1 } },
    ]);
    h.clear();

    click(buttonWith(h.root, en.boardPrevPage));
    click(buttonWith(h.root, en.boardPrevPage));
    // Clamped at the first page.
    expect(h.sent.map((message) => message.payload)).toEqual([{ page: 0 }, { page: 0 }]);
  });

  it('sends the page before the state sync of a hello', () => {
    const h = mountWithLink(bigGame());
    h.clear();
    h.receive(createMessage({ type: 'hello', payload: {} }));
    expect(h.sent.map((message) => message.type)).toEqual(['board-page', 'state-sync']);
    expect(h.sent[0]?.payload).toEqual({ page: 0 });
  });

  it('lifts the pin when a draw lands and sends the page of the new latest number', () => {
    const h = mountWithLink(bigGame());
    h.clear();
    // Pin the last page: the pin survives the spin, while the drawn number is not latest yet.
    for (let i = 0; i < 14; i++) {
      click(buttonWith(h.root, en.boardNextPage));
    }
    expect(h.sent.map((message) => message.payload).at(-1)).toEqual({ page: 13 });
    h.clear();

    click(buttonWith(h.root, en.drawStart));
    const drawn = h.sent.find((message) => message.type === 'effect-start')?.payload?.number;
    expect(drawn).toBeTypeOf('number');
    // The state sync during the spin still shows the pinned page.
    expect(h.sent.filter((message) => message.type === 'board-page').at(-1)?.payload).toEqual({
      page: 13,
    });
    h.clear();

    click(buttonWith(h.root, en.drawStop));
    h.receive(createMessage({ type: 'effect-settled', payload: { round: 1 } }));
    // The number landed: the pin lifts and the board shows the page of the new latest number.
    const last = h.sent.at(-1);
    expect(last?.type).toBe('board-page');
    expect(last?.payload).toEqual({ page: Math.floor(((drawn as number) - 1) / 150) });
  });

  it('lifts the pin on a confirmed new game and sends page 0', () => {
    const h = mountWithLink(bigGame());
    h.clear();
    // Pin page 2 of the undrawn game.
    click(buttonWith(h.root, en.boardNextPage));
    expect(h.sent.map((message) => message.payload).at(-1)).toEqual({ page: 1 });
    h.clear();

    // Confirm "Start new game": the toolbar button opens the dialog, its confirm starts the game.
    click(buttonWith(h.root, en.newGame));
    click(dialogConfirm(h.root, en.newGameConfirm, en.newGameConfirmYes));
    // The pin lifts even though the settled latest stays `null`: page 0 goes with the new state.
    const boardPages = h.sent.filter((message) => message.type === 'board-page');
    expect(boardPages.at(-1)?.payload).toEqual({ page: 0 });
    expect(h.sent.map((message) => message.type)).toContain('state-sync');
  });

  /** A page control pinned one page past the first, as the single-screen mode hands one over. */
  const pinnedControl = (): BoardPageControl => {
    const control = createBoardPageControl();
    control.sync(bigGame().pool, null, 'standard');
    control.step(1);
    return control;
  };

  it('sends the handed-over pinned page to the projection window on mount', () => {
    const h = mountWithLink(bigGame(), { boardPage: pinnedControl() });
    // The handed-over link got the pinned page with its state sync on mount.
    expect(h.sent.map((message) => message.type)).toEqual(['board-page', 'state-sync']);
    expect(h.sent[0]?.payload).toEqual({ page: 1 });
  });

  it('hands the pinned board page to the single-screen mode', () => {
    const h = mountWithLink(bigGame());
    click(buttonWith(h.root, en.boardNextPage));
    click(buttonWith(h.root, en.operatorSingleScreen));
    expect(mountSingleView).toHaveBeenCalledOnce();
    const options = mountSingleView.mock.calls[0]?.[4] as
      { boardPage?: BoardPageControl } | undefined;
    expect(options?.boardPage?.page()).toBe(1);
  });
});

describe('the scrolling recap (#117)', () => {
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

  /** The control inside the labeled field whose label text is `labelText`. */
  const controlByLabel = (root: FakeElement, labelText: string): FakeElement => {
    for (const label of [...root.walk()].filter((node) => node.tag === 'label')) {
      const span = label.children.find((child) => child.tag === 'span');
      if (span?.textContent !== labelText) {
        continue;
      }
      const control = label.children.find((child) => child.tag !== 'span');
      if (control !== undefined) {
        return control;
      }
    }
    throw new Error(`no control for the label "${labelText}"`);
  };

  /** Sets a control's value and runs the listeners of `type`. */
  const setValueAndFire = (el: FakeElement, type: string, value: string): void => {
    (el as unknown as { value: string }).value = value;
    for (const listener of el.listeners.get(type) ?? []) {
      (listener as () => void)();
    }
  };

  /** The playback controls, shown only while the recap runs. */
  const playback = (root: FakeElement): FakeElement => {
    const found = [...root.walk()].find((node) => node.className === 'operator-recap-playback');
    if (found === undefined) {
      throw new Error('no recap playback controls');
    }
    return found;
  };

  const recapCommands = (h: { sent: Sent[] }) =>
    h.sent.filter((message) => message.type === 'recap').map((message) => message.payload);

  it('disables Start before the first draw and enables it after', () => {
    expect(buttonWith(mountOperator({ state: game([]) }), en.recapStart).disabled).toBe(true);
    expect(buttonWith(mountOperator({ state: game([7]) }), en.recapStart).disabled).toBe(false);
  });

  it('starts on click, offering End, and ends on the next click', () => {
    const h = mountWithLink(game([7, 42]));
    h.clear();
    click(buttonWith(h.root, en.recapStart));
    expect(h.sent).toEqual([
      {
        app: 'bingostage',
        version: 1,
        type: 'recap',
        payload: { action: 'start', order: 'draw', speed: 1 },
      },
    ]);
    expect(buttonWith(h.root, en.recapStop).textContent).toBe(en.recapStop);
    expect(playback(h.root).hidden).toBe(false);

    h.clear();
    click(buttonWith(h.root, en.recapStop));
    expect(recapCommands(h)).toEqual([{ action: 'stop' }]);
    expect(buttonWith(h.root, en.recapStart).textContent).toBe(en.recapStart);
    expect(playback(h.root).hidden).toBe(true);
  });

  it('pauses, resumes, and steps only while paused', () => {
    const h = mountWithLink(game([7, 42, 13]));
    h.clear();
    click(buttonWith(h.root, en.recapStart));
    h.clear();
    // While playing, stepping is disabled.
    expect(buttonWith(h.root, en.recapStepBack).disabled).toBe(true);
    expect(buttonWith(h.root, en.recapStepForward).disabled).toBe(true);

    click(buttonWith(h.root, en.recapPause));
    expect(recapCommands(h)).toEqual([{ action: 'pause' }]);
    expect(buttonWith(h.root, en.recapResume).textContent).toBe(en.recapResume);
    expect(buttonWith(h.root, en.recapStepBack).disabled).toBe(false);

    h.clear();
    click(buttonWith(h.root, en.recapStepBack));
    click(buttonWith(h.root, en.recapStepForward));
    click(buttonWith(h.root, en.recapResume));
    expect(recapCommands(h)).toEqual([
      { action: 'step', delta: -1 },
      { action: 'step', delta: 1 },
      { action: 'resume' },
    ]);
  });

  it('sends the speed when the slider moves', () => {
    const h = mountWithLink(game([7, 42]));
    h.clear();
    click(buttonWith(h.root, en.recapStart));
    h.clear();
    setValueAndFire(controlByLabel(h.root, en.recapSpeed), 'input', '2');
    expect(recapCommands(h)).toEqual([{ action: 'speed', speed: 2 }]);
  });

  it('lists in the chosen order and disables the choice while the recap runs', () => {
    const h = mountWithLink(game([7, 42]));
    const order = controlByLabel(h.root, en.recapOrder);
    expect(order.disabled).toBe(false);
    setValueAndFire(order, 'change', 'ascending');
    h.clear();

    click(buttonWith(h.root, en.recapStart));
    expect(recapCommands(h)).toEqual([{ action: 'start', order: 'ascending', speed: 1 }]);
    expect(controlByLabel(h.root, en.recapOrder).disabled).toBe(true);
  });

  it('re-sends the running recap to a display that loads', () => {
    const h = mountWithLink(game([7, 42]));
    h.clear();
    click(buttonWith(h.root, en.recapStart));
    h.clear();
    h.receive(createMessage({ type: 'hello', payload: {} }));
    // The state sync goes first: a display that just loaded has no history yet, and the recap
    // start needs it to build its list. The second sync is the link's own answer to the hello.
    expect(h.sent.map((message) => message.type)).toEqual(['state-sync', 'recap', 'state-sync']);
    expect(recapCommands(h)).toEqual([{ action: 'start', order: 'draw', speed: 1 }]);
  });

  it('re-sends a paused recap as paused', () => {
    const h = mountWithLink(game([7, 42]));
    h.clear();
    click(buttonWith(h.root, en.recapStart));
    click(buttonWith(h.root, en.recapPause));
    h.clear();
    h.receive(createMessage({ type: 'hello', payload: {} }));
    expect(recapCommands(h)).toEqual([
      { action: 'start', order: 'draw', speed: 1 },
      { action: 'pause' },
    ]);
  });

  it('ends the recap when a draw starts', () => {
    const h = mountWithLink(game([7, 42]));
    h.clear();
    click(buttonWith(h.root, en.recapStart));
    h.clear();
    click(buttonWith(h.root, en.drawStart));
    expect(recapCommands(h)).toEqual([{ action: 'stop' }]);
    expect(buttonWith(h.root, en.recapStart).textContent).toBe(en.recapStart);
  });

  it('ends the running recap when switching to the single-screen mode', () => {
    const h = mountWithLink(game([7, 42]));
    h.clear();
    click(buttonWith(h.root, en.recapStart));
    h.clear();
    click(buttonWith(h.root, en.operatorSingleScreen));
    // The projection window survives the switch: it must not keep scrolling a recap that the
    // single-screen toolbar does not run, so the handoff ends it before the links go.
    expect(recapCommands(h)).toEqual([{ action: 'stop' }]);
  });

  it('ends the recap and disables Start on a new game', () => {
    const h = mountWithLink(game([7, 42]));
    h.clear();
    click(buttonWith(h.root, en.recapStart));
    h.clear();
    click(buttonWith(h.root, en.newGame));
    click(dialogConfirm(h.root, en.newGameConfirm, en.newGameConfirmYes));
    expect(recapCommands(h)).toEqual([{ action: 'stop' }]);
    expect(buttonWith(h.root, en.recapStart).textContent).toBe(en.recapStart);
    expect(buttonWith(h.root, en.recapStart).disabled).toBe(true);
  });

  it('ends the recap when an undo empties the history', () => {
    const h = mountWithLink(game([7]));
    h.clear();
    click(buttonWith(h.root, en.recapStart));
    h.clear();
    click(buttonWith(h.root, en.undo));
    click(dialogConfirm(h.root, en.undoConfirm(1, '7'), en.undoConfirmYes));
    expect(recapCommands(h)).toEqual([{ action: 'stop' }]);
    expect(buttonWith(h.root, en.recapStart).textContent).toBe(en.recapStart);
    expect(playback(h.root).hidden).toBe(true);
    expect(controlByLabel(h.root, en.recapOrder).disabled).toBe(false);
  });

  it('keeps the recap running when an undo leaves draws in the history', () => {
    const h = mountWithLink(game([7, 42]));
    h.clear();
    click(buttonWith(h.root, en.recapStart));
    h.clear();
    click(buttonWith(h.root, en.undo));
    click(dialogConfirm(h.root, en.undoConfirm(2, '42'), en.undoConfirmYes));
    expect(recapCommands(h)).toEqual([]);
    expect(buttonWith(h.root, en.recapStop).textContent).toBe(en.recapStop);
    expect(playback(h.root).hidden).toBe(false);
  });
});

describe('bindProjectionHidden', () => {
  const hello = createMessage({ type: 'hello', payload: {} });
  const visibility = (hidden: boolean) =>
    createMessage({ type: 'visibility', payload: { hidden } });

  function connected() {
    const t = deliverableLink();
    t.link.open();
    t.receive(hello);
    return t;
  }

  it('shows the notice while the window reports hidden, and hides it again', () => {
    const { link, receive } = connected();
    const notice = fakeNotice();
    bindProjectionHidden(link, notice);
    expect(notice.hidden).toBe(true);
    receive(visibility(true));
    expect(notice.hidden).toBe(false);
    receive(visibility(false));
    expect(notice.hidden).toBe(true);
  });

  it('hides the notice when the window says bye', () => {
    const { link, receive } = connected();
    const notice = fakeNotice();
    bindProjectionHidden(link, notice);
    receive(visibility(true));
    expect(notice.hidden).toBe(false);
    receive(createMessage({ type: 'bye', payload: {} }));
    expect(notice.hidden).toBe(true);
  });

  it('hides the notice when the poll finds the window closed', () => {
    const { link, projection, receive, tick } = connected();
    const notice = fakeNotice();
    bindProjectionHidden(link, notice);
    receive(visibility(true));
    expect(notice.hidden).toBe(false);
    projection.closed = true;
    tick();
    expect(notice.hidden).toBe(true);
  });
});

describe('pool settings in the operator window (#38)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  // The single-screen mock is shared across the file's tests, and the pool tests below assert its
  // calls, so each of them starts from an empty call list.
  beforeEach(() => {
    mountSingleView.mockClear();
  });

  /** An in-memory storage, as the settings-reset tests use. */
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

  /** Services over the real stores in `storage`, with silent sound. */
  function storageServices(storage: KeyValueStorage): SessionServices {
    return {
      store: createGameStore({ storage, now: () => 0 }),
      settingsStore: createSettingsStore({ storage }),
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
  }

  /**
   * The number inputs of the settings section, in order: the pool's lowest and highest number,
   * then the minimum spin time. The settings section comes before any other input.
   */
  const numberInputs = (root: FakeElement): FakeElement[] =>
    [...root.walk()].filter((node) => node.tag === 'input' && node.type === 'number');
  /** The pool inputs: the lowest and the highest number. */
  const poolInputs = (root: FakeElement): [FakeElement, FakeElement] => {
    const found = numberInputs(root);
    const min = found[0];
    const max = found[1];
    if (min === undefined || max === undefined) {
      throw new Error('the settings show no pool inputs');
    }
    return [min, max];
  };
  /** The checkboxes of the settings section; the labels checkbox comes first. */
  const labelsCheckbox = (root: FakeElement): FakeElement => {
    const found = [...root.walk()].find((node) => node.tag === 'input' && node.type === 'checkbox');
    if (found === undefined) {
      throw new Error('the settings show no labels checkbox');
    }
    return found;
  };
  const byClass = (root: FakeElement, name: string): FakeElement | undefined =>
    [...root.walk()].find((node) => node.className.split(' ').includes(name));
  const fire = (el: FakeElement, type: string): void => {
    for (const listener of el.listeners.get(type) ?? []) {
      (listener as () => void)();
    }
  };
  const click = (el: FakeElement): void => fire(el, 'click');
  /** The button with the given text. */
  const buttonWith = (root: FakeElement, text: string): FakeElement => {
    const found = [...root.walk()].find(
      (node) => node.tag === 'button' && node.textContent === text,
    );
    if (found === undefined) {
      throw new Error(`no "${text}" button`);
    }
    return found;
  };

  it('shows the configured range and label choice, editable while nothing is drawn', () => {
    const root = mountOperator({
      state: createGameState({ settings: { poolMin: 100, poolMax: 199, columnLabels: false } }),
    });
    const [min, max] = poolInputs(root);
    expect(min.value).toBe('100');
    expect(max.value).toBe('199');
    expect(labelsCheckbox(root).checked).toBe(false);
    expect(min.disabled).toBe(false);
    expect(max.disabled).toBe(false);
    expect(byClass(root, 'operator-pool-locked')?.hidden).toBe(true);
    expect(byClass(root, 'operator-pool-error')?.hidden).toBe(true);
  });

  it('applies a range edit to the undrawn game and saves it', () => {
    const storage = memoryStorage();
    const root = mountOperator({}, storageServices(storage));
    const [min, max] = poolInputs(root);
    min.value = '10';
    max.value = '109';
    fire(min, 'change');
    // 10–109 is 100 numbers: five equal columns of 20 with the labels on.
    expect(createSettingsStore({ storage }).load()).toMatchObject({
      status: 'loaded',
      settings: { poolMin: 10, poolMax: 109, columnLabels: true },
    });
    expect(createGameStore({ storage, now: () => 0 }).load()).toMatchObject({
      status: 'loaded',
      state: { pool: { min: 10, max: 109, labels: ['B', 'I', 'N', 'G', 'O'] } },
    });
    // The inputs keep the new range, and the rejection notice stays hidden.
    expect(min.value).toBe('10');
    expect(max.value).toBe('109');
    expect(byClass(root, 'operator-pool-error')?.hidden).toBe(true);
  });

  it('turns the column labels off', () => {
    const storage = memoryStorage();
    const root = mountOperator({}, storageServices(storage));
    labelsCheckbox(root).checked = false;
    fire(labelsCheckbox(root), 'change');
    expect(createSettingsStore({ storage }).load()).toMatchObject({
      status: 'loaded',
      settings: { poolMin: 1, poolMax: 75, columnLabels: false },
    });
    expect(createGameStore({ storage, now: () => 0 }).load()).toMatchObject({
      status: 'loaded',
      state: { pool: { min: 1, max: 75, labels: null } },
    });
  });

  it('shows a rejection message, keeps the draft, and saves nothing', () => {
    const storage = memoryStorage();
    const root = mountOperator({}, storageServices(storage));
    const [min, max] = poolInputs(root);
    min.value = '0';
    fire(min, 'change');
    const error = byClass(root, 'operator-pool-error');
    expect(error?.hidden).toBe(false);
    expect(error?.textContent).toBe(en.settingsPoolInvalid);
    // The draft stays on the inputs, with the range in effect beside it (#38 review).
    expect(min.value).toBe('0');
    expect(max.value).toBe('75');
    const effective = byClass(root, 'operator-pool-effective');
    expect(effective?.hidden).toBe(false);
    expect(effective?.textContent).toBe(en.settingsPoolEffective('1–75'));
    expect(createSettingsStore({ storage }).load()).toEqual({ status: 'empty' });
    expect(createGameStore({ storage, now: () => 0 }).load()).toEqual({ status: 'empty' });
  });

  it('rejects a labeled pool that does not split into equal columns', () => {
    const storage = memoryStorage();
    const root = mountOperator({}, storageServices(storage));
    const [, max] = poolInputs(root);
    max.value = '77';
    fire(max, 'change');
    expect(byClass(root, 'operator-pool-error')?.textContent).toBe(en.settingsPoolLabels);
    // The draft stays on the input until the edit applies (#38 review).
    expect(max.value).toBe('77');
    expect(createGameStore({ storage, now: () => 0 }).load()).toEqual({ status: 'empty' });
  });

  it('applies a sequential range edit with labels, lowest number first', () => {
    const storage = memoryStorage();
    // The default settings: 1–75 with the column labels on.
    const root = mountOperator({}, storageServices(storage));
    const [min, max] = poolInputs(root);
    min.value = '10';
    fire(min, 'change');
    // 10–75 holds 66 numbers, which do not split into five columns: the edit is rejected...
    expect(byClass(root, 'operator-pool-error')?.textContent).toBe(en.settingsPoolLabels);
    // ...but the draft stays, with the range in effect beside it.
    expect(min.value).toBe('10');
    expect(max.value).toBe('75');
    expect(byClass(root, 'operator-pool-effective')?.textContent).toBe(
      en.settingsPoolEffective('1–75'),
    );
    expect(createSettingsStore({ storage }).load()).toEqual({ status: 'empty' });
    max.value = '109';
    fire(max, 'change');
    // 10–109 is 100 numbers: five equal columns of 20, so the draft applies at once.
    expect(createSettingsStore({ storage }).load()).toMatchObject({
      status: 'loaded',
      settings: { poolMin: 10, poolMax: 109, columnLabels: true },
    });
    expect(createGameStore({ storage, now: () => 0 }).load()).toMatchObject({
      status: 'loaded',
      state: { pool: { min: 10, max: 109, labels: ['B', 'I', 'N', 'G', 'O'] } },
    });
    expect(byClass(root, 'operator-pool-error')?.hidden).toBe(true);
    expect(byClass(root, 'operator-pool-effective')?.hidden).toBe(true);
    expect(min.value).toBe('10');
    expect(max.value).toBe('109');
  });

  it('applies a sequential range edit with labels, highest number first', () => {
    const storage = memoryStorage();
    const root = mountOperator({}, storageServices(storage));
    const [min, max] = poolInputs(root);
    max.value = '109';
    fire(max, 'change');
    // 1–109 holds 109 numbers, which do not split into five columns: rejected, draft kept.
    expect(byClass(root, 'operator-pool-error')?.textContent).toBe(en.settingsPoolLabels);
    expect(min.value).toBe('1');
    expect(max.value).toBe('109');
    min.value = '10';
    fire(min, 'change');
    expect(createSettingsStore({ storage }).load()).toMatchObject({
      status: 'loaded',
      settings: { poolMin: 10, poolMax: 109, columnLabels: true },
    });
    expect(byClass(root, 'operator-pool-error')?.hidden).toBe(true);
    expect(byClass(root, 'operator-pool-effective')?.hidden).toBe(true);
    expect(min.value).toBe('10');
    expect(max.value).toBe('109');
  });

  it('applies a sequential range edit without labels, lowest number first', () => {
    const storage = memoryStorage();
    const root = mountOperator({}, storageServices(storage));
    const labels = labelsCheckbox(root);
    labels.checked = false;
    fire(labels, 'change');
    const [min, max] = poolInputs(root);
    min.value = '101';
    fire(min, 'change');
    // 101–75 is not a range yet: rejected, and the draft stays.
    expect(byClass(root, 'operator-pool-error')?.textContent).toBe(en.settingsPoolInvalid);
    expect(min.value).toBe('101');
    expect(max.value).toBe('75');
    max.value = '200';
    fire(max, 'change');
    expect(createSettingsStore({ storage }).load()).toMatchObject({
      status: 'loaded',
      settings: { poolMin: 101, poolMax: 200, columnLabels: false },
    });
    expect(createGameStore({ storage, now: () => 0 }).load()).toMatchObject({
      status: 'loaded',
      state: { pool: { min: 101, max: 200, labels: null } },
    });
    expect(byClass(root, 'operator-pool-error')?.hidden).toBe(true);
    expect(min.value).toBe('101');
    expect(max.value).toBe('200');
  });

  it('applies a sequential range edit without labels, highest number first', () => {
    const storage = memoryStorage();
    const root = mountOperator({}, storageServices(storage));
    const labels = labelsCheckbox(root);
    labels.checked = false;
    fire(labels, 'change');
    const [min, max] = poolInputs(root);
    max.value = '200';
    fire(max, 'change');
    // 1–200 is a valid range on its own, so it applies at once; the edit continues.
    expect(createSettingsStore({ storage }).load()).toMatchObject({
      status: 'loaded',
      settings: { poolMin: 1, poolMax: 200, columnLabels: false },
    });
    min.value = '101';
    fire(min, 'change');
    expect(createSettingsStore({ storage }).load()).toMatchObject({
      status: 'loaded',
      settings: { poolMin: 101, poolMax: 200, columnLabels: false },
    });
    expect(createGameStore({ storage, now: () => 0 }).load()).toMatchObject({
      status: 'loaded',
      state: { pool: { min: 101, max: 200, labels: null } },
    });
    expect(byClass(root, 'operator-pool-error')?.hidden).toBe(true);
    expect(byClass(root, 'operator-pool-effective')?.hidden).toBe(true);
    expect(min.value).toBe('101');
    expect(max.value).toBe('200');
  });

  it('locks the pool controls once a number has been drawn', () => {
    const state = recordDraw(createGameState(), {
      number: 7,
      label: 'B',
      timestamp: 0,
      effect: 'simple',
      reason: 'normal',
    });
    const root = mountOperator({ state });
    const [min, max] = poolInputs(root);
    expect(min.disabled).toBe(true);
    expect(max.disabled).toBe(true);
    expect(labelsCheckbox(root).disabled).toBe(true);
    expect(byClass(root, 'operator-pool-locked')?.hidden).toBe(false);
  });

  it('resets the pool of an undrawn game with the settings', () => {
    const storage = memoryStorage();
    const state = createGameState({
      settings: { poolMin: 100, poolMax: 199, columnLabels: false },
    });
    const root = mountOperator({ state }, storageServices(storage));
    click(buttonWith(root, en.settingsReset));
    const dialog = [...root.walk()].find((node) => node.tag === 'dialog' && node.open);
    const confirm =
      dialog === undefined ? undefined : buttonWith(dialog, en.settingsResetConfirmYes);
    click(confirm as FakeElement);
    expect(createGameStore({ storage, now: () => 0 }).load()).toMatchObject({
      status: 'loaded',
      state: { pool: { min: 1, max: 75, labels: ['B', 'I', 'N', 'G', 'O'] } },
    });
    const [min, max] = poolInputs(root);
    expect(min.value).toBe('1');
    expect(max.value).toBe('75');
    expect(labelsCheckbox(root).checked).toBe(true);
  });

  it('clears a focused pool input draft on reset', () => {
    const storage = memoryStorage();
    const root = mountOperator({}, storageServices(storage));
    const [min, max] = poolInputs(root);
    // A rejected draft on the inputs; closing the reset dialog gives the focus back to the
    // input, which `refreshSettings` then leaves alone (#125 review).
    min.value = '0';
    fire(min, 'change');
    expect(byClass(root, 'operator-pool-error')?.hidden).toBe(false);
    const doc = globalThis.document as unknown as { activeElement: FakeElement | null };
    doc.activeElement = min;
    click(buttonWith(root, en.settingsReset));
    const dialog = [...root.walk()].find((node) => node.tag === 'dialog' && node.open);
    const confirm =
      dialog === undefined ? undefined : buttonWith(dialog, en.settingsResetConfirmYes);
    click(confirm as FakeElement);
    // The reset refills both pool inputs from the pool the game draws from, like the spin-time
    // input, so the draft does not survive to reject the next draw.
    expect(min.value).toBe('1');
    expect(max.value).toBe('75');
    expect(byClass(root, 'operator-pool-error')?.hidden).toBe(true);
    expect(byClass(root, 'operator-pool-effective')?.hidden).toBe(true);
  });

  it('shows the pool in effect on the locked controls after a settings reset', () => {
    const storage = memoryStorage();
    // A drawn game over an unlabeled 100-199 pool: the controls are locked by the draw.
    const state = recordDraw(
      createGameState({ settings: { poolMin: 100, poolMax: 199, columnLabels: false } }),
      { number: 150, label: null, timestamp: 0, effect: 'simple', reason: 'normal' },
    );
    const root = mountOperator({ state }, storageServices(storage));
    click(buttonWith(root, en.settingsReset));
    const dialog = [...root.walk()].find((node) => node.tag === 'dialog' && node.open);
    const confirm =
      dialog === undefined ? undefined : buttonWith(dialog, en.settingsResetConfirmYes);
    click(confirm as FakeElement);
    // The reset carries the defaults to the next game...
    expect(createSettingsStore({ storage }).load()).toMatchObject({
      status: 'loaded',
      settings: { poolMin: 1, poolMax: 75, columnLabels: true },
    });
    // ...while this game keeps its pool, and the locked controls show that pool, not the reset
    // settings (#38 review): drawing from it still uses 100-199 without labels.
    expect(createGameStore({ storage, now: () => 0 }).load()).toMatchObject({
      status: 'loaded',
      state: { pool: { min: 100, max: 199, labels: null } },
    });
    const [min, max] = poolInputs(root);
    expect(min.value).toBe('100');
    expect(max.value).toBe('199');
    expect(labelsCheckbox(root).checked).toBe(false);
    expect(min.disabled).toBe(true);
    expect(max.disabled).toBe(true);
  });

  it('applies a typed range edit before the draw starts without a change event', () => {
    const storage = memoryStorage();
    const root = mountOperator({}, storageServices(storage));
    const [, max] = poolInputs(root);
    // The operator types a new highest number and clicks Draw right away: the focused input never
    // fires `change`, so the draw commits the draft itself (#38 review). 1-100 is 100 numbers:
    // five equal columns of 20 with the labels on.
    max.value = '100';
    click(buttonWith(root, en.drawStart));
    expect(createSettingsStore({ storage }).load()).toMatchObject({
      status: 'loaded',
      settings: { poolMin: 1, poolMax: 100, columnLabels: true },
    });
    expect(createGameStore({ storage, now: () => 0 }).load()).toMatchObject({
      status: 'loaded',
      state: { pool: { min: 1, max: 100, labels: ['B', 'I', 'N', 'G', 'O'] } },
    });
    // The draw went on from the new range: the button now offers to stop the spin.
    expect(buttonWith(root, en.drawStop).disabled).toBe(false);
    // The settings stayed closed: only a draw the pool edit holds reopens them (#125 review).
    expect(byClass(root, 'operator-settings')?.hidden).toBe(true);
  });

  it('reopens the settings when a rejected draft blocks the draw', () => {
    const storage = memoryStorage();
    const root = mountOperator({}, storageServices(storage));
    const [min] = poolInputs(root);
    const settingsSection = byClass(root, 'operator-settings');
    const settingsBtn = buttonWith(root, en.operatorSettings);
    expect(settingsSection?.hidden).toBe(true);
    // A rejected draft holds the draw (#38 review), and its notices live inside Settings: the
    // draw press reopens Settings instead of holding the draw with no visible reason (#125 review).
    min.value = '0';
    click(buttonWith(root, en.drawStart));
    expect(settingsSection?.hidden).toBe(false);
    expect(settingsBtn.attributes.get('aria-expanded')).toBe('true');
    expect(byClass(root, 'operator-pool-error')?.hidden).toBe(false);
    // Nothing was drawn or saved: the button still offers to start.
    expect(buttonWith(root, en.drawStart).disabled).toBe(false);
    expect(createSettingsStore({ storage }).load()).toEqual({ status: 'empty' });
    expect(createGameStore({ storage, now: () => 0 }).load()).toEqual({ status: 'empty' });
  });

  it('holds the draw while a rejected draft waits on the inputs', () => {
    const storage = memoryStorage();
    const root = mountOperator({}, storageServices(storage));
    const [min] = poolInputs(root);
    // A rejected draft stays on the inputs; a draw click commits the inputs rather than drawing
    // from the range the operator is replacing, so it holds the draw (#38 review).
    min.value = '0';
    click(buttonWith(root, en.drawStart));
    expect(byClass(root, 'operator-pool-error')?.hidden).toBe(false);
    expect(byClass(root, 'operator-pool-error')?.textContent).toBe(en.settingsPoolInvalid);
    expect(byClass(root, 'operator-pool-effective')?.textContent).toBe(
      en.settingsPoolEffective('1–75'),
    );
    // Nothing was drawn or saved: the button still offers to start.
    expect(buttonWith(root, en.drawStart).disabled).toBe(false);
    expect(createSettingsStore({ storage }).load()).toEqual({ status: 'empty' });
    expect(createGameStore({ storage, now: () => 0 }).load()).toEqual({ status: 'empty' });
  });

  it('keeps the reset defaults when the undrawn game draws after a reset and an undo', () => {
    const storage = memoryStorage();
    // A drawn game over an unlabeled 100-199 pool: the reset below carries the defaults to the
    // next game while this game keeps its pool (#125 review).
    const state = recordDraw(
      createGameState({ settings: { poolMin: 100, poolMax: 199, columnLabels: false } }),
      { number: 150, label: null, timestamp: 0, effect: 'simple', reason: 'normal' },
    );
    const root = mountOperator({ state }, storageServices(storage));
    click(buttonWith(root, en.settingsReset));
    const dialog = [...root.walk()].find((node) => node.tag === 'dialog' && node.open);
    const confirm =
      dialog === undefined ? undefined : buttonWith(dialog, en.settingsResetConfirmYes);
    click(confirm as FakeElement);
    // Undo the draw: the controls become editable again, showing the pool the game draws from.
    click(buttonWith(root, en.undo));
    const undoDialog = [...root.walk()].find((node) => node.tag === 'dialog' && node.open);
    const undoConfirm =
      undoDialog === undefined ? undefined : buttonWith(undoDialog, en.undoConfirmYes);
    click(undoConfirm as FakeElement);
    const [min, max] = poolInputs(root);
    expect(min.value).toBe('100');
    expect(max.value).toBe('199');
    // Press Draw without editing anything: the inputs match the pool in effect, so the press is
    // not an edit, and the reset defaults must survive for the next game rather than be
    // overwritten by the game's pool (#125 review).
    click(buttonWith(root, en.drawStart));
    expect(createSettingsStore({ storage }).load()).toMatchObject({
      status: 'loaded',
      settings: { poolMin: 1, poolMax: 75, columnLabels: true },
    });
    expect(createGameStore({ storage, now: () => 0 }).load()).toMatchObject({
      status: 'loaded',
      state: { pool: { min: 100, max: 199, labels: null } },
    });
    // The draw went on from the pool in effect: the button now offers to stop the spin.
    expect(buttonWith(root, en.drawStop).disabled).toBe(false);
  });

  it('commits a typed pool edit before switching to single-screen mode', () => {
    const storage = memoryStorage();
    const root = mountOperator({}, storageServices(storage));
    const [, max] = poolInputs(root);
    // The operator types a new highest number and clicks Single-screen mode right away: the
    // focused input never fires `change`, so the switch commits the draft itself instead of
    // discarding it (#125 review). 1-100 is 100 numbers: five equal columns of 20.
    max.value = '100';
    click(buttonWith(root, en.operatorSingleScreen));
    expect(mountSingleView).toHaveBeenCalledOnce();
    const handedOver = mountSingleView.mock.calls[0]?.[3] as GameState | undefined;
    expect(handedOver?.pool).toMatchObject({ min: 1, max: 100 });
    expect(createSettingsStore({ storage }).load()).toMatchObject({
      status: 'loaded',
      settings: { poolMin: 1, poolMax: 100, columnLabels: true },
    });
  });

  it('holds the switch to single-screen mode on a rejected pool draft', () => {
    const storage = memoryStorage();
    const root = mountOperator({}, storageServices(storage));
    const [min] = poolInputs(root);
    const settingsSection = byClass(root, 'operator-settings');
    expect(settingsSection?.hidden).toBe(true);
    // The switch disposes the operator view, draft and notices and all, so a rejected draft holds
    // the switch the way it holds the draw (#38 review) instead of letting the draft slip away
    // past the guard; Settings reopens so the notice is not hidden with the old view (#125 review).
    min.value = '0';
    click(buttonWith(root, en.operatorSingleScreen));
    expect(mountSingleView).not.toHaveBeenCalled();
    expect(settingsSection?.hidden).toBe(false);
    expect(byClass(root, 'operator-pool-error')?.hidden).toBe(false);
    expect(byClass(root, 'operator-pool-error')?.textContent).toBe(en.settingsPoolInvalid);
    expect(createSettingsStore({ storage }).load()).toEqual({ status: 'empty' });
    expect(createGameStore({ storage, now: () => 0 }).load()).toEqual({ status: 'empty' });
  });

  it('commits a typed pool edit when the new-game button opens the dialog', () => {
    const storage = memoryStorage();
    const root = mountOperator({}, storageServices(storage));
    const [, max] = poolInputs(root);
    // The operator types a new highest number and clicks Start new game right away: the focused
    // input never fires `change`, so the button commits the edit before the dialog opens, and the
    // new game draws from the committed range (#38 decision). 1-100 is 100 numbers: five equal
    // columns of 20 with the labels on.
    const doc = globalThis.document as unknown as { activeElement: FakeElement | null };
    doc.activeElement = max;
    max.value = '100';
    click(buttonWith(root, en.newGame));
    expect(createSettingsStore({ storage }).load()).toMatchObject({
      status: 'loaded',
      settings: { poolMin: 1, poolMax: 100, columnLabels: true },
    });
    const dialog = [...root.walk()].find((node) => node.tag === 'dialog' && node.open);
    const confirm = dialog === undefined ? undefined : buttonWith(dialog, en.newGameConfirmYes);
    click(confirm as FakeElement);
    expect(createGameStore({ storage, now: () => 0 }).load()).toMatchObject({
      status: 'loaded',
      state: { pool: { min: 1, max: 100, labels: ['B', 'I', 'N', 'G', 'O'] } },
    });
  });

  it('opens the new-game dialog over a rejected draft and keeps the draft on cancel', () => {
    const storage = memoryStorage();
    const root = mountOperator({}, storageServices(storage));
    const [min] = poolInputs(root);
    // A rejected draft does not block the dialog, and cancelling keeps the draft for the
    // operator to fix or reset (#38 decision).
    min.value = '0';
    fire(min, 'change');
    expect(byClass(root, 'operator-pool-error')?.hidden).toBe(false);
    click(buttonWith(root, en.newGame));
    const dialog = [...root.walk()].find((node) => node.tag === 'dialog' && node.open);
    expect(dialog).toBeDefined();
    const cancel = dialog === undefined ? undefined : buttonWith(dialog, en.cancel);
    click(cancel as FakeElement);
    expect(min.value).toBe('0');
    expect(byClass(root, 'operator-pool-error')?.hidden).toBe(false);
    expect(byClass(root, 'operator-pool-effective')?.hidden).toBe(false);
    expect(createSettingsStore({ storage }).load()).toEqual({ status: 'empty' });
    expect(createGameStore({ storage, now: () => 0 }).load()).toEqual({ status: 'empty' });
  });

  it('drops a rejected draft and refills the controls on a confirmed new game', () => {
    const storage = memoryStorage();
    const root = mountOperator({}, storageServices(storage));
    const [min, max] = poolInputs(root);
    // A rejected draft with the focus on the lowest-number input: closing the dialog gives the
    // focus back to the input, which `refreshSettings` then leaves alone, so the new game must
    // refill the controls explicitly (#38 decision).
    min.value = '0';
    fire(min, 'change');
    expect(byClass(root, 'operator-pool-error')?.hidden).toBe(false);
    const doc = globalThis.document as unknown as { activeElement: FakeElement | null };
    doc.activeElement = min;
    click(buttonWith(root, en.newGame));
    const dialog = [...root.walk()].find((node) => node.tag === 'dialog' && node.open);
    const confirm = dialog === undefined ? undefined : buttonWith(dialog, en.newGameConfirmYes);
    click(confirm as FakeElement);
    // The new game draws from the settings pool, and the controls show that pool again: the
    // draft and its notices are gone even with the focus on the input.
    expect(min.value).toBe('1');
    expect(max.value).toBe('75');
    expect(labelsCheckbox(root).checked).toBe(true);
    expect(byClass(root, 'operator-pool-error')?.hidden).toBe(true);
    expect(byClass(root, 'operator-pool-effective')?.hidden).toBe(true);
    expect(createGameStore({ storage, now: () => 0 }).load()).toMatchObject({
      status: 'loaded',
      state: { pool: { min: 1, max: 75, labels: ['B', 'I', 'N', 'G', 'O'] } },
    });
  });
});
