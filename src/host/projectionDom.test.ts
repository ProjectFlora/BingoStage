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
  readonly dataset: Record<string, string> = {};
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

  constructor(readonly tag: string) {}

  setAttribute(name: string, value: string) {
    this.attributes.set(name, value);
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
  vi.stubGlobal('document', {
    createElement: (tag: string) => new FakeNode(tag),
    createTextNode: (text: string) => Object.assign(new FakeNode('#text'), { textContent: text }),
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
  return { root, dom, liveRegions };
}

function screen(overrides: Partial<ProjectionScreen> = {}): ProjectionScreen {
  return {
    current: { label: 'B', number: 7 },
    message: '',
    effect: false,
    reachHighlight: false,
    announcement: 'B 7',
    status: '',
    recent: [],
    displayMode: '',
    digits: 2,
    board: null,
    boardPage: null,
    boardGrid: null,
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
});

describe('the reach highlight mark', () => {
  it('marks the root while the screen has a highlight, and clears it after', () => {
    const { root, dom } = setupDom();
    dom.show(screen({ reachHighlight: true }));
    expect(root.dataset.reachHighlight).toBe('true');
    dom.show(screen());
    expect(root.dataset.reachHighlight).toBeUndefined();
  });
});
