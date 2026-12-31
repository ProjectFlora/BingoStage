/**
 * The Fireworks effect lifecycle, without a browser: a fake element and
 * document, fake timers, and fake animation frames, following
 * `kusudamaEffect.test.ts`.
 */
import { describe, expect, it } from 'vitest';
import { en } from '../../i18n/messages/en';
import {
  resolveEffectSounds,
  type EffectInstance,
  type EffectResult,
  type TimedSound,
} from '../types';
import { FIREWORKS_SHELL_ANCHOR_Y } from './fireworks';
import {
  createFireworksEffect,
  FIREWORKS_BURST_MS,
  FIREWORKS_RESULT_DELAY_MS,
  FIREWORKS_RESULT_MS,
  FIREWORKS_SHELL_DELAY_MS,
  FIREWORKS_STOP_MS,
  fireworksEffect,
} from './fireworksEffect';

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

/** Just the 2D context calls the effect and the particle system make. */
class FakeContext {
  globalAlpha = 1;
  fillStyle: string | { readonly addColorStop: (offset: number, color: string) => void } = '';
  strokeStyle = '';
  lineWidth = 0;
  lineCap = '';
  readonly transforms: number[][] = [];
  clearRects = 0;
  readonly strokes: number[] = [];
  readonly arcs: number[] = [];
  readonly gradientRadii: number[] = [];
  private current: number[] = [];

