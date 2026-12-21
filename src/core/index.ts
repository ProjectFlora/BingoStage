/**
 * UI-independent logic: draw engine, game state, and effect selection.
 *
 * Rules for this directory:
 * - No DOM or browser API access (`document`, `window`, `localStorage`, ...).
 * - No imports from `src/host/` or `src/effects/`.
 *
 * This keeps the logic reusable by a future participant `card` app and testable without a browser.
 */

/** Numbers used in a standard 75-ball bingo game. */
export const BINGO_MIN_NUMBER = 1;
export const BINGO_MAX_NUMBER = 75;
