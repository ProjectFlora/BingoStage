/**
 * The Kusudama effect lifecycle, without a browser: a fake element and document,
 * fake timers, and fake animation frames, following `simpleEffect.test.ts`.
 */
import { describe, expect, it } from 'vitest';
import { en } from '../../i18n/messages/en';
import type { EffectInstance, EffectResult } from '../types';
import {
  createKusudamaEffect,
  KUSUDAMA_BANNER_DELAY_MS,
  KUSUDAMA_BANNER_MS,
  KUSUDAMA_GROW_MS,
  KUSUDAMA_SPLIT_MS,
  KUSUDAMA_STOP_MS,
  kusudamaEffect,
} from './kusudamaEffect';

/** Just the parts of an element the effect uses, so the tests need no DOM. */
class FakeElement {
  className = '';
  textContent: string | null = '';
  hidden = false;
  width = 0;
  height = 0;
  clientWidth = 0;
  clientHeight = 0;
  parent: FakeElement | null = null;
  readonly children: FakeElement[] = [];
  readonly attributes = new Map<string, string>();
  readonly styles = new Map<string, string>();
  readonly style = { setProperty: (name: string, value: string) => this.styles.set(name, value) };
  /** The 2D context a canvas element hands out; the effect only draws through it. */
  readonly context = new FakeContext();
  /** The layout rect the effect measures for the burst origin; the test sets it. */
  rect = { left: 0, top: 0, width: 0, height: 0 };

  constructor(
    readonly ownerDocument: FakeDocument,
    readonly tagName: string,
  ) {}

  append(child: FakeElement): void {
    child.parent = this;
    this.children.push(child);
  }

  remove(): void {
    const siblings = this.parent?.children;
    siblings?.splice(siblings.indexOf(this), 1);
    this.parent = null;
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
  }

  getContext(kind: string): FakeContext | null {
    return this.tagName === 'canvas' && kind === '2d' ? this.context : null;
  }

  getBoundingClientRect(): { left: number; top: number; width: number; height: number } {
    return this.rect;
  }

  find(className: string): FakeElement {
    const found = this.findAll(className)[0];
    if (found === undefined) {
      throw new Error(`no .${className}`);
    }
    return found;
  }

  findAll(className: string): FakeElement[] {
    return this.children.flatMap((child) => [
      ...(child.className.split(' ').includes(className) ? [child] : []),
      ...child.findAll(className),
    ]);
  }
}

/** Just the 2D context calls the effect and the confetti system make. */
class FakeContext {
  globalAlpha = 1;
  fillStyle = '';
  readonly transforms: number[][] = [];
  readonly translations: number[] = [];
  readonly rotations: number[] = [];
  clearRects = 0;
  readonly fillRects: number[] = [];

  setTransform(a: number, b: number, c: number, d: number, e: number, f: number): void {
    this.transforms.push([a, b, c, d, e, f]);
  }
  clearRect(): void {
    this.clearRects += 1;
  }
  save(): void {}
  restore(): void {}
  translate(x: number, y: number): void {
    this.translations.push(x, y);
  }
  rotate(radians: number): void {
    this.rotations.push(radians);
  }
  fillRect(): void {
    this.fillRects.push(1);
  }
}

class FakeDocument {
  readonly defaultView = { devicePixelRatio: 2 };

  createElement(tagName: string): FakeElement {
    return new FakeElement(this, tagName);
  }
}

/** Timers that run only when the test advances them. */
function fakeTimers() {
  let now = 0;
  let nextId = 1;
  const pending = new Map<number, { at: number; callback: () => void }>();
  return {
    deps: {
      setTimeout: (callback: () => void, ms: number) => {
        const id = nextId++;
        pending.set(id, { at: now + ms, callback });
        return id;
      },
      clearTimeout: (id: unknown) => {
        pending.delete(id as number);
      },
    },
    get pending() {
      return pending.size;
    },
    advance(ms: number) {
      now += ms;
      for (const [id, timer] of [...pending]) {
        if (timer.at <= now) {
          pending.delete(id);
          timer.callback();
        }
      }
    },
  };
}

