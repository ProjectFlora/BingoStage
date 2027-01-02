import { afterEach, describe, expect, it, vi } from 'vitest';
import { en } from '../i18n/messages/en';
import { buildNumberBoard } from './numberBoard';
import { createProjectionDom, nextFit } from './projectionDom';
import type { ProjectionScreen } from './projectionRenderer';

describe('nextFit', () => {
  const box = { width: 800, height: 600 };

  it('keeps content that fits', () => {
    expect(nextFit(1, box, { width: 800, height: 600 })).toBeNull();
    expect(nextFit(0.5, box, { width: 800, height: 600 })).toBeNull();
  });

  it('scales down by the tighter of the two directions, with a margin', () => {
    expect(nextFit(1, box, { width: 800, height: 750 })).toBeCloseTo(0.8 * 0.97);
    expect(nextFit(1, box, { width: 1000, height: 750 })).toBeCloseTo(0.8 * 0.97);
  });

  it('scales from the current fit', () => {
    expect(nextFit(0.5, box, { width: 800, height: 1200 })).toBeCloseTo(0.25 * 0.97);
  });
});

/**
 * Just enough of a DOM element for the projection layout: a tree of nodes with the attributes,
 * text, and styles the layout writes. The tests run without a browser DOM.
 */
class FakeNode {
  readonly children: FakeNode[] = [];
  parent: FakeNode | null = null;
  className = '';
  id = '';
  hidden = false;
  textContent = '';
  /**
   * Every dataset write and attribute mutation this node took, in order. The tests count them to
   * check how much DOM work the scrolling recap does per frame (#117).
   */
  readonly writes: string[] = [];
  readonly dataset: Record<string, string>;
  readonly attributes = new Map<string, string>();
  /** The custom properties written with `style.setProperty`, for the tests. */
  readonly styleProperties = new Map<string, string>();
  readonly style = {
    setProperty: (name: string, value: string) => {
      this.styleProperties.set(name, value);
    },
  };
  readonly clientWidth = 0;
  readonly clientHeight = 0;
  readonly scrollWidth = 0;
  readonly scrollHeight = 0;

  constructor(readonly tag: string) {
    const dataset: Record<string, string> = {};
    this.dataset = new Proxy(dataset, {
      set: (target, key, value) => {
        target[key as string] = value as string;
        this.writes.push(`dataset:${String(key)}=${String(value)}`);
        return true;
      },
      deleteProperty: (target, key) => {
        delete target[key as string];
        this.writes.push(`dataset:${String(key)}=removed`);
        return true;
      },
    });
  }

  setAttribute(name: string, value: string) {
    this.attributes.set(name, value);
    this.writes.push(`attribute:${name}=${value}`);
  }

  removeAttribute(name: string) {
    this.attributes.delete(name);
    this.writes.push(`attribute:${name}=removed`);
  }

  append(...nodes: FakeNode[]) {
    for (const node of nodes) {
      node.parent = this;
      this.children.push(node);
    }
  }

  replaceChildren(...nodes: FakeNode[]) {
    this.children.length = 0;
    this.append(...nodes);
  }

  /** This node and every node below it, depth first. */
  *walk(): Generator<FakeNode> {
    yield this;
    for (const child of this.children) {
      yield* child.walk();
    }
  }

  /** The nodes above this one, nearest first. */
  *ancestors(): Generator<FakeNode> {
    for (let node = this.parent; node !== null; node = node.parent) {
      yield node;
    }
  }
}

