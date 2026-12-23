import { describe, expect, it } from 'vitest';
import {
  createDrawEngine,
  DEFAULT_POOL_CONFIG,
  labelForNumber,
  MAX_POOL_SIZE,
  type PoolConfig,
  validatePoolConfig,
} from './drawEngine';
import type { RandomSource } from './random';

/** Mulberry32: a small seeded PRNG, used only to make tests deterministic. */
function seeded(seed: number): RandomSource {
  let state = seed >>> 0;
  return {
    nextUint32() {
      state = (state + 0x6d2b79f5) >>> 0;
      let t = state;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return (t ^ (t >>> 14)) >>> 0;
    },
  };
}

function drawAll(engine: ReturnType<typeof createDrawEngine>): number[] {
  const result: number[] = [];
  for (let n = engine.draw(); n !== null; n = engine.draw()) {
    result.push(n);
  }
  return result;
}

const range = (min: number, max: number) =>
  Array.from({ length: max - min + 1 }, (_, i) => min + i);

describe('createDrawEngine with the default pool', () => {
  it('starts with 1–75 remaining and nothing drawn', () => {
    const engine = createDrawEngine(seeded(1));
    expect(engine.remaining()).toEqual(range(1, 75));
    expect(engine.drawn()).toEqual([]);
    expect(engine.isFinished()).toBe(false);
  });

  it('draws every number exactly once, then reports exhaustion', () => {
    const engine = createDrawEngine(seeded(42));
    const numbers = drawAll(engine);

    expect(numbers).toHaveLength(75);
    expect(new Set(numbers).size).toBe(75);
    expect([...numbers].sort((a, b) => a - b)).toEqual(range(1, 75));
    expect(engine.drawn()).toEqual(numbers);
    expect(engine.remaining()).toEqual([]);
    expect(engine.isFinished()).toBe(true);

    expect(engine.draw()).toBeNull();
    expect(engine.drawn()).toEqual(numbers);
  });

  it('keeps remaining and drawn consistent during a game', () => {
    const engine = createDrawEngine(seeded(7));
    for (let i = 1; i <= 30; i++) {
      const n = engine.draw();
      expect(n).not.toBeNull();
      expect(engine.remaining()).not.toContain(n);
      expect(engine.drawn()).toHaveLength(i);
      expect(engine.drawn().at(-1)).toBe(n);
      expect(engine.remaining()).toHaveLength(75 - i);
      expect([...engine.remaining(), ...engine.drawn()].sort((a, b) => a - b)).toEqual(
        range(1, 75),
      );
    }
    expect(engine.remaining()).toEqual([...engine.remaining()].sort((a, b) => a - b));
  });

  it('returns copies that callers cannot use to change the state', () => {
    const engine = createDrawEngine(seeded(3));
    const first = engine.draw();
    engine.drawn().push(999);
    engine.remaining().length = 0;
    expect(engine.drawn()).toEqual([first]);
    expect(engine.remaining()).toHaveLength(74);
  });

  it('is deterministic for the same random sequence', () => {
    expect(drawAll(createDrawEngine(seeded(2026)))).toEqual(
      drawAll(createDrawEngine(seeded(2026))),
    );
    expect(drawAll(createDrawEngine(seeded(2026)))).not.toEqual(
      drawAll(createDrawEngine(seeded(2027))),
    );
  });

  it.each([
    [1, 'B'],
    [15, 'B'],
    [16, 'I'],
    [30, 'I'],
    [31, 'N'],
    [45, 'N'],
    [46, 'G'],
    [47, 'G'],
    [60, 'G'],
    [61, 'O'],
    [75, 'O'],
  ])('labels %i as %s', (n, label) => {
    expect(createDrawEngine(seeded(1)).labelOf(n)).toBe(label);
  });

  it.each([0, 76, -5, 1.5, Number.NaN])('returns null as the label of %s', (n) => {
    expect(createDrawEngine(seeded(1)).labelOf(n)).toBeNull();
  });

  it('cannot be changed through the default config', () => {
    expect(Object.isFrozen(DEFAULT_POOL_CONFIG)).toBe(true);
    expect(Object.isFrozen(DEFAULT_POOL_CONFIG.labels)).toBe(true);
  });
});

