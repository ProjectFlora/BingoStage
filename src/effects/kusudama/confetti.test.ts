/**
 * The confetti particle system: burst, physics, culling, and drawing, with a
 * fake 2D context and a deterministic random source (no DOM, no browser).
 */
import { describe, expect, it } from 'vitest';
import { CONFETTI_BURST_COUNT, createConfettiSystem } from './confetti';

/** The longest a particle can live: 1.4 s plus up to 1 s. */
const MAX_LIFE = 2.4;

/** Just the 2D context calls the confetti system makes, so tests need no canvas. */
class FakeContext {
  globalAlpha = 1;
  fillStyle = '';
  readonly fillRects: Array<{ x: number; y: number; w: number; h: number }> = [];
  readonly translations: Array<{ x: number; y: number }> = [];
  readonly rotations: number[] = [];

  save(): void {}
  restore(): void {}
  translate(x: number, y: number): void {
    this.translations.push({ x, y });
  }
  rotate(radians: number): void {
    this.rotations.push(radians);
  }
  fillRect(x: number, y: number, w: number, h: number): void {
    this.fillRects.push({ x, y, w, h });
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

function burst(count = CONFETTI_BURST_COUNT) {
  const system = createConfettiSystem({ rng: patternRng() });
  system.burst(100, 200);
  expect(system.count).toBe(count);
  return system;
}

describe('burst', () => {
  it('spawns the burst count at the burst point', () => {
    const system = createConfettiSystem({ rng: patternRng() });
    expect(system.done).toBe(true);
    expect(system.count).toBe(0);
    system.burst(100, 200);
    expect(system.count).toBe(CONFETTI_BURST_COUNT);
    expect(system.done).toBe(false);
  });

  it('is deterministic: the same random sequence gives the same particles', () => {
    const first = burst();
    const second = burst();
    // Walk both systems identically and compare every particle position.
    for (let i = 0; i < 30; i++) {
      first.update(1 / 60);
      second.update(1 / 60);
    }
    // The systems expose no particles, so compare through the drawn positions.
    const ctxA = new FakeContext();
    const ctxB = new FakeContext();
    first.draw(ctxA as unknown as CanvasRenderingContext2D);
    second.draw(ctxB as unknown as CanvasRenderingContext2D);
    expect(ctxA.translations).toEqual(ctxB.translations);
  });
});

describe('update', () => {
  it('pulls the burst down: after a second the mean particle is below the burst point', () => {
    const system = burst();
    for (let i = 0; i < 60; i++) {
      system.update(1 / 60);
    }
    // No culling yet: the shortest life is 1.4 s.
    expect(system.count).toBe(CONFETTI_BURST_COUNT);
    const ctx = new FakeContext();
    system.draw(ctx as unknown as CanvasRenderingContext2D);
    const meanY =
      ctx.translations.reduce((sum, p) => sum + p.y, 0) / Math.max(1, ctx.translations.length);
    // The burst point was y = 200; gravity overcomes the upward burst bias.
    expect(meanY).toBeGreaterThan(200);
  });

  it('culls every particle once the longest life has passed', () => {
    const system = burst();
    // Step in coarse slices past the maximum life.
    for (let t = 0; t < MAX_LIFE + 0.5; t += 0.1) {
      system.update(0.1);
    }
    expect(system.count).toBe(0);
    expect(system.done).toBe(true);
  });
});

describe('draw', () => {
  it('draws one rectangle per live particle and resets the alpha', () => {
    const system = burst();
    const ctx = new FakeContext();
    system.draw(ctx as unknown as CanvasRenderingContext2D);
    expect(ctx.fillRects).toHaveLength(CONFETTI_BURST_COUNT);
    for (const rect of ctx.fillRects) {
      expect(rect.w).toBeGreaterThan(0);
      expect(rect.h).toBeGreaterThan(0);
      // Centered on the particle: the rectangle starts at half its size before the origin.
      expect(rect.x).toBeLessThan(0);
      expect(rect.y).toBeLessThan(0);
    }
    expect(ctx.globalAlpha).toBe(1);
  });

  it('draws nothing once every particle is culled', () => {
    const system = burst();
    for (let t = 0; t < MAX_LIFE + 0.5; t += 0.1) {
      system.update(0.1);
    }
    const ctx = new FakeContext();
    system.draw(ctx as unknown as CanvasRenderingContext2D);
    expect(ctx.fillRects).toHaveLength(0);
  });
});

describe('clear', () => {
  it('empties the system, so a later burst starts clean at its own point', () => {
    const system = burst();
    system.update(0.5);
    system.clear();
    expect(system.count).toBe(0);
    expect(system.done).toBe(true);

    system.burst(300, 400);
    expect(system.count).toBe(CONFETTI_BURST_COUNT);
    const ctx = new FakeContext();
    system.draw(ctx as unknown as CanvasRenderingContext2D);
    // No leftover particle from the cleared burst: every particle is at the new point.
    for (const p of ctx.translations) {
      expect(p).toEqual({ x: 300, y: 400 });
    }
  });
});