/** Animation frames that run only when the test calls `run`. */
function fakeFrames() {
  let nextId = 1;
  const pending = new Map<number, (time: number) => void>();
  return {
    deps: {
      requestFrame: (callback: (time: number) => void) => {
        const id = nextId++;
        pending.set(id, callback);
        return id;
      },
      cancelFrame: (id: unknown) => {
        pending.delete(id as number);
      },
    },
    get pending() {
      return pending.size;
    },
    run(time: number) {
      const callbacks = [...pending.values()];
      pending.clear();
      for (const callback of callbacks) {
        callback(time);
      }
    },
  };
}

/** Lets promise callbacks run. */
const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

const G47: EffectResult = { number: 47, label: 'G', reason: 'normal' };

function setup(reducedMotion = false) {
  const timers = fakeTimers();
  const frames = fakeFrames();
  const doc = new FakeDocument();
  const container = doc.createElement('div');
  container.clientWidth = 800;
  container.clientHeight = 600;
  const effect = createKusudamaEffect({
    ...timers.deps,
    ...frames.deps,
    rng: () => 0.5,
  }).create({
    container: container as unknown as HTMLElement,
    messages: en,
    reducedMotion,
  });
  return { timers, frames, container, effect };
}

/** Requests a stop and records when it settles. */
function stop(effect: EffectInstance, result: EffectResult) {
  const state = { settled: false };
  void effect.requestStop(result).then(() => {
    state.settled = true;
  });
  return state;
}

