/**
 * Random number helpers for the draw engine.
 *
 * `src/core/` does not read platform globals such as `crypto`, so the random source is injected.
 * The host passes a source backed by `crypto.getRandomValues`; tests pass a seeded or scripted one.
 */

/** A source of uniformly distributed 32-bit unsigned integers. */
export interface RandomSource {
  /** Returns an integer in `[0, 2^32)`, uniformly distributed. */
  nextUint32(): number;
}

/** The part of the Web Crypto API that {@link createCryptoRandomSource} needs. */
export interface RandomValuesProvider {
  // `Uint32Array<ArrayBuffer>`: what `crypto.getRandomValues` accepts, so `crypto` itself fits.
  getRandomValues(array: Uint32Array<ArrayBuffer>): Uint32Array<ArrayBuffer>;
}

const UINT32_RANGE = 2 ** 32;

/** Number of 32-bit values fetched from the provider at once. */
const CRYPTO_BUFFER_SIZE = 64;

/**
 * Creates a random source backed by `getRandomValues`, for example `globalThis.crypto`.
 *
 * Values are fetched in batches to avoid one call per draw.
 */
export function createCryptoRandomSource(provider: RandomValuesProvider): RandomSource {
  const buffer = new Uint32Array(CRYPTO_BUFFER_SIZE);
  let next = buffer.length;
  return {
    nextUint32() {
      if (next >= buffer.length) {
        provider.getRandomValues(buffer);
        next = 0;
      }
      return buffer[next++] as number;
    },
  };
}

/**
 * Returns a uniformly distributed integer in `[0, bound)`.
 *
 * Uses rejection sampling: values at or above the largest multiple of `bound` that fits in 32 bits
 * are discarded, so `x % bound` has no modulo bias.
 *
 * @throws {RangeError} If `bound` is not an integer in `[1, 2^32]`, or the source returns a value
 *   that is not an integer in `[0, 2^32)`.
 */
export function randomIntBelow(source: RandomSource, bound: number): number {
  if (!Number.isInteger(bound) || bound < 1 || bound > UINT32_RANGE) {
    throw new RangeError(`bound must be an integer in [1, 2^32], got ${bound}`);
  }
  const limit = UINT32_RANGE - (UINT32_RANGE % bound);
  for (;;) {
    const value = source.nextUint32();
    if (!Number.isInteger(value) || value < 0 || value >= UINT32_RANGE) {
      throw new RangeError(`random source returned ${value}, expected an integer in [0, 2^32)`);
    }
    if (value < limit) {
      return value % bound;
    }
  }
}
