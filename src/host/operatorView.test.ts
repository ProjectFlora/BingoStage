import { afterEach, describe, expect, it, vi } from 'vitest';
import { createGameState } from '../core';
import { en } from '../i18n/messages/en';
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
