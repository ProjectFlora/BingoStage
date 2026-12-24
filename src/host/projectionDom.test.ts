import { afterEach, describe, expect, it, vi } from 'vitest';
import { en } from '../i18n/messages/en';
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
  readonly style = { setProperty: () => {} };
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
    announcement: 'B 7',
    status: '',
    recent: [],
    displayMode: '',
    digits: 2,
    board: null,
    ...overrides,
  };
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
});