function setupDom() {
  const documentListeners = new Map<string, Array<() => void>>();
  vi.stubGlobal('document', {
    createElement: (tag: string) => new FakeNode(tag),
    createTextNode: (text: string) => Object.assign(new FakeNode('#text'), { textContent: text }),
    addEventListener: (type: string, listener: () => void) => {
      const listeners = documentListeners.get(type) ?? [];
      listeners.push(listener);
      documentListeners.set(type, listeners);
    },
    removeEventListener: (type: string, listener: () => void) => {
      const listeners = documentListeners.get(type) ?? [];
      documentListeners.set(
        type,
        listeners.filter((registered) => registered !== listener),
      );
    },
  });
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  const root = new FakeNode('div');
  const dom = createProjectionDom(root as unknown as HTMLElement, en);
  const liveRegions = [...root.walk()].filter((node) => node.attributes.has('aria-live'));
  return {
    root,
    dom,
    liveRegions,
    /** Fires the document's listeners for `type`, as the browser would. */
    dispatch: (type: string) => {
      for (const listener of documentListeners.get(type) ?? []) {
        listener();
      }
    },
    listenerCount: (type: string) => (documentListeners.get(type) ?? []).length,
  };
}

function screen(overrides: Partial<ProjectionScreen> = {}): ProjectionScreen {
  return {
    current: { label: 'B', number: 7 },
    message: '',
    effect: false,
    announcement: 'B 7',
    status: '',
    recent: [],
    displayMode: '',
    digits: 2,
    board: null,
    boardPage: null,
    boardGrid: null,
    recap: null,
    ...overrides,
  };
}

/** The board section and the page indicator element of a mounted layout. */
function boardAndIndicator(root: FakeNode) {
  const board = [...root.walk()].find((node) => node.className === 'projection-board');
  const indicator = [...root.walk()].find((node) => node.className === 'projection-board-page');
  if (board === undefined || indicator === undefined) {
    throw new Error('no board or page indicator');
  }
  return { board, indicator };
}

/**
 * Stubs `requestAnimationFrame`/`cancelAnimationFrame` with a queue the test drives by hand, so the
 * recap's scroll loop runs on a clock the test controls (#117).
 */
