/**
 * The fireworks particle system: suspense launches, the shell, physics, culling,
 * the cap, and drawing, with a fake 2D context and a deterministic random
 * source (no DOM, no browser), following `confetti.test.ts`.
 */
import { describe, expect, it } from 'vitest';
import {
  createFireworksSystem,
  FIREWORKS_MAX_PARTICLES,
  FIREWORKS_MAX_SPARK_LIFE_S,
  FIREWORKS_SHELL_ANCHOR_Y,
  FIREWORKS_SHELL_BURST_COUNT,
  FIREWORKS_SHELL_RISE_S,
  FIREWORKS_SMALL_BURST_MAX,
  FIREWORKS_SMALL_BURST_MIN,
} from './fireworks';

/** Just the 2D context calls the fireworks system makes, so tests need no canvas. */
class FakeContext {
  globalAlpha = 1;
  fillStyle: string | { readonly addColorStop: (offset: number, color: string) => void } = '';
  strokeStyle = '';
  lineWidth = 0;
  lineCap = '';
  /** One entry per `stroke()` call: the bucket the streaks were drawn in. */
  readonly strokes: Array<{
    color: string;
    width: number;
    alpha: number;
    segments: number[];
  }> = [];
  readonly fillRects: Array<{ x: number; y: number; w: number; h: number }> = [];
  readonly arcRadii: number[] = [];
  readonly gradientRadii: number[] = [];
  private current: number[] = [];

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
    this.strokes.push({
      color: this.strokeStyle,
      width: this.lineWidth,
      alpha: this.globalAlpha,
      segments: [...this.current],
    });
  }
  fillRect(x: number, y: number, w: number, h: number): void {
    this.fillRects.push({ x, y, w, h });
  }
  arc(_x: number, _y: number, radius: number): void {
    this.arcRadii.push(radius);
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

/** A deterministic random source: a repeating pattern, not `Math.random`. */
function patternRng(): () => number {
  const pattern = [0.1, 0.9, 0.5, 0.3, 0.7, 0.2, 0.8, 0.4, 0.6, 0.05, 0.95, 0.15];
  let index = 0;
  return () => {
    const value = pattern[index % pattern.length] as number;
    index += 1;
    return value;
  };
}

function setup(width = 600, height = 600, unit = 1) {
  const system = createFireworksSystem({ rng: patternRng() });
  system.resize(width, height, unit);
  return system;
}

/** Advances the system in `dt` slices until `total` seconds passed. */
function advance(system: ReturnType<typeof setup>, total: number, dt = 1 / 60): void {
  for (let t = 0; t < total; t += dt) {
    system.update(dt);
  }
}

/** Advances until the rocket in the air has burst, or fails after `maxS` seconds. */
function advanceUntilBurst(system: ReturnType<typeof setup>, maxS = 3): void {
  for (let t = 0; t < maxS; t += 1 / 60) {
    system.update(1 / 60);
    if (!system.climbing) {
      return;
    }
  }
  throw new Error('the rocket never burst');
}

/** Runs the suspense until the first rocket is in the air, then ends it. */
function firstLaunchInAir(): ReturnType<typeof setup> {
  const system = setup();
  system.startSuspense();
  system.update(0.1);
  expect(system.climbing).toBe(false); // the first launch is at 0.25 s
  system.update(0.2);
  expect(system.climbing).toBe(true);
  system.endSuspense();
  return system;
}

describe('suspense', () => {
  it('launches the first small firework at 0.2 s and ends new launches at endSuspense()', () => {
    const system = setup();
    system.startSuspense();
    system.update(0.1);
    expect(system.climbing).toBe(false);
    system.update(0.15);
    expect(system.climbing).toBe(true);
    system.endSuspense();
    // No new launch after the suspense ends; the one in the air finishes.
    advance(system, 5);
    expect(system.climbing).toBe(false);
    expect(system.live).toBe(0);
  });

  it('launches repeatedly while the suspense runs, so a long wait does not look repetitive', () => {
    const system = setup();
    system.startSuspense();
    let launchesSeen = 0;
    let wasClimbing = false;
    for (let t = 0; t < 10; t += 1 / 60) {
      system.update(1 / 60);
      if (system.climbing && !wasClimbing) {
        launchesSeen += 1;
      }
      wasClimbing = system.climbing;
    }
    expect(launchesSeen).toBeGreaterThan(3);
  });

  it('does nothing before resize(): no launch, no shell', () => {
    const bare = createFireworksSystem({ rng: patternRng() });
    bare.startSuspense();
    advance(bare, 3);
    bare.launchShell();
    advance(bare, 2);
    expect(bare.live).toBe(0);
    expect(bare.climbing).toBe(false);
  });
});

describe('small firework', () => {
  it('bursts into a randomized count between the bounds, and every spark culls', () => {
    const system = firstLaunchInAir();
    advanceUntilBurst(system);
    expect(system.climbing).toBe(false);
    // Past the trail cull (trail lives end at 0.45 s) but before the shortest
    // burst life (0.7 s): only the burst sparks remain.
    advance(system, 0.5);
    expect(system.live).toBeGreaterThanOrEqual(FIREWORKS_SMALL_BURST_MIN);
    expect(system.live).toBeLessThanOrEqual(FIREWORKS_SMALL_BURST_MAX);
    advance(system, FIREWORKS_MAX_SPARK_LIFE_S);
    expect(system.live).toBe(0);
  });

  it('is deterministic: the same random sequence draws the same streaks', () => {
    const first = firstLaunchInAir();
    const second = firstLaunchInAir();
    advance(first, 2);
    advance(second, 2);
    const ctxA = new FakeContext();
    const ctxB = new FakeContext();
    first.draw(ctxA as unknown as CanvasRenderingContext2D);
    second.draw(ctxB as unknown as CanvasRenderingContext2D);
    expect(ctxA.strokes).toEqual(ctxB.strokes);
  });
});

describe('the large shell', () => {
  it('climbs with a white trail, bursts at the rise time, and its sparks cull', () => {
    const system = setup();
    system.launchShell();
    expect(system.climbing).toBe(true);
    system.update(0.2);
    // The trail: white streaks drop while the shell climbs.
    const climbing = new FakeContext();
    system.draw(climbing as unknown as CanvasRenderingContext2D);
    const whiteTrail = climbing.strokes.some(
      (stroke) => stroke.color === '#ffffff' && stroke.segments.length > 0,
    );
    expect(whiteTrail).toBe(true);
    // Past the climb: the shell has burst.
    advance(system, FIREWORKS_SHELL_RISE_S);
    expect(system.climbing).toBe(false);
    expect(system.live).toBeGreaterThanOrEqual(FIREWORKS_SHELL_BURST_COUNT);
    // The trail is gone (its life is at most 0.6 s); the burst sparks are not
    // culled yet (their lives start at 0.9 s).
    advance(system, 0.7);
    expect(system.live).toBe(FIREWORKS_SHELL_BURST_COUNT);
    advance(system, FIREWORKS_MAX_SPARK_LIFE_S);
    expect(system.live).toBe(0);
  });

  it('flashes at the burst', () => {
    const system = setup();
    system.launchShell();
    advance(system, FIREWORKS_SHELL_RISE_S + 1 / 60);
    const ctx = new FakeContext();
    system.draw(ctx as unknown as CanvasRenderingContext2D);
    // The shell flash is the 90-unit radial gradient.
    expect(ctx.gradientRadii).toContain(90);
    expect(ctx.fillRects.length).toBeGreaterThan(0);
  });

  it('bursts at the anchor height the result panel is anchored to', () => {
    const system = setup(600, 800);
    system.launchShell();
    advance(system, FIREWORKS_SHELL_RISE_S + 1 / 60);
    const ctx = new FakeContext();
    system.draw(ctx as unknown as CanvasRenderingContext2D);
    // The shell burst is the only flash: its fillRect is the 180-unit box
    // around the burst point (unit is 1 at 600x800).
    const flash = ctx.fillRects.find((rect) => rect.h === 180);
    expect(flash).toBeDefined();
    // Its center sits at the shared anchor height, the value the effect hands
    // the CSS as `--fireworks-burst-anchor`.
    expect((flash as { y: number; h: number }).y + 90).toBeCloseTo(
      800 * FIREWORKS_SHELL_ANCHOR_Y,
      6,
    );
  });

  it('launches the shell at its elapsed position when the canvas initializes late', () => {
    const system = setup();
    // The stop arrived while the container was hidden: the shell starts
    // mid-climb, at the position the wall clock has reached.
    system.launchShell(FIREWORKS_SHELL_RISE_S - 0.2);
    expect(system.climbing).toBe(true);
    system.update(0.1);
    // 0.8 s of climb: still climbing.
    expect(system.climbing).toBe(true);
    system.update(0.2);
    // 1.0 s of climb: the shell burst.
    expect(system.climbing).toBe(false);
    expect(system.live).toBeGreaterThan(0);
  });

  it('bursts a shell launched past its rise time on the next update', () => {
    const system = setup();
    system.launchShell(FIREWORKS_SHELL_RISE_S + 0.5);
    system.update(0.01);
    expect(system.climbing).toBe(false);
    expect(system.live).toBeGreaterThan(0);
  });
});

describe('the frame steps', () => {
  it('advances a huge gap (a hidden tab resuming) only to the catch-up cap', () => {
    const system = setup();
    system.startSuspense();
    // A minute passes without frames. Without the cap the suspense would
    // fast-forward through every launch and the trail accumulator would spawn
    // thousands of sparks in the one step. The climbing shells are the
    // exception: they advance by the full elapsed time (next test).
    system.update(60);
    // At most the catch-up cap (0.25 s) elapsed: the first launch (0.2 s)
    // happened once and its rocket is still climbing.
    expect(system.climbing).toBe(true);
    expect(system.live).toBeLessThanOrEqual(16);
  });

  it('advances the climbing shell by the full elapsed time, past the catch-up cap', () => {
    const system = setup();
    system.launchShell();
    system.update(0.1);
    expect(system.climbing).toBe(true);
    // A 900 ms stalled frame, well past the 0.25 s catch-up cap: the shell
    // reaches its 0.9 s climb on the wall-clock schedule the boom keeps, so
    // it bursts in this frame instead of 650 ms late. The bounded parts stay
    // capped: the trail it drops spawns at the bounded rate.
    system.update(0.9);
    expect(system.climbing).toBe(false);
    // The burst happened: the shell's sparks are in the world.
    expect(system.live).toBeGreaterThan(0);
  });

  it('advances the climbing shell by shellElapsed, not by the frame dt', () => {
    const system = setup();
    system.launchShell();
    // A frame spanning the launch: dt is the full gap, but the shell only
    // flies the part after the launch (shellElapsed). If dt drove the climb,
    // the shell would have burst after the first update.
    system.update(0.5, 0.1);
    expect(system.climbing).toBe(true);
    system.update(0.5, 0.1);
    // 0.2 s of climb: still climbing.
    expect(system.climbing).toBe(true);
    system.update(0.5, 0.8);
    // 1.0 s of shellElapsed: the shell burst, on its own schedule.
    expect(system.climbing).toBe(false);
    expect(system.live).toBeGreaterThan(0);
  });

  it('advances the climbing shell on a zero-dt update', () => {
    const system = setup();
    system.launchShell();
    // The first frame after a canvas that initialized without frames: dt is 0,
    // there is no previous frame to charge, but the launch timer already
    // started the climb at its scheduled moment, so the shell counts the time
    // since the launch instead of waiting for a frame with a dt to climb on.
    system.update(0, 0.5);
    expect(system.climbing).toBe(true);
    system.update(0, 0.45);
    // 0.95 s of climb past the 0.9 s rise: the shell burst, on its schedule.
    expect(system.climbing).toBe(false);
    expect(system.live).toBeGreaterThan(0);
  });
});

describe('the particle cap', () => {
  it('trims the shell bursts so the live count never passes the cap', () => {
    const system = setup();
    // Three shells at once: an artificial pile-up, but it exercises the trim.
    system.launchShell();
    system.launchShell();
    system.launchShell();
    advance(system, FIREWORKS_SHELL_RISE_S + 1 / 60);
    // Without the cap the three bursts plus their trails would pass 700. The
    // trim fills to the cap; the exact count right after the burst varies by a
    // few, because trail sparks culled in the same update free room no burst
    // takes back.
    expect(system.live).toBeLessThanOrEqual(FIREWORKS_MAX_PARTICLES);
    expect(system.live).toBeGreaterThanOrEqual(FIREWORKS_MAX_PARTICLES - 16);
  });
});

describe('physics', () => {
  it('pulls the burst down: after half a second the mean streak sits below the burst point', () => {
    const system = firstLaunchInAir();
    advanceUntilBurst(system);
    advance(system, 0.05);
    const before = new FakeContext();
    system.draw(before as unknown as CanvasRenderingContext2D);
    const meanBefore = meanY(before);
    // Half a second: every spark is still alive (the shortest life is 0.7 s),
    // and gravity has pulled the whole burst down.
    advance(system, 0.5);
    const after = new FakeContext();
    system.draw(after as unknown as CanvasRenderingContext2D);
    expect(meanY(after)).toBeGreaterThan(meanBefore);
  });

  it('culls every spark once the longest life has passed', () => {
    const system = firstLaunchInAir();
    advanceUntilBurst(system);
    expect(system.live).toBeGreaterThan(0);
    advance(system, FIREWORKS_MAX_SPARK_LIFE_S + 0.2, 0.1);
    expect(system.live).toBe(0);
  });
});

/** The mean y of every drawn streak endpoint, or NaN when nothing drew. */
function meanY(ctx: FakeContext): number {
  const ys: number[] = [];
  for (const stroke of ctx.strokes) {
    for (let i = 1; i < stroke.segments.length; i += 2) {
      const y = stroke.segments[i];
      if (y !== undefined) {
        ys.push(y);
      }
    }
  }
  return ys.reduce((sum, y) => sum + y, 0) / Math.max(1, ys.length);
}

describe('draw', () => {
  it('draws the streaks batched per bucket and resets the alpha', () => {
    const system = firstLaunchInAir();
    advanceUntilBurst(system);
    advance(system, 0.05);
    const ctx = new FakeContext();
    system.draw(ctx as unknown as CanvasRenderingContext2D);
    expect(ctx.strokes.length).toBeGreaterThan(0);
    expect(ctx.lineCap).toBe('round');
    for (const stroke of ctx.strokes) {
      expect(stroke.segments.length).toBeGreaterThanOrEqual(4);
      expect(stroke.alpha).toBeGreaterThan(0);
      expect(stroke.width).toBeGreaterThan(0);
    }
    expect(ctx.globalAlpha).toBe(1);
  });

  it('draws the rocket heads as arcs while a rocket climbs', () => {
    const system = setup();
    system.launchShell();
    const ctx = new FakeContext();
    system.draw(ctx as unknown as CanvasRenderingContext2D);
    // The shell head: the 3-unit arc.
    expect(ctx.arcRadii).toContain(3);
  });

  it('draws nothing once everything is culled', () => {
    const system = firstLaunchInAir();
    advanceUntilBurst(system);
    advance(system, FIREWORKS_MAX_SPARK_LIFE_S + 0.5, 0.1);
    const ctx = new FakeContext();
    system.draw(ctx as unknown as CanvasRenderingContext2D);
    expect(ctx.strokes).toHaveLength(0);
    expect(ctx.arcRadii).toHaveLength(0);
  });
});

describe('clear', () => {
  it('empties the system, so a later draw starts clean', () => {
    const system = setup();
    system.startSuspense();
    advance(system, 3);
    system.clear();
    expect(system.live).toBe(0);
    expect(system.climbing).toBe(false);
    const ctx = new FakeContext();
    system.draw(ctx as unknown as CanvasRenderingContext2D);
    expect(ctx.strokes).toHaveLength(0);

    // A fresh shell after the clear bursts on its own, at the new origin.
    system.launchShell();
    expect(system.climbing).toBe(true);
  });
});
