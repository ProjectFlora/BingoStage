import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createGameState,
  createGameStore,
  type DrawReason,
  type GameState,
  type KeyValueStorage,
  recordDraw,
  setDisplayMode,
} from '../core';
import { en } from '../i18n/messages/en';
import { type OperatorLink } from './operatorLink';
import { mountOperatorView } from './operatorView';
import type { ToProjectionMessage } from './protocol';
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

/** A game over the pool 1-3, without a minimum spin, that has drawn `numbers`. */
function gameWith(numbers: readonly number[], reason: DrawReason = 'normal'): GameState {
  return numbers.reduce(
    (state, number) =>
      recordDraw(state, { number, label: null, timestamp: 0, effect: 'simple', reason }),
    createGameState({ pool: { min: 1, max: 3 }, settings: { minSpinMs: 0 } }),
  );
}

describe('undoing the last draw in the operator window (#33)', () => {
  let storage: KeyValueStorage;
  let root: FakeElement;
  const play = vi.fn();

  const savedState = (): GameState => {
    const result = createGameStore({ storage, now: () => 0 }).load();
    if (result.status !== 'loaded') {
      throw new Error(`no saved game: ${result.status}`);
    }
    return result.state;
  };

  const mount = (state: GameState, link?: OperatorLink): void => {
    storage = memoryStorage();
    const store = createGameStore({ storage, now: () => 0 });
    store.save(state);
    const services: SessionServices = {
      store,
      settingsStore: null,
      sound: {
        preload: () => Promise.resolve(),
        unlock: () => Promise.resolve(),
        isUnlocked: () => true,
        play,
        loop: () => () => {},
        stopAll: () => {},
        setVolume: () => {},
        setMuted: () => {},
      },
      locale: 'en',
    };
    root = new FakeElement('div');
    mountOperatorView(root as unknown as HTMLElement, en, services, {
      state,
      ...(link === undefined ? {} : { existingLink: link }),
    });
  };

  /** A link that records the messages the view sends to it, for the board page tests (#64). */
  const recordingLink = (): { link: OperatorLink; sent: ToProjectionMessage[] } => {
    const sent: ToProjectionMessage[] = [];
    return {
      sent,
      link: {
        status: 'connected',
        projectionHidden: false,
        open: () => 'focused',
        send: (message) => {
          sent.push(message);
          return true;
        },
        syncState: () => true,
        setStateSource: () => {},
        onStatusChange: () => () => {},
        onProjectionHiddenChange: () => () => {},
        onMessage: () => () => {},
        dispose: () => {},
      },
    };
  };

  /** Clicks "Undo" and returns the confirmation it opens. */
  const openUndo = (): FakeElement => {
    root.button(en.undo).click();
    const opened = root.all().find((node) => node.tag === 'dialog' && node.open);
    if (opened === undefined) {
      throw new Error('"Undo" opened no confirmation');
    }
    return opened;
  };

  const undo = (): void => openUndo().button(en.undoConfirmYes).click();

  beforeEach(() => {
    play.mockClear();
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
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('is disabled before the first draw', () => {
    mount(gameWith([]));
    expect(root.button(en.undo).disabled).toBe(true);
  });

  it('asks first, naming the draw, and changes nothing on Cancel', () => {
    const state = gameWith([1, 2]);
    mount(state);
    expect(root.button(en.undo).disabled).toBe(false);
    const dialog = openUndo();
    expect(dialog.all().map((node) => node.textContent)).toContain(en.undoConfirm(2, '2'));
    dialog.button(en.cancel).click();
    expect(dialog.open).toBe(false);
    expect(savedState()).toEqual(state);
  });

  it('takes back the last draw on confirm, saves the game, and plays no sound', () => {
    mount(gameWith([1, 2]));
    undo();
    expect(savedState()).toEqual(gameWith([1]));
    expect(play).not.toHaveBeenCalled();
    // The next confirmation names the draw that is now the last one.
    expect(
      openUndo()
        .all()
        .map((node) => node.textContent),
    ).toContain(en.undoConfirm(1, '1'));
  });

  it('is disabled again once every draw is undone', () => {
    mount(gameWith([1]));
    undo();
    expect(savedState().history).toEqual([]);
    expect(root.button(en.undo).disabled).toBe(true);
  });

  it('restores the reach reservation of an undone reach draw', () => {
    mount(gameWith([1], 'reach'));
    undo();
    expect(savedState().reachReserved).toBe(true);
  });

  it('is disabled during a draw', () => {
    mount(gameWith([1]));
    root.button(en.drawStart).click();
    expect(root.button(en.undo).disabled).toBe(true);
    // No display is connected, so the stop ends the round at once.
    root.button(en.drawStop).click();
    expect(root.button(en.undo).disabled).toBe(false);
  });

  it('puts the number of a draw made in this window back in the pool', () => {
    mount(gameWith([1, 2]));
    const drawLast = () => {
      root.button(en.drawStart).click();
      root.button(en.drawStop).click();
    };
    // 3 is the only number left, so the draw engine has none after it.
    drawLast();
    expect(savedState().history.map((draw) => draw.number)).toEqual([1, 2, 3]);
    expect(root.button(en.drawStart).disabled).toBe(true);
    undo();
    expect(root.button(en.drawStart).disabled).toBe(false);
    drawLast();
    expect(savedState().history.at(-1)).toMatchObject({ number: 3, round: 3 });
  });

  it('lifts the pinned board page when the last draw is undone (#64)', () => {
    // 1-2,000: 14 pages of 150. 1,900 is the latest on page 12; undoing it returns to 1,600,
    // whose page is 10.
    const state = setDisplayMode(
      recordDraw(
        recordDraw(createGameState({ pool: { min: 1, max: 2_000 }, settings: { minSpinMs: 0 } }), {
          number: 1_600,
          label: null,
          timestamp: 0,
          effect: 'simple',
          reason: 'normal',
        }),
        { number: 1_900, label: null, timestamp: 1, effect: 'simple', reason: 'normal' },
      ),
      'board',
    );
    const { link, sent } = recordingLink();
    mount(state, link);
    // The mount hands the link the page of the latest number.
    expect(sent).toEqual([{ type: 'board-page', payload: { page: 12 } }]);

    // The operator pins the last page.
    root.button(en.boardNextPage).click();
    expect(sent.at(-1)).toMatchObject({ type: 'board-page', payload: { page: 13 } });

    undo();
    // The undo changes the settled latest: the pin lifts and the page of 1,600 shows.
    expect(sent.at(-1)).toMatchObject({ type: 'board-page', payload: { page: 10 } });
  });
});