function stubFrames() {
  const callbacks = new Map<number, (time: number) => void>();
  let nextId = 1;
  let now = 0;
  vi.stubGlobal('requestAnimationFrame', (callback: (time: number) => void) => {
    const id = nextId++;
    callbacks.set(id, callback);
    return id;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => {
    callbacks.delete(id);
  });
  return {
    /** Advances the clock by `ms` and runs the frames scheduled so far. */
    tick(ms: number) {
      now += ms;
      const pending = [...callbacks.values()];
      callbacks.clear();
      for (const callback of pending) {
        callback(now);
      }
    },
  };
}

/** The recap section, its list, and helpers to read its items and the active one (#117). */
function recapEls(root: FakeNode) {
  const section = [...root.walk()].find((node) => node.className === 'projection-recap');
  const list = [...root.walk()].find((node) => node.className === 'projection-recap-list');
  if (section === undefined || list === undefined) {
    throw new Error('no recap section or list');
  }
  return {
    section,
    list,
    items: () => list.children.filter((node) => node.className === 'projection-recap-item'),
    activeIndex: () => list.children.findIndex((node) => node.dataset.active === 'true'),
    /** The text of an item and everything below it, as the layout would read it. */
    text: (node: FakeNode) => [...node.walk()].map((part) => part.textContent).join(''),
  };
}

const recapItem = (number: number, label: string | null = null) => ({ number, label });

describe('createProjectionDom', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('has a single live region', () => {
    const { liveRegions } = setupDom();
    expect(liveRegions).toHaveLength(1);
    expect(liveRegions[0]?.attributes.get('aria-live')).toBe('polite');
  });

  it('keeps the live region out of the main column, which the full-screen board hides', () => {
    // The stylesheet hides `.projection-main` in the board display mode, and the effect stage and
    // the current number are hidden from screen readers. The region must be under none of them.
    const { root, dom, liveRegions } = setupDom();
    dom.setDisplayMode('board');
    dom.show(screen({ effect: true, announcement: en.projectionDrawing }));
    dom.show(screen({ effect: true, announcement: 'B 7' }));

    expect(liveRegions).toHaveLength(1);
    const region = liveRegions[0]!;
    expect(region.parent).toBe(root);
    expect(region.textContent).toBe('B 7');
    for (const ancestor of region.ancestors()) {
      expect(ancestor.className).not.toContain('projection-main');
      expect(ancestor.hidden).toBe(false);
      expect(ancestor.attributes.get('aria-hidden')).not.toBe('true');
    }
  });

  it('shows and announces a notice, which stays when the screen changes (#130)', () => {
    const { root, dom, liveRegions } = setupDom();
    const notice = [...root.walk()].find((node) => node.className === 'projection-notice')!;
    dom.show(screen());
    expect(notice.hidden).toBe(true);

    dom.showNotice(en.projectionOperatorClosed);
    expect(notice.hidden).toBe(false);
    expect(notice.textContent).toBe(en.projectionOperatorClosed);
    expect(liveRegions[0]?.textContent).toBe(en.projectionOperatorClosed);
    // Outside the main column and the board, so that it shows in both display modes.
    expect(notice.parent).toBe(root);

    dom.show(screen());
    expect(notice.hidden).toBe(false);
  });

  it('places the recap before the notice, so both keep their grid rows when they show together', () => {
    stubFrames();
    const { root, dom } = setupDom();
    const three = [recapItem(1), recapItem(2), recapItem(3)];
    dom.show(screen({ recap: { items: three, playing: false, speed: 1, step: null } }));
    dom.showNotice(en.projectionOperatorClosed);

    // The notice takes a grid row of its own below the recap: with the notice first it would take
    // the flexible row and push the recap into an implicit zero-height row that hides the numbers.
    const order = root.children.map((child) => child.className);
    const recapIndex = order.indexOf('projection-recap');
    const noticeIndex = order.indexOf('projection-notice');
    expect(recapIndex).toBeGreaterThanOrEqual(0);
    expect(noticeIndex).toBeGreaterThan(recapIndex);
  });

  describe('the page indicator (#64)', () => {
    const board = buildNumberBoard({ min: 1, max: 2_000, labels: null }, [], null);

    it('shows the indicator text while the board has a page, and hides it otherwise', () => {
      const { root, dom } = setupDom();
      const { board: section, indicator } = boardAndIndicator(root);

      dom.show(screen({ board, boardPage: { index: 1, count: 7 } }));
      expect(indicator.hidden).toBe(false);
      expect(indicator.textContent).toBe(en.boardPageIndicator(2, 7));
      // The stylesheet reserves the indicator's strip in the board's padding then.
      expect(section.dataset.paged).toBe('true');

      dom.show(screen({ board }));
      expect(indicator.hidden).toBe(true);
      expect(section.dataset.paged).toBeUndefined();
    });

    it('starts hidden before any board shows', () => {
      const { root } = setupDom();
      const { indicator } = boardAndIndicator(root);
      expect(indicator.hidden).toBe(true);
    });

    it('takes the full-screen grid from the screen, and the compact one from the board', () => {
      const { root, dom } = setupDom();
      const { board: section } = boardAndIndicator(root);

      dom.show(screen({ board, boardGrid: { columns: 10, rows: 15 } }));
      expect(section.styleProperties.get('--board-full-cols')).toBe('10');
      expect(section.styleProperties.get('--board-full-rows')).toBe('15');
      // The compact board keeps its own grid: the 2,000-number pool shapes to the tall slot.
      expect(section.styleProperties.get('--board-compact-cols')).toBe('30');
      expect(section.styleProperties.get('--board-compact-rows')).toBe('67');
    });
  });

  describe('the scrolling recap (#117)', () => {
    const three = [recapItem(1), recapItem(2), recapItem(3)];

    it('is hidden until a recap arrives, then shown with its items and marked on the root', () => {
      stubFrames();
      const { root, dom } = setupDom();
      const { section, items } = recapEls(root);
      expect(section.hidden).toBe(true);

      dom.show(screen({ recap: { items: three, playing: false, speed: 1, step: null } }));
      expect(section.hidden).toBe(false);
      expect(items()).toHaveLength(3);
      expect(root.dataset.recap).toBe('true');
    });

    it('hides again and clears the root mark when the recap ends', () => {
      stubFrames();
      const { root, dom } = setupDom();
      const { section, items } = recapEls(root);
      dom.show(screen({ recap: { items: three, playing: false, speed: 1, step: null } }));
      expect(section.hidden).toBe(false);

      dom.show(screen({ recap: null }));
      expect(section.hidden).toBe(true);
      expect(root.dataset.recap).toBe('false');
      expect(items()).toHaveLength(3);
    });

    it('marks the first item active while paused', () => {
      stubFrames();
      const { root, dom } = setupDom();
      const { activeIndex } = recapEls(root);
      dom.show(screen({ recap: { items: three, playing: false, speed: 1, step: null } }));
      expect(activeIndex()).toBe(0);
    });

    it('advances the active item as it plays, and wraps after the last number', () => {
      const frames = stubFrames();
      const { root, dom } = setupDom();
      const { activeIndex } = recapEls(root);
      dom.show(screen({ recap: { items: three, playing: true, speed: 1, step: null } }));

      frames.tick(16); // first frame sets the clock; nothing moves yet
      expect(activeIndex()).toBe(0);
      frames.tick(2000); // 2 s at speed 1 = one row
      expect(activeIndex()).toBe(1);
      frames.tick(2000);
      expect(activeIndex()).toBe(2);
      frames.tick(2000); // past the last number: the next pass starts over
      expect(activeIndex()).toBe(0);
    });

    it('does not advance while paused', () => {
      const frames = stubFrames();
      const { root, dom } = setupDom();
      const { activeIndex } = recapEls(root);
      dom.show(screen({ recap: { items: three, playing: false, speed: 1, step: null } }));
      frames.tick(16);
      frames.tick(10_000);
      expect(activeIndex()).toBe(0);
    });

    it('does not count paused time when playback resumes after suspended frames', () => {
      const frames = stubFrames();
      const { root, dom } = setupDom();
      const { activeIndex } = recapEls(root);
      const ten = Array.from({ length: 10 }, (_, index) => recapItem(index + 1));
      dom.show(screen({ recap: { items: ten, playing: false, speed: 1, step: null } }));
      frames.tick(16); // The loop keeps ticking while paused; the first frame sets the clock.

      // The window is hidden or minimized: `requestAnimationFrame` is suspended, so no frames
      // fire. The operator resumes the recap while it is still hidden.
      dom.show(screen({ recap: { items: ten, playing: true, speed: 1, step: null } }));

      // The first frame after the window returns carries the whole elapsed interval. The paused
      // time is not scrolling time: the position stays where it was held.
      frames.tick(10_000);
      expect(activeIndex()).toBe(0);
      // The scroll then continues from the held position: 2 s at speed 1 = one row.
      frames.tick(2000);
      expect(activeIndex()).toBe(1);
    });

    it('holds the position when the window returns while the recap is playing', () => {
      const frames = stubFrames();
      const { root, dom, dispatch } = setupDom();
      const { activeIndex } = recapEls(root);
      const ten = Array.from({ length: 10 }, (_, index) => recapItem(index + 1));
      dom.show(screen({ recap: { items: ten, playing: true, speed: 1, step: null } }));
      frames.tick(16); // The first frame sets the clock.
      frames.tick(2000); // 2 s at speed 1 = one row.
      expect(activeIndex()).toBe(1);

      // The window is hidden or minimized while the recap keeps playing: `requestAnimationFrame`
      // is suspended, so no frames fire and the clock holds its last value.
      dispatch('visibilitychange');

      // The first frame after the window returns would carry the whole hidden interval at once
      // (5 rows at speed 1 in 10 s), skipping numbers. The clock reset holds the position.
      frames.tick(10_000);
      expect(activeIndex()).toBe(1);

      // The scroll then continues from the held position: 2 s at speed 1 = one row.
      frames.tick(2000);
      expect(activeIndex()).toBe(2);
    });

    it('advances at most one number after a long visible frame gap', () => {
      const frames = stubFrames();
      const { root, dom, liveRegions } = setupDom();
      const { activeIndex } = recapEls(root);
      const ten = Array.from({ length: 10 }, (_, index) => recapItem(index + 1));
      dom.show(screen({ recap: { items: ten, playing: true, speed: 3, step: null } }));
      frames.tick(16); // The first frame sets the clock.

      // The main thread stalled for 2 s while the window stayed visible: the next callback's
      // interval covers the stall, which at speed 3 is 3 rows, and would carry three numbers
      // past the band without marking or announcing them. The bound lets one callback advance
      // at most one row, so playback continues from where it stopped.
      frames.tick(2000);
      expect(activeIndex()).toBe(1);
      expect(liveRegions[0]?.textContent).toBe('2');

      // The numbers after the gap scroll through one at a time as playback continues.
      frames.tick(2000);
      expect(activeIndex()).toBe(2);
      expect(liveRegions[0]?.textContent).toBe('3');
    });

    it('removes the visibility listener on dispose', () => {
      stubFrames();
      const { dom, listenerCount } = setupDom();
      expect(listenerCount('visibilitychange')).toBe(1);
      dom.dispose();
      expect(listenerCount('visibilitychange')).toBe(0);
    });

    it('scales the scroll by the speed multiplier', () => {
      const frames = stubFrames();
      const { root, dom } = setupDom();
      const { activeIndex } = recapEls(root);
      dom.show(screen({ recap: { items: three, playing: true, speed: 2, step: null } }));
      frames.tick(16);
      frames.tick(1000); // 1 s at speed 2 = one row
      expect(activeIndex()).toBe(1);
    });

    it('steps the active item while paused and clamps at both ends', () => {
      stubFrames();
      const { root, dom } = setupDom();
      const { activeIndex } = recapEls(root);
      const show = (delta: number, seq: number) =>
        dom.show(
          screen({
            recap: { items: three, playing: false, speed: 1, step: { delta, seq } },
          }),
        );

      show(1, 1);
      expect(activeIndex()).toBe(1);
      show(1, 2);
      expect(activeIndex()).toBe(2);
      show(1, 3); // clamped at the last number
      expect(activeIndex()).toBe(2);
      show(-1, 4);
      expect(activeIndex()).toBe(1);
      show(-1, 5);
      expect(activeIndex()).toBe(0);
      show(-1, 6); // clamped at the first number
      expect(activeIndex()).toBe(0);
    });

    it('applies each step once, by its sequence number', () => {
      stubFrames();
      const { root, dom } = setupDom();
      const { activeIndex } = recapEls(root);
      const recap = { items: three, playing: false, speed: 1, step: { delta: 1, seq: 1 } };
      dom.show(screen({ recap }));
      expect(activeIndex()).toBe(1);
      // The same step sequence shown again is not applied a second time.
      dom.show(screen({ recap }));
      expect(activeIndex()).toBe(1);
    });

    it('keeps the position when the same list is shown again, and restarts on a new list', () => {
      const frames = stubFrames();
      const { root, dom } = setupDom();
      const { activeIndex, items, text } = recapEls(root);
      dom.show(screen({ recap: { items: three, playing: true, speed: 1, step: null } }));
      frames.tick(16);
      frames.tick(2000);
      expect(activeIndex()).toBe(1);

      // The same list reference (an unrelated state sync): no rebuild, the position holds.
      dom.show(screen({ recap: { items: three, playing: true, speed: 1, step: null } }));
      expect(activeIndex()).toBe(1);

      // A different list (an undo or a new order): rebuild and restart at the first number.
      const other = [recapItem(9), recapItem(8), recapItem(7)];
      dom.show(screen({ recap: { items: other, playing: true, speed: 1, step: null } }));
      expect(text(items()[0]!)).toContain('9');
      expect(activeIndex()).toBe(0);
    });

    it('marks the active item with aria-current, and only the active one', () => {
      stubFrames();
      const { root, dom } = setupDom();
      const { items } = recapEls(root);
      dom.show(screen({ recap: { items: three, playing: false, speed: 1, step: null } }));
      expect(items()[0]!.attributes.get('aria-current')).toBe('true');
      expect(items()[1]!.attributes.has('aria-current')).toBe(false);

      // The mark follows the active item when a step moves it.
      dom.show(
        screen({
          recap: { items: three, playing: false, speed: 1, step: { delta: 1, seq: 1 } },
        }),
      );
      expect(items()[0]!.attributes.has('aria-current')).toBe(false);
      expect(items()[1]!.attributes.get('aria-current')).toBe('true');
    });

    it('announces the number in the read band as it changes, and only then', () => {
      stubFrames();
      const { dom, liveRegions } = setupDom();
      dom.show(screen({ recap: { items: three, playing: false, speed: 1, step: null } }));
      expect(liveRegions[0]?.textContent).toBe('1');

      // A state sync for another reason keeps the announced number: the draw announcement must
      // not clobber it while the recap shows.
      dom.show(
        screen({
          recap: { items: three, playing: false, speed: 1, step: null },
          announcement: 'B 7',
        }),
      );
      expect(liveRegions[0]?.textContent).toBe('1');

      // Stepping while paused announces the number it lands on.
      const stepped = screen({
        recap: { items: three, playing: false, speed: 1, step: { delta: 1, seq: 1 } },
      });
      dom.show(stepped);
      expect(liveRegions[0]?.textContent).toBe('2');

      // Showing the same position again does not announce a second number.
      dom.show(stepped);
      expect(liveRegions[0]?.textContent).toBe('2');
    });

    it('announces a labeled number with its column', () => {
      stubFrames();
      const { dom, liveRegions } = setupDom();
      dom.show(
        screen({ recap: { items: [recapItem(42, 'N')], playing: false, speed: 1, step: null } }),
      );
      expect(liveRegions[0]?.textContent).toBe(`${en.projectionColumnLabel('N')} 42`);
    });

    it('restores the screen announcement when the recap ends', () => {
      stubFrames();
      const { dom, liveRegions } = setupDom();
      dom.show(screen({ recap: { items: three, playing: false, speed: 1, step: null } }));
      expect(liveRegions[0]?.textContent).toBe('1');

      dom.show(screen({ announcement: 'B 7' }));
      expect(liveRegions[0]?.textContent).toBe('B 7');
    });

    it('writes each item its column label length, for the stylesheet to shrink it', () => {
      stubFrames();
      const { root, dom } = setupDom();
      const { items } = recapEls(root);
      const long = [recapItem(42, 'LONG LABEL'), recapItem(7, null)];
      dom.show(screen({ recap: { items: long, playing: false, speed: 1, step: null } }));
      // A long column label shrinks to its share of the row from its character count, so it never
      // pushes the enlarged number out of the screen; a label-less item counts as one character.
      expect(items()[0]!.styleProperties.get('--label-chars')).toBe('10');
      expect(items()[1]!.styleProperties.get('--label-chars')).toBe('1');
    });

    it('rewrites only the items around the band while it plays, however large the list', () => {
      const frames = stubFrames();
      const { root, dom } = setupDom();
      const { activeIndex, items, list } = recapEls(root);
      const many = Array.from({ length: 500 }, (_, index) => recapItem(index + 1));
      dom.show(screen({ recap: { items: many, playing: true, speed: 1, step: null } }));
      frames.tick(16); // the first frame sets the clock; the band holds the first number
      const written = () => items().reduce((sum, item) => sum + item.writes.length, 0);
      for (const item of items()) {
        item.writes.length = 0;
      }

      // A frame that stays inside the same row touches no item at all, while the scroll offset
      // still advances: walking the whole list every frame would rewrite all 500 items here.
      frames.tick(1000); // 1 s at speed 1 = half a row
      expect(activeIndex()).toBe(0);
      expect(written()).toBe(0);
      expect(list.styleProperties.get('--recap-position')).toBe('0.5');

      // Moving to the next number rewrites only the two items the band moves between.
      frames.tick(1000); // the second row starts
      expect(activeIndex()).toBe(1);
      expect(items()[0]!.writes).toEqual([
        'dataset:active=removed',
        'attribute:aria-current=removed',
      ]);
      expect(items()[1]!.writes).toEqual(['dataset:active=true', 'attribute:aria-current=true']);
      expect(written()).toBe(4);
    });
  });
});