  setTransform(a: number, b: number, c: number, d: number, e: number, f: number): void {
    this.transforms.push([a, b, c, d, e, f]);
  }
  clearRect(): void {
    this.clearRects += 1;
  }
  beginPath(): void {
    this.current = [];
  }
  moveTo(x: number, y: number): void {
    this.current.push(x, y);
  }
  lineTo(x: number, y: number): void {
    this.current.push(x, y);
  }
  stroke(): void {
    this.strokes.push(...this.current);
  }
  fillRect(): void {}
  arc(_x: number, _y: number, radius: number): void {
    this.arcs.push(radius);
  }
  fill(): void {}
  createRadialGradient(
    _x0: number,
    _y0: number,
    _r0: number,
    _x1: number,
    _y1: number,
    r1: number,
  ): { addColorStop: (offset: number, color: string) => void } {
    this.gradientRadii.push(r1);
    return { addColorStop: () => {} };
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
    /** The clock's current time in ms: the tests run their frame times on this same clock. */
    nowMs(): number {
      return now;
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

/**
 * `hidden` leaves the container at zero dimensions, as the projection view
 * keeps it until `show()` runs after `start()` returns.
 */
function setup(reducedMotion = false, hidden = false) {
  const timers = fakeTimers();
  const frames = fakeFrames();
  const doc = new FakeDocument();
  const container = doc.createElement('div');
  if (!hidden) {
    container.clientWidth = 800;
    container.clientHeight = 600;
  }
  const effect = createFireworksEffect({
    ...timers.deps,
    ...frames.deps,
    rng: () => 0.5,
    // The effect anchors the stop's moments on this clock; the tests run
    // their frame timestamps on the timer clock's time.
    now: () => timers.nowMs(),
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

describe('fireworksEffect', () => {
  it('is the canvas effect with id "fireworks" and the distant-pops, whistle, boom, chime sounds', () => {
    expect(fireworksEffect.id).toBe('fireworks');
    expect(fireworksEffect.rendering).toBe('canvas');
    const sounds = resolveEffectSounds(fireworksEffect.sounds, {});
    expect(sounds.loop).toBe('distant-pops');
    expect(sounds.reveal).toBe('chime');
    const stopSounds = sounds.stop as readonly TimedSound[];
    expect(stopSounds).toEqual([
      { sound: 'whistle', atMs: FIREWORKS_SHELL_DELAY_MS },
      { sound: 'boom', atMs: FIREWORKS_BURST_MS },
    ]);
    // Every timed sound is after the stop itself and before the settle, so an
    // at-once settle drops all of them and a normal landing hears them.
    for (const { atMs } of stopSounds) {
      expect(atMs).toBeGreaterThan(0);
      expect(atMs).toBeLessThan(FIREWORKS_STOP_MS);
    }
  });

  it('adds nothing to the container before start()', () => {
    const { container } = setup();
    expect(container.children).toHaveLength(0);
  });

  it('hangs the night stage on start(), with the canvas sized by devicePixelRatio', () => {
    const { frames, container, effect } = setup();
    effect.start();

    expect(container.children).toHaveLength(1);
    const stage = container.find('fireworks-stage');
    expect(stage.attributes.get('role')).toBe('img');
    expect(stage.attributes.get('aria-label')).toBe(en.effectDrawing);
    expect(container.find('fireworks-skyline--far')).toBeDefined();
    expect(container.find('fireworks-skyline--near')).toBeDefined();
    const canvas = container.find('fireworks-canvas');
    expect(canvas.attributes.get('aria-hidden')).toBe('true');
    // The backing store is the container size times the document's devicePixelRatio (2).
    expect(canvas.width).toBe(1600);
    expect(canvas.height).toBe(1200);
    expect(canvas.context.transforms).toEqual([[2, 0, 0, 2, 0, 0]]);
    // The result is reserved but empty, and the badge is hidden until the result.
    expect(container.find('fireworks-number').textContent).toBe('');
    expect(container.find('fireworks-label').hidden).toBe(true);
    expect(container.find('fireworks-mirror').attributes.get('aria-live')).toBe('polite');
    // The suspense loop runs.
    expect(frames.pending).toBe(1);
    expect(container.find('fireworks').className).not.toContain('fireworks--reduced');
  });

  it('draws the suspense fireworks on the frames', () => {
    const { frames, container, effect } = setup();
    effect.start();
    // 1.5 s of frames: the first launch is at 0.25 s and its burst at about
    // 0.875 s, so streaks and rocket heads are on the canvas by then.
    for (let time = 0; time <= 1500; time += 16.7) {
      frames.run(time);
    }
    const canvas = container.find('fireworks-canvas');
    expect(canvas.context.strokes.length).toBeGreaterThan(0);
    expect(frames.pending).toBe(1);
  });

  it('lands on exactly the result and settles when the stop sequence ends', async () => {
    const { timers, frames, container, effect } = setup();
    effect.start();
    const state = stop(effect, G47);

    const number = container.find('fireworks-number');
    const label = container.find('fireworks-label');
    expect(number.textContent).toBe('47');
    expect(number.styles.get('--fireworks-digits')).toBe('2');
    expect(label.textContent).toBe('G');
    expect(label.hidden).toBe(false);
    expect(container.find('fireworks-result').className).toContain('fireworks-result--landing');
    // The glow starts after the burst: the burst is at 1020 ms, the glow 350 ms later.
    const root = container.find('fireworks');
    expect(root.styles.get('--fireworks-result-delay-ms')).toBe(
      `${FIREWORKS_BURST_MS + FIREWORKS_RESULT_DELAY_MS}ms`,
    );
    expect(root.styles.get('--fireworks-result-ms')).toBe(`${FIREWORKS_RESULT_MS}ms`);
    // The stage stops announcing "Drawing…"; the mirror takes over at the settle.
    expect(container.find('fireworks-stage').attributes.get('aria-hidden')).toBe('true');
    expect(container.find('fireworks-mirror').textContent).toBe('');
    // The shell launch timer and the settle timer are pending; the loop keeps running.
    expect(timers.pending).toBe(2);
    expect(frames.pending).toBe(1);

    // The shell launches a beat after the stop.
    timers.advance(FIREWORKS_SHELL_DELAY_MS);
    expect(timers.pending).toBe(1);

    timers.advance(FIREWORKS_STOP_MS - FIREWORKS_SHELL_DELAY_MS - 1);
    await flush();
    expect(state.settled).toBe(false);

    timers.advance(1);
    await flush();
    expect(state.settled).toBe(true);
    // Settling stops the loop, clears the canvas, and announces the result.
    expect(frames.pending).toBe(0);
    expect(container.find('fireworks-mirror').textContent).toBe('G 47');
    expect(number.textContent).toBe('47');
    // The static skyline stays: the settled result rests over the night.
    expect(container.find('fireworks-stage').hidden).toBe(false);
  });

  it('settles on the static result, so showing the slot again replays nothing', async () => {
    const { timers, container, effect } = setup();
    effect.start();
    stop(effect, G47);
    expect(container.find('fireworks-result').className).toContain('fireworks-result--landing');

    timers.advance(FIREWORKS_STOP_MS);
    await flush();
    // The glow has run to its end: the animation class is gone and the base
    // result is the final visible state, so a display-mode switch - which
    // cancels animations with `display: none` and restarts them when the slot
    // is shown again - cannot replay the landing (#106).
    expect(container.find('fireworks-result').className).toBe('fireworks-result');
  });

  it('bursts the shell on the stop timeline at a low frame rate', async () => {
    const { timers, frames, container, effect } = setup();
    effect.start();
    const state = stop(effect, G47);
    // 10 FPS: frames 100 ms apart, with the wall-clock timers interleaved.
    // The old 50 ms frame cap lost half the climb time at this rate, so the
    // shell burst at about 1900 ms: after the boom (FIREWORKS_BURST_MS) and
    // while the result was already glowing.
    const FRAME_MS = 100;
    const canvas = container.find('fireworks-canvas');
    let burstAt: number | null = null;
    let time = 0;
    frames.run(time);
    for (time = FRAME_MS; time <= 1500; time += FRAME_MS) {
      timers.advance(FRAME_MS);
      frames.run(time);
      // The shell burst is the 90-unit flash (unit is 1 at 800x600); no small
      // firework launches here, the stop ended the suspense before any frame.
      if (burstAt === null && canvas.context.gradientRadii.includes(90)) {
        burstAt = time;
      }
    }
    // The burst lands on the stop timeline, within one frame of FIREWORKS_BURST_MS.
    expect(burstAt).not.toBeNull();
    expect(Math.abs((burstAt as number) - FIREWORKS_BURST_MS)).toBeLessThanOrEqual(FRAME_MS);

    // The timeline still completes: the settle resolves the stop.
    while (time <= FIREWORKS_STOP_MS) {
      timers.advance(FRAME_MS);
      time += FRAME_MS;
      frames.run(time);
    }
    await flush();
    expect(state.settled).toBe(true);
  });

  it('bursts the shell on the stop timeline across a gap past the catch-up cap', async () => {
    const { timers, frames, container, effect } = setup();
    effect.start();
    const state = stop(effect, G47);
    // A stalled frame: 900 ms pass with no frame while the shell climbs. The
    // catch-up cap advances the bounded world only 250 ms, which would leave
    // the shell 650 ms behind the boom and the result glow, which run on
    // timers; the shell climbs on the real elapsed time instead.
    const canvas = container.find('fireworks-canvas');
    frames.run(0);
    timers.advance(FIREWORKS_SHELL_DELAY_MS); // the shell launches at 120 ms
    frames.run(FIREWORKS_SHELL_DELAY_MS); // dt 120 ms: 0.12 s into the climb
    // The next frame lands on FIREWORKS_BURST_MS, 900 ms after the launch
    // frame: the shell's climb completes on the boom's schedule.
    const burstFrame = FIREWORKS_BURST_MS;
    timers.advance(burstFrame - FIREWORKS_SHELL_DELAY_MS);
    frames.run(burstFrame);
    // The shell burst is the 90-unit flash (unit is 1 at 800x600); it lands on
    // the boom's moment, not frames later. With the capped advance the shell
    // would still be climbing here, 0.37 s into its 0.9 s climb.
    expect(canvas.context.gradientRadii).toContain(90);

    // The timeline still completes: the settle resolves the stop.
    let time = burstFrame;
    while (time < FIREWORKS_STOP_MS) {
      const stepMs = Math.min(100, FIREWORKS_STOP_MS - time);
      timers.advance(stepMs);
      time += stepMs;
      frames.run(time);
    }
    await flush();
    expect(state.settled).toBe(true);
  });

  it('keeps the shell climb past the launch across a frame gap spanning it', async () => {
    const { timers, frames, container, effect } = setup();
    effect.start();
    // A stalled frame spanning the launch: a frame at 0 ms, the stop at
    // 800 ms, the launch timer at 920 ms, and the next frame at 920 ms. The
    // frame's 920 ms of elapsed time is almost all before the launch:
    // charging the shell it would put the 90-unit flash at the whistle,
    // FIREWORKS_BURST_MS - FIREWORKS_SHELL_DELAY_MS before the boom.
    frames.run(0);
    timers.advance(800);
    const state = stop(effect, G47);
    timers.advance(FIREWORKS_SHELL_DELAY_MS); // the launch timer fires at 920 ms
    const canvas = container.find('fireworks-canvas');
    // The shell burst is the only flash here: the suspense ended before any
    // small firework launched.
    const SHELL_FLASH = 90;
    const boomAt = 800 + FIREWORKS_BURST_MS;
    let burstAt: number | null = null;
    let time = 800 + FIREWORKS_SHELL_DELAY_MS; // 920 ms
    frames.run(time);
    if (canvas.context.gradientRadii.includes(SHELL_FLASH)) {
      burstAt = time;
    }
    // Frames every 100 ms: no flash before the boom's moment (the stop at
    // 800 ms plus FIREWORKS_BURST_MS), and the flash exactly at it.
    while (time < boomAt) {
      time += 100;
      timers.advance(100);
      frames.run(time);
      if (burstAt === null && canvas.context.gradientRadii.includes(SHELL_FLASH)) {
        burstAt = time;
      }
    }
    expect(burstAt).toBe(boomAt);

    // The timeline still completes: the settle, scheduled on the timer clock
    // at the stop plus FIREWORKS_STOP_MS, resolves the stop.
    while (timers.nowMs() < 800 + FIREWORKS_STOP_MS) {
      timers.advance(100);
      time += 100;
      frames.run(time);
    }
    await flush();
    expect(state.settled).toBe(true);
  });

  it('counts the climb from the scheduled launch on the first frame after a hidden-start sizing', async () => {
    const { timers, frames, container, effect } = setup(false, true);
    effect.start();
    // The projection view shows the container after start() returned: the
    // sizing probe initializes the canvas at 0 ms while the suspense runs,
    // and no frame runs again until the stop's shell launch is behind.
    container.clientWidth = 800;
    container.clientHeight = 600;
    frames.run(0);
    // Frames stay paused: the stop at 800 ms schedules the launch for
    // 920 ms, and the launch timer fires with no frame in between, starting
    // the shell at age zero on the wall-clock schedule.
    timers.advance(800);
    const state = stop(effect, G47);
    timers.advance(FIREWORKS_SHELL_DELAY_MS);
    // The first frame after the resume lands 500 ms into the climb. It counts
    // the time since the scheduled launch instead of restarting the climb at
    // the frame's own time: the boom's moment is on the wall clock, and the
    // 90-unit flash belongs there.
    const canvas = container.find('fireworks-canvas');
    const SHELL_FLASH = 90;
    const boomAt = 800 + FIREWORKS_BURST_MS; // 1820 ms
    let burstAt: number | null = null;
    let time = 1420;
    frames.run(time);
    if (canvas.context.gradientRadii.includes(SHELL_FLASH)) {
      burstAt = time;
    }
    while (time < boomAt) {
      time += 100;
      timers.advance(100);
      frames.run(time);
      if (burstAt === null && canvas.context.gradientRadii.includes(SHELL_FLASH)) {
        burstAt = time;
      }
    }
    // The first flash lands exactly on the boom's moment. With the climb
    // restarted at the first frame it would appear at 2320 ms, 500 ms late.
    expect(burstAt).toBe(boomAt);

    // The timeline still completes: the settle, scheduled on the timer clock
    // at the stop (800 ms) plus FIREWORKS_STOP_MS, resolves the stop.
    while (timers.nowMs() < 800 + FIREWORKS_STOP_MS) {
      timers.advance(100);
      time += 100;
      frames.run(time);
    }
    await flush();
    expect(state.settled).toBe(true);
  });

  it('counts the climb from the scheduled launch on the first frame when the canvas sized at start', async () => {
    const { timers, frames, container, effect } = setup();
    effect.start();
    // The container is visible: start() sized the canvas synchronously and
    // began the suspense, but no frame ran yet, so the first frame carries
    // no previous time to charge.
    timers.advance(800);
    const state = stop(effect, G47);
    timers.advance(FIREWORKS_SHELL_DELAY_MS); // the launch timer fires at 920 ms
    const canvas = container.find('fireworks-canvas');
    const boomAt = 800 + FIREWORKS_BURST_MS; // 1820 ms
    let burstAt: number | null = null;
    let time = 1420;
    frames.run(time);
    if (canvas.context.gradientRadii.includes(90)) {
      burstAt = time;
    }
    while (time < boomAt) {
      time += 100;
      timers.advance(100);
      frames.run(time);
      if (burstAt === null && canvas.context.gradientRadii.includes(90)) {
        burstAt = time;
      }
    }
    // The first flash lands exactly on the boom's moment, as in the
    // hidden-start sequence above.
    expect(burstAt).toBe(boomAt);

    // The timeline still completes: the settle resolves the stop.
    while (timers.nowMs() < 800 + FIREWORKS_STOP_MS) {
      timers.advance(100);
      time += 100;
      frames.run(time);
    }
    await flush();
    expect(state.settled).toBe(true);
  });

  it('preserves the stop phase when the canvas initializes after the stop', async () => {
    const { timers, frames, container, effect } = setup(false, true);
    effect.start();
    // A hidden start: the probe retries on frames, no canvas yet.
    const state = stop(effect, G47); // the stop at 0 ms, while still hidden
    // The launch timer fires at 120 ms, but launchShell() returns at zero
    // size: no shell launches.
    timers.advance(FIREWORKS_SHELL_DELAY_MS);
    // The view shows the container just after the launch timer.
    container.clientWidth = 800;
    container.clientHeight = 600;
    const visibleAt = FIREWORKS_SHELL_DELAY_MS + 20; // 140 ms
    frames.run(visibleAt);
    // The sizing succeeded during the stop phase: the canvas initialized, but
    // no new suspense started (no small rockets), and the shell started at
    // its elapsed position, 20 ms into its climb.
    const canvas = container.find('fireworks-canvas');
    expect(canvas.context.transforms).toHaveLength(1);
    // The shell bursts on schedule: the boom's moment is the stop at 0 ms
    // plus FIREWORKS_BURST_MS.
    const boomAt = FIREWORKS_BURST_MS;
    let burstAt: number | null = null;
    let time = visibleAt;
    while (time < boomAt) {
      const stepMs = Math.min(100, boomAt - time);
      timers.advance(stepMs);
      time += stepMs;
      frames.run(time);
      if (burstAt === null && canvas.context.gradientRadii.includes(90)) {
        burstAt = time;
      }
    }
    expect(burstAt).toBe(boomAt);
    // No new small rockets launched: the small rocket heads are the 2.2-unit
    // arcs and their bursts the 26-unit flashes; neither appears, and the
    // shell's head (the 3-unit arc) drew.
    expect(canvas.context.arcs).toContain(3);
    expect(canvas.context.arcs).not.toContain(2.2);
    expect(canvas.context.gradientRadii).not.toContain(26);

    // The timeline still completes: the settle, scheduled on the timer clock
    // at the stop (0 ms) plus FIREWORKS_STOP_MS, resolves the stop.
    while (timers.nowMs() < FIREWORKS_STOP_MS) {
      timers.advance(100);
      time += 100;
      frames.run(time);
    }
    await flush();
    expect(state.settled).toBe(true);
  });

  it('launches the shell once when a frame passes the scheduled launch before the timer fires', async () => {
    const { timers, frames, container, effect } = setup();
    effect.start();
    const state = stop(effect, G47); // the stop at 0 ms: the launch is at 120 ms
    frames.run(0);
    // The event loop stalls: a frame runs past the scheduled launch before
    // the launch timer fires. The frame starts the shell at its elapsed
    // position, 50 ms into the climb.
    frames.run(FIREWORKS_SHELL_DELAY_MS + 50); // 170 ms
    const canvas = container.find('fireworks-canvas');
    // The timer fires late: it must not launch a second shell.
    timers.advance(300); // the clock is at 300 ms; the 120 ms timer fires here
    const arcsBefore = canvas.context.arcs.length;
    frames.run(FIREWORKS_SHELL_DELAY_MS + 150); // 270 ms: one more frame
    // Exactly one shell head (the 3-unit arc) drew: the late timer launched
    // nothing.
    expect(canvas.context.arcs.slice(arcsBefore).filter((radius) => radius === 3)).toHaveLength(1);
    // The shell keeps the schedule: it bursts at the boom's moment,
    // FIREWORKS_BURST_MS after the stop at 0 ms.
    let burstAt: number | null = null;
    let time = FIREWORKS_SHELL_DELAY_MS + 150; // 270 ms
    while (time < FIREWORKS_BURST_MS) {
      const stepMs = Math.min(100, FIREWORKS_BURST_MS - time);
      timers.advance(stepMs);
      time += stepMs;
      frames.run(time);
      if (burstAt === null && canvas.context.gradientRadii.includes(90)) {
        burstAt = time;
      }
    }
    expect(burstAt).toBe(FIREWORKS_BURST_MS);

    // The timeline still completes: the settle, scheduled on the timer clock
    // at the stop (0 ms) plus FIREWORKS_STOP_MS, resolves the stop.
    while (timers.nowMs() < FIREWORKS_STOP_MS) {
      timers.advance(100);
      time += 100;
      frames.run(time);
    }
    await flush();
    expect(state.settled).toBe(true);
  });

  it('anchors the result panel at the shell burst height', () => {
    const { container, effect } = setup();
    effect.start();
    // The CSS reads this as the panel's `top`, so the number glows at the
    // burst anchor FIREWORKS_SHELL_ANCHOR_Y, not at the slot's center.
    expect(container.find('fireworks').styles.get('--fireworks-burst-anchor')).toBe(
      `${FIREWORKS_SHELL_ANCHOR_Y * 100}%`,
    );
  });

  it('hides the label badge and announces the number alone when the result has no label', () => {
    const { timers, container, effect } = setup();
    effect.start();
    stop(effect, { number: 100, label: null, reason: 'milestone' });
    timers.advance(FIREWORKS_STOP_MS);

    expect(container.find('fireworks-number').textContent).toBe('100');
    expect(container.find('fireworks-label').hidden).toBe(true);
    expect(container.find('fireworks-label').textContent).toBe('');
    expect(container.find('fireworks-mirror').textContent).toBe('100');
  });

  it('passes the digit count to the CSS, so long numbers are sized to fit the panel', () => {
    for (const [value, digits] of [
      [7, '1'],
      [47, '2'],
      [100, '3'],
      [2000, '4'],
    ] as const) {
      const { container, effect } = setup(true);
      effect.start();
      stop(effect, { number: value, label: null, reason: 'normal' });
      expect(container.find('fireworks-number').styles.get('--fireworks-digits')).toBe(digits);
    }
  });

  it('with reduced motion, keeps the night still and shows the result at once', async () => {
    const { timers, frames, container, effect } = setup(true);
    effect.start();
    expect(container.find('fireworks').className).toContain('fireworks--reduced');
    expect(timers.pending).toBe(0);
    expect(frames.pending).toBe(0);
    // The canvas is never sized or drawn into.
    expect(container.find('fireworks-canvas').width).toBe(0);

    const state = stop(effect, G47);
    await flush();

    expect(state.settled).toBe(true);
    expect(timers.pending).toBe(0);
    expect(frames.pending).toBe(0);
    expect(container.find('fireworks-number').textContent).toBe('47');
    expect(container.find('fireworks-result').className).toBe('fireworks-result');
    expect(container.find('fireworks-mirror').textContent).toBe('G 47');
  });

  it('clears the canvas once at the settle, on top of the frames', () => {
    const { timers, frames, container, effect } = setup();
    effect.start();
    stop(effect, G47);
    frames.run(16.7);
    const canvas = container.find('fireworks-canvas');
    const clearRects = canvas.context.clearRects;
    expect(clearRects).toBeGreaterThan(0);

    timers.advance(FIREWORKS_STOP_MS);

    // The settle clears the canvas one more time and stops the loop.
    expect(canvas.context.clearRects).toBe(clearRects + 1);
    expect(frames.pending).toBe(0);
  });

  it('dispose() before start() adds and removes nothing and throws nothing', () => {
    const { container, effect } = setup();
    effect.dispose();
    expect(container.children).toHaveLength(0);
  });

  it('dispose() during the suspense stops the loop', () => {
    const { timers, frames, container, effect } = setup();
    effect.start();
    expect(frames.pending).toBe(1);
    effect.dispose();
    expect(timers.pending).toBe(0);
    expect(frames.pending).toBe(0);
    expect(container.children).toHaveLength(0);
  });

  it('initializes the canvas when the container is hidden at start and gains size later', () => {
    const { frames, container, effect } = setup(false, true);
    effect.start();
    const canvas = container.find('fireworks-canvas');
    // The projection view shows the effect container only after start()
    // returns, so the first effect of a screen starts while it is still
    // hidden: no canvas yet, but a probe frame is pending.
    expect(canvas.context.transforms).toHaveLength(0);
    expect(frames.pending).toBe(1);
    // The view shows the container after start() returns.
    container.clientWidth = 800;
    container.clientHeight = 600;
    frames.run(0);
    // The probe sized the canvas (800x600 at devicePixelRatio 2) and handed
    // over to the frame loop.
    expect(canvas.width).toBe(1600);
    expect(canvas.height).toBe(1200);
    expect(canvas.context.transforms).toHaveLength(1);
    expect(frames.pending).toBe(1);
    frames.run(16);
    // The frame loop paints through the context.
    expect(canvas.context.clearRects).toBe(1);
    expect(frames.pending).toBe(1);
  });

  it('cancels the sizing probe on dispose before the canvas initialized', () => {
    const { frames, container, effect } = setup(false, true);
    effect.start();
    expect(frames.pending).toBe(1);
    effect.dispose();
    expect(frames.pending).toBe(0);
    expect(container.children).toHaveLength(0);
  });

  it('dispose() while landing cancels the shell and settle timers, and resolves the stop', async () => {
    const { timers, frames, container, effect } = setup();
    effect.start();
    const state = stop(effect, G47);
    frames.run(16.7);
    expect(timers.pending).toBe(2);

    effect.dispose();
    await flush();

    expect(state.settled).toBe(true);
    expect(timers.pending).toBe(0);
    expect(frames.pending).toBe(0);
    expect(container.children).toHaveLength(0);
  });
});