describe('createDrawEngine with a custom pool', () => {
  it('draws from a pool without labels', () => {
    const engine = createDrawEngine(seeded(5), { min: 1, max: 10 });
    expect(engine.labelOf(1)).toBeNull();
    expect(engine.labelOf(10)).toBeNull();
    const numbers = drawAll(engine);
    expect([...numbers].sort((a, b) => a - b)).toEqual(range(1, 10));
    expect(engine.isFinished()).toBe(true);
  });

  it('treats null labels as no labels', () => {
    const engine = createDrawEngine(seeded(5), { min: 1, max: 10, labels: null });
    expect(engine.labelOf(3)).toBeNull();
  });

  it('handles a pool that does not start at 1', () => {
    const engine = createDrawEngine(seeded(9), { min: 100, max: 105, labels: ['X', 'Y'] });
    expect(engine.remaining()).toEqual(range(100, 105));
    expect(engine.labelOf(100)).toBe('X');
    expect(engine.labelOf(102)).toBe('X');
    expect(engine.labelOf(103)).toBe('Y');
    expect(engine.labelOf(105)).toBe('Y');
    expect(engine.labelOf(99)).toBeNull();
    expect([...drawAll(engine)].sort((a, b) => a - b)).toEqual(range(100, 105));
  });

  it('handles a single-number pool', () => {
    const engine = createDrawEngine(seeded(1), { min: 7, max: 7 });
    expect(engine.draw()).toBe(7);
    expect(engine.isFinished()).toBe(true);
    expect(engine.draw()).toBeNull();
  });

  it('copies the labels, so later changes to the config have no effect', () => {
    const labels = ['A', 'B'];
    const engine = createDrawEngine(seeded(1), { min: 1, max: 4, labels });
    labels[0] = 'Z';
    expect(engine.labelOf(1)).toBe('A');
  });

  it('accepts a pool of exactly MAX_POOL_SIZE numbers', () => {
    const engine = createDrawEngine(seeded(1), { min: 1, max: MAX_POOL_SIZE });
    expect(engine.remaining()).toHaveLength(MAX_POOL_SIZE);
  });

  it.each<[string, PoolConfig]>([
    ['min > max', { min: 10, max: 1 }],
    ['non-integer min', { min: 1.5, max: 10 }],
    ['non-integer max', { min: 1, max: Number.NaN }],
    ['unsafe integer', { min: 1, max: Number.MAX_SAFE_INTEGER + 1 }],
    ['one number more than MAX_POOL_SIZE', { min: 1, max: MAX_POOL_SIZE + 1 }],
    ['more than 2^32 numbers', { min: 0, max: 2 ** 32 }],
    ['empty labels', { min: 1, max: 10, labels: [] }],
    ['size not divisible by the labels', { min: 1, max: 10, labels: ['A', 'B', 'C'] }],
  ])('throws for an invalid config: %s', (_, config) => {
    expect(() => createDrawEngine(seeded(1), config)).toThrow(RangeError);
  });
});

describe('validatePoolConfig', () => {
  it('accepts valid pools', () => {
    expect(() => validatePoolConfig(DEFAULT_POOL_CONFIG)).not.toThrow();
    expect(() => validatePoolConfig({ min: 1, max: 90 })).not.toThrow();
    expect(() => validatePoolConfig({ min: 1, max: 1, labels: null })).not.toThrow();
  });

  it('rejects invalid pools', () => {
    expect(() => validatePoolConfig({ min: 5, max: 4 })).toThrow(RangeError);
    expect(() => validatePoolConfig({ min: 0.5, max: 4 })).toThrow(RangeError);
    expect(() => validatePoolConfig({ min: 1, max: MAX_POOL_SIZE + 1 })).toThrow(RangeError);
    expect(() => validatePoolConfig({ min: 1, max: 10, labels: [] })).toThrow(RangeError);
    expect(() => validatePoolConfig({ min: 1, max: 10, labels: ['A', 'B', 'C'] })).toThrow(
      RangeError,
    );
  });
});

