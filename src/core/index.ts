/**
 * UI-independent logic: draw engine, game state, and effect selection.
 *
 * Rules for this directory:
 * - No DOM or browser API access (`document`, `window`, `localStorage`, ...).
 * - No imports from `src/host/` or `src/effects/`.
 *
 * This keeps the logic reusable by a future participant `card` app and testable without a browser.
 */

export { BINGO_MAX_NUMBER, BINGO_MIN_NUMBER } from './constants';
export {
  createCryptoRandomSource,
  randomIntBelow,
  type RandomSource,
  type RandomValuesProvider,
} from './random';
export {
  createDrawEngine,
  DEFAULT_POOL_CONFIG,
  type DrawEngine,
  MAX_POOL_SIZE,
  type PoolConfig,
} from './drawEngine';
