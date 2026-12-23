/**
 * The draw engine: decides the next number, fairly and without repeats.
 *
 * Effects only animate the number the engine returns (see AGENTS.md).
 */

import { BINGO_MAX_NUMBER, BINGO_MIN_NUMBER } from './constants';
import { randomIntBelow, type RandomSource } from './random';

/** The numbers that can be drawn, and how they are labeled. */
export interface PoolConfig {
  /** Smallest number in the pool (integer). */
  readonly min: number;
  /** Largest number in the pool (integer, `>= min`, at most {@link MAX_POOL_SIZE} numbers in all). */
  readonly max: number;
  /**
   * Column labels, such as `B I N G O`. The pool is split into equal consecutive columns, one per
   * label, so the pool size must be divisible by the number of labels. Omit or pass `null` for a
   * pool without labels.
   */
  readonly labels?: readonly string[] | null;
}

/** Standard 75-ball bingo: 1–75 in five columns of 15, labeled `B I N G O`. */
export const DEFAULT_POOL_CONFIG: PoolConfig = Object.freeze({
  min: BINGO_MIN_NUMBER,
  max: BINGO_MAX_NUMBER,
  labels: Object.freeze(['B', 'I', 'N', 'G', 'O']),
});

/**
 * The largest pool the engine accepts. The engine keeps every remaining number in an array, so the
 * pool is bounded well below what a JavaScript array can hold. 10,000 covers every bingo variant
 * (75 and 90 balls) with ample room for custom pools.
 */
export const MAX_POOL_SIZE = 10_000;

export interface DrawEngine {
  /** Draws the next number uniformly from the remaining ones, or returns `null` when none remain. */
  draw(): number | null;
  /** The numbers not drawn yet, in ascending order. */
  remaining(): number[];
  /** The numbers drawn so far, in draw order. */
  drawn(): number[];
  /** Whether every number in the pool has been drawn. */
  isFinished(): boolean;
  /** The column label of `n`, or `null` if the pool has no labels or `n` is not in the pool. */
  labelOf(n: number): string | null;
}

/**
 * Checks that `config` describes a valid pool.
 *
 * @throws {RangeError} If the config is invalid.
 */
export function validatePoolConfig(config: PoolConfig): void {
  const { min, max, labels } = config;
  if (!Number.isSafeInteger(min) || !Number.isSafeInteger(max)) {
    throw new RangeError(`min and max must be safe integers, got ${min} and ${max}`);
  }
  if (min > max) {
    throw new RangeError(`min must not exceed max, got ${min} > ${max}`);
  }
  const size = max - min + 1;
  if (size > MAX_POOL_SIZE) {
    throw new RangeError(`the pool must hold at most ${MAX_POOL_SIZE} numbers, got ${size}`);
  }
  if (labels != null) {
    if (labels.length === 0) {
      throw new RangeError('labels must not be empty; omit them or pass null for no labels');
    }
    if (size % labels.length !== 0) {
      throw new RangeError(
        `the pool size (${size}) must be divisible by the number of labels (${labels.length})`,
      );
    }
  }
}

function labelInPool(
  min: number,
  max: number,
  labels: readonly string[] | null,
  n: number,
): string | null {
  if (labels === null || !Number.isInteger(n) || n < min || n > max) {
    return null;
  }
  const columnSize = (max - min + 1) / labels.length;
  return labels[Math.floor((n - min) / columnSize)] as string;
}

/**
 * The column label of `n` in a valid pool, or `null` if the pool has no labels or `n` is not in
 * the pool.
 */
export function labelForNumber(config: PoolConfig, n: number): string | null {
  return labelInPool(config.min, config.max, config.labels ?? null, n);
}

/**
 * Creates a draw engine for a fresh game, or for a resumed game when `alreadyDrawn` lists the
 * numbers its history has drawn.
 *
 * @param random The random source. The host passes one backed by `crypto.getRandomValues`.
 * @param config The pool to draw from. Defaults to {@link DEFAULT_POOL_CONFIG}.
 * @param alreadyDrawn The numbers drawn before, in draw order. They are never drawn again.
 * @throws {RangeError} If the config is invalid, or `alreadyDrawn` has a number outside the pool
 *   or the same number twice.
 */
export function createDrawEngine(
  random: RandomSource,
  config: PoolConfig = DEFAULT_POOL_CONFIG,
  alreadyDrawn: readonly number[] = [],
): DrawEngine {
  validatePoolConfig(config);
  const { min, max } = config;
  const labels = config.labels == null ? null : [...config.labels];

  const drawn: number[] = [];
  const seen = new Set<number>();
  for (const n of alreadyDrawn) {
    if (!Number.isInteger(n) || n < min || n > max) {
      throw new RangeError(`alreadyDrawn: ${String(n)} is not in the pool ${min}-${max}`);
    }
    if (seen.has(n)) {
      throw new RangeError(`alreadyDrawn: ${n} appears twice`);
    }
    seen.add(n);
    drawn.push(n);
  }

  // Unordered: a drawn number is replaced by the last one, so removal is O(1).
  const remaining: number[] = [];
  for (let n = min; n <= max; n++) {
    if (!seen.has(n)) {
      remaining.push(n);
    }
  }

  return {
    draw() {
      if (remaining.length === 0) {
        return null;
      }
      const index = randomIntBelow(random, remaining.length);
      const number = remaining[index] as number;
      const last = remaining.pop() as number;
      if (index < remaining.length) {
        remaining[index] = last;
      }
      drawn.push(number);
      return number;
    },
    remaining() {
      return [...remaining].sort((a, b) => a - b);
    },
    drawn() {
      return [...drawn];
    },
    isFinished() {
      return remaining.length === 0;
    },
    labelOf(n) {
      return labelInPool(min, max, labels, n);
    },
  };
}
