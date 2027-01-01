import { afterEach, describe, expect, it, vi } from 'vitest';
import { createGameState, recordDraw, setDisplayMode, type GameState } from '../core';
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
function mountOperator(options: OperatorViewOptions = {}): FakeElement {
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
  mountOperatorView(root as unknown as HTMLElement, en, testServices(), options);
  return root;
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

  /** The button with the given text, and a click that runs its listeners. */
  const buttonWith = (root: FakeElement, text: string): FakeElement => {
    const found = [...root.walk()].find(
      (node) => node.tag === 'button' && node.textContent === text,
    );
    if (found === undefined) {
      throw new Error(`no "${text}" button`);
    }
    return found;
  };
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
        createGameState({ pool: { min: 1, max: 2_000 }, settings: { minSpinMs: 0 } }),
      ),
      mode,
    );

  interface Sent {
    readonly type: string;
    readonly payload?: Record<string, unknown>;
  }

  /**
   * The view over a projection link whose window records what it is sent, as the tests in
   * `operatorLink.test.ts` drive a link, so the test can read the page messages.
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