describe('kusudamaEffect', () => {
  it('is the DOM effect with id "kusudama" and drum roll, pop, applause', () => {
    expect(kusudamaEffect.id).toBe('kusudama');
    expect(kusudamaEffect.rendering).toBe('dom');
    expect(kusudamaEffect.sounds).toEqual({ loop: 'drum-roll', stop: 'pop', reveal: 'applause' });
  });

  it('adds nothing to the container before start()', () => {
    const { container } = setup();
    expect(container.children).toHaveLength(0);
  });

  it('hangs the labelled ball on start(), with the banner hidden', () => {
    const { container, effect } = setup();
    effect.start();

    expect(container.children).toHaveLength(1);
    const stage = container.find('kusudama-stage');
    expect(stage.attributes.get('role')).toBe('img');
    expect(stage.attributes.get('aria-label')).toBe(en.effectDrawing);
    expect(container.find('kusudama-half--left')).toBeDefined();
    expect(container.find('kusudama-half--right')).toBeDefined();
    expect(container.find('kusudama-banner').hidden).toBe(true);
    expect(container.find('kusudama').className).not.toContain('kusudama--reduced');
  });

  it('switches the swing to the capped animation when the growth ends', () => {
    const { timers, container, effect } = setup();
    effect.start();
    const swing = container.find('kusudama-swing');
    expect(swing.className).toBe('kusudama-swing');
    expect(timers.pending).toBe(1);

    timers.advance(KUSUDAMA_GROW_MS - 1);
    expect(swing.className).toBe('kusudama-swing');

    timers.advance(1);
    expect(swing.className).toBe('kusudama-swing kusudama-swing--capped');
    expect(timers.pending).toBe(0);
  });

  it('lands on exactly the result and settles when the stop motion ends', async () => {
    const { timers, container, effect } = setup();
    effect.start();
    // Start from the capped phase, the state a long wait (6.4 s or more) leaves
    // the swing in when the stop comes.
    timers.advance(KUSUDAMA_GROW_MS);
    expect(container.find('kusudama-swing').className).toContain('kusudama-swing--capped');
    const stage = container.find('kusudama-stage');
    const state = stop(effect, G47);

    const banner = container.find('kusudama-banner');
    expect(banner.hidden).toBe(false);
    expect(container.find('kusudama-number').textContent).toBe('47');
    expect(container.find('kusudama-label').textContent).toBe('G');
    expect(container.find('kusudama-label').hidden).toBe(false);
    expect(container.find('kusudama').className).toContain('kusudama--stopping');
    const root = container.find('kusudama');
    expect(root.styles.get('--kusudama-split-ms')).toBe(`${KUSUDAMA_SPLIT_MS}ms`);
    expect(root.styles.get('--kusudama-banner-delay-ms')).toBe(`${KUSUDAMA_BANNER_DELAY_MS}ms`);
    expect(root.styles.get('--kusudama-banner-ms')).toBe(`${KUSUDAMA_BANNER_MS}ms`);
    // The stage stays visible during the stop motion: the halves fly apart from
    // the still-swinging ball, with no angle jump.
    expect(stage.hidden).toBe(false);

    timers.advance(KUSUDAMA_STOP_MS - 1);
    await flush();
    expect(state.settled).toBe(false);
    expect(stage.hidden).toBe(false);

    timers.advance(1);
    await flush();
    expect(state.settled).toBe(true);
    // Settling hides the stage, so the string cannot keep swinging behind the
    // settled banner.
    expect(stage.hidden).toBe(true);
    expect(container.find('kusudama-number').textContent).toBe('47');
  });

  it('settles on the static banner, so showing the slot again replays nothing', async () => {
    const { timers, container, effect } = setup();
    effect.start();
    stop(effect, G47);

    timers.advance(KUSUDAMA_STOP_MS);
    await flush();
    // The stopping class is gone with the hidden stage: the banner rests
    // unrolled and static, so a display-mode switch cannot replay the unroll
    // (#106).
    expect(container.find('kusudama').className).toBe('kusudama');
    expect(container.find('kusudama-stage').hidden).toBe(true);
  });

  it('hides the label badge when the result has no label', () => {
    const { container, effect } = setup();
    effect.start();
    stop(effect, { number: 100, label: null, reason: 'milestone' });

    expect(container.find('kusudama-number').textContent).toBe('100');
    expect(container.find('kusudama-label').hidden).toBe(true);
    expect(container.find('kusudama-label').textContent).toBe('');
  });

  it('passes the digit count to the CSS, so long numbers are sized to fit the banner', () => {
    for (const [value, digits] of [
      [7, '1'],
      [47, '2'],
      [100, '3'],
      [2000, '4'],
    ] as const) {
      const { container, effect } = setup(true);
      effect.start();
      stop(effect, { number: value, label: null, reason: 'normal' });
      expect(container.find('kusudama-number').styles.get('--kusudama-digits')).toBe(digits);
    }
  });

  it('fires the confetti burst on a canvas scaled by devicePixelRatio, and ends it', () => {
    const { frames, container, effect } = setup();
    effect.start();
    stop(effect, G47);

    // The backing store is the container size times the document's devicePixelRatio (2).
    const canvas = container.find('kusudama-confetti');
    expect(canvas.width).toBe(1600);
    expect(canvas.height).toBe(1200);
    expect(canvas.attributes.get('aria-hidden')).toBe('true');
    expect(canvas.context.transforms).toEqual([[2, 0, 0, 2, 0, 0]]);
    expect(frames.pending).toBe(1);

    // Run the frames past the longest particle life (2.4 s): the burst ends and no frame is left.
    for (let time = 0; time <= 3000; time += 50) {
      frames.run(time);
    }
    expect(frames.pending).toBe(0);
    expect(canvas.context.fillRects.length).toBeGreaterThan(0);
    expect(canvas.context.clearRects).toBeGreaterThan(0);
  });

  it('starts the burst at the rendered ball center, not at a fixed fraction of the slot', () => {
    const { frames, container, effect } = setup();
    effect.start();
    // A tall slot, 400×900 CSS px: cqmin is 4 px, so the ball (34cqmin wide,
    // hanging from 26cqmin) has its center 172 px below the top, while 42% of
    // the height would be 378 px.
    container.clientWidth = 400;
    container.clientHeight = 900;
    const canvas = container.find('kusudama-confetti');
    const ball = container.find('kusudama-ball');
    canvas.rect = { left: 0, top: 0, width: 400, height: 900 };
    ball.rect = { left: 132, top: 104, width: 136, height: 136 };

    stop(effect, G47);
    frames.run(0);

    // The first frame paints every particle at the burst origin.
    const [x, y] = canvas.context.translations;
    expect(x).toBe(200);
    expect(y).toBe(172);
  });

  it('starts the burst where the swing has carried the ball, off the centerline', () => {
    const { frames, container, effect } = setup();
    effect.start();
    container.clientWidth = 400;
    container.clientHeight = 900;
    const canvas = container.find('kusudama-confetti');
    const ball = container.find('kusudama-ball');
    canvas.rect = { left: 0, top: 0, width: 400, height: 900 };
    // The swing rotates the ball about the anchor at the top: at this angle the
    // rendered center sits right of the slot centerline and slightly higher.
    ball.rect = { left: 164, top: 100, width: 136, height: 136 };

    stop(effect, G47);
    frames.run(0);

    const [x, y] = canvas.context.translations;
    expect(x).toBe(232);
    expect(y).toBe(168);
  });

  it('settling with an active burst cancels the frame and clears the canvas', () => {
    const { timers, frames, container, effect } = setup();
    effect.start();
    stop(effect, G47);

    // The burst is still live: one frame ran, the next is pending.
    const canvas = container.find('kusudama-confetti');
    frames.run(0);
    expect(frames.pending).toBe(1);

    const clearRects = canvas.context.clearRects;
    timers.advance(KUSUDAMA_STOP_MS);

    // Settling stops the loop where it is: no pending frame, canvas cleared.
    expect(frames.pending).toBe(0);
    expect(canvas.context.clearRects).toBe(clearRects + 1);
  });

  it('cancels the growth when the stop comes early, and never switches to the capped swing', () => {
    const { timers, container, effect } = setup();
    effect.start();
    timers.advance(KUSUDAMA_GROW_MS / 2);
    stop(effect, G47);

    // Only the settle timer is left; the growth timer was cleared.
    expect(timers.pending).toBe(1);
    const swing = container.find('kusudama-swing');
    expect(swing.className).toBe('kusudama-swing');
    timers.advance(KUSUDAMA_GROW_MS);
    expect(swing.className).toBe('kusudama-swing');
  });

  it('with reduced motion, keeps the ball still and shows the result at once', async () => {
    const { timers, frames, container, effect } = setup(true);
    effect.start();
    expect(container.find('kusudama').className).toContain('kusudama--reduced');
    expect(timers.pending).toBe(0);

    const state = stop(effect, G47);
    await flush();

    expect(state.settled).toBe(true);
    expect(timers.pending).toBe(0);
    expect(frames.pending).toBe(0);
    expect(container.find('kusudama-stage').hidden).toBe(true);
    expect(container.find('kusudama-banner').hidden).toBe(false);
    expect(container.find('kusudama-number').textContent).toBe('47');
    // The canvas is never sized or drawn into.
    expect(container.find('kusudama-confetti').width).toBe(0);
  });

  it('dispose() before start() adds and removes nothing and throws nothing', () => {
    const { container, effect } = setup();
    effect.dispose();
    expect(container.children).toHaveLength(0);
  });

  it('dispose() during the suspense stops the swing timer', () => {
    const { timers, container, effect } = setup();
    effect.start();
    expect(timers.pending).toBe(1);
    effect.dispose();
    expect(timers.pending).toBe(0);
    expect(container.children).toHaveLength(0);
  });

  it('dispose() while landing cancels the timers and frames, and resolves the stop', async () => {
    const { timers, frames, container, effect } = setup();
    effect.start();
    const state = stop(effect, G47);
    frames.run(0);
    expect(frames.pending).toBe(1);

    effect.dispose();
    await flush();

    expect(state.settled).toBe(true);
    expect(timers.pending).toBe(0);
    expect(frames.pending).toBe(0);
    expect(container.children).toHaveLength(0);
  });
});