describe('labelForNumber', () => {
  it('matches the engine labels for the default pool', () => {
    const engine = createDrawEngine(seeded(1));
    for (let n = 0; n <= 76; n++) {
      expect(labelForNumber(DEFAULT_POOL_CONFIG, n)).toBe(engine.labelOf(n));
    }
  });

  it('returns null for pools without labels and for non-integers', () => {
    expect(labelForNumber({ min: 1, max: 10 }, 3)).toBeNull();
    expect(labelForNumber({ min: 1, max: 10, labels: null }, 3)).toBeNull();
    expect(labelForNumber(DEFAULT_POOL_CONFIG, 1.5)).toBeNull();
  });
});

describe('fairness smoke test', () => {
  it('draws each number first about equally often (chi-square, seeded)', () => {
    const trials = 7500;
    const counts = new Map<number, number>();
    const random = seeded(20261222);
    for (let i = 0; i < trials; i++) {
      const n = createDrawEngine(random).draw() as number;
      counts.set(n, (counts.get(n) ?? 0) + 1);
    }

    const expected = trials / 75;
    let chiSquare = 0;
    for (const n of range(1, 75)) {
      const observed = counts.get(n) ?? 0;
      chiSquare += (observed - expected) ** 2 / expected;
    }
    // Critical value of the chi-square distribution with 74 degrees of freedom at p = 0.001.
    expect(chiSquare).toBeLessThan(116.1);
  });

  it('draws each number at each position about equally often over full games', () => {
    // Positions 1, 38, and 75 of a game: the last draw depends on every earlier one.
    const games = 3000;
    const random = seeded(4);
    const positions = [0, 37, 74];
    const counts = positions.map(() => new Array<number>(76).fill(0));
    for (let g = 0; g < games; g++) {
      const numbers = drawAll(createDrawEngine(random));
      positions.forEach((p, i) => {
        const row = counts[i] as number[];
        const n = numbers[p] as number;
        row[n] = (row[n] ?? 0) + 1;
      });
    }

    const expected = games / 75;
    for (const row of counts) {
      let chiSquare = 0;
      for (const n of range(1, 75)) {
        chiSquare += ((row[n] ?? 0) - expected) ** 2 / expected;
      }
      expect(chiSquare).toBeLessThan(116.1);
    }
  });
});

describe('createDrawEngine for a resumed game', () => {
  it('never draws the numbers drawn before', () => {
    const before = [5, 1, 9];
    const engine = createDrawEngine(seeded(3), { min: 1, max: 10 }, before);
    expect(engine.drawn()).toEqual(before);
    expect(engine.remaining()).toEqual([2, 3, 4, 6, 7, 8, 10]);
    const rest = drawAll(engine);
    expect([...rest].sort((a, b) => a - b)).toEqual([2, 3, 4, 6, 7, 8, 10]);
    expect(engine.drawn()).toEqual([...before, ...rest]);
    expect(engine.isFinished()).toBe(true);
  });

  it('is finished at once when every number was drawn before', () => {
    const engine = createDrawEngine(seeded(1), { min: 1, max: 3 }, [3, 1, 2]);
    expect(engine.isFinished()).toBe(true);
    expect(engine.draw()).toBeNull();
  });

  it('rejects numbers outside the pool and repeated numbers', () => {
    expect(() => createDrawEngine(seeded(1), { min: 1, max: 10 }, [11])).toThrow(RangeError);
    expect(() => createDrawEngine(seeded(1), { min: 1, max: 10 }, [0])).toThrow(RangeError);
    expect(() => createDrawEngine(seeded(1), { min: 1, max: 10 }, [1.5])).toThrow(RangeError);
    expect(() => createDrawEngine(seeded(1), { min: 1, max: 10 }, [2, 2])).toThrow(RangeError);
  });
});
