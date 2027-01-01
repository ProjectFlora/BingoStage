/**
 * Digit-count helper for the effects that size themselves from the pool (Slot, Split-flap).
 *
 * The host gives the pool's largest number as `EffectContext.poolMax` (see `types.ts`). It is
 * fixed for the whole game and never depends on the drawn number, so a reel or tile count an
 * effect builds from it cannot hint at the drawn number. Without it the effects fall back to the
 * standard two-digit display.
 */

/**
 * The number of digits of `poolMax`, or `fallback` when the host gave no usable value (absent,
 * not a non-negative safe integer).
 */
export function digitCountOf(poolMax: number | undefined, fallback = 2): number {
  if (poolMax === undefined || !Number.isSafeInteger(poolMax) || poolMax < 0) {
    return fallback;
  }
  return String(poolMax).length;
}
