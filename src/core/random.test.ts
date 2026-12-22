import { describe, expect, it } from 'vitest';
import { createCryptoRandomSource, randomIntBelow, type RandomSource } from './random';

/** A source that returns the given values in order, and fails if it runs out. */
function scripted(values: readonly number[]): RandomSource & { calls: number } {
  const source = {
    calls: 0,
    nextUint32() {
      const value = values[source.calls];
      if (value === undefined) {
        throw new Error('scripted source exhausted');
      }
      source.calls++;
      return value;
    },
  };
  return source;
}

describe('randomIntBelow', () => {
  it('maps accepted values with the remainder', () => {
    expect(randomIntBelow(scripted([0]), 75)).toBe(0);
    expect(randomIntBelow(scripted([74]), 75)).toBe(74);
    expect(randomIntBelow(scripted([75]), 75)).toBe(0);
    expect(randomIntBelow(scripted([1_000_001]), 10)).toBe(1);
  });

  it('rejects values at or above the largest multiple of the bound', () => {
    // 2^32 % 3 === 1, so the limit is 2^32 - 1 and only 0xFFFFFFFF is rejected.
    const source = scripted([0xffffffff, 5]);
    expect(randomIntBelow(source, 3)).toBe(2);
    expect(source.calls).toBe(2);

    // 2^32 % 75 === 46, so values from 2^32 - 46 upward are rejected.
    const limit = 2 ** 32 - 46;
    const source75 = scripted([limit, limit + 10, 0xffffffff, limit - 1]);
    expect(randomIntBelow(source75, 75)).toBe((limit - 1) % 75);
    expect(source75.calls).toBe(4);
  });

  it('never rejects when the bound divides 2^32', () => {
    const source = scripted([0xffffffff]);
    expect(randomIntBelow(source, 2 ** 16)).toBe(0xffff);
    expect(randomIntBelow(scripted([0xffffffff]), 2 ** 32)).toBe(0xffffffff);
  });

  it('returns 0 for a bound of 1', () => {
    expect(randomIntBelow(scripted([123_456]), 1)).toBe(0);
  });

  it.each([0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 32 + 1])(
    'throws for the invalid bound %s',
    (bound) => {
      expect(() => randomIntBelow(scripted([0]), bound)).toThrow(RangeError);
    },
  );

  it.each([-1, 0.5, 2 ** 32, Number.NaN])('throws when the source returns %s', (value) => {
    expect(() => randomIntBelow(scripted([value]), 10)).toThrow(RangeError);
  });
});

describe('createCryptoRandomSource', () => {
  it('returns the values written by the injected provider, refilling in batches', () => {
    let counter = 0;
    let fills = 0;
    const provider = {
      getRandomValues(array: Uint32Array<ArrayBuffer>) {
        fills++;
        for (let i = 0; i < array.length; i++) {
          array[i] = counter++;
        }
        return array;
      },
    };
    const source = createCryptoRandomSource(provider);

    expect(fills).toBe(0);
    const values = Array.from({ length: 100 }, () => source.nextUint32());
    expect(values).toEqual(Array.from({ length: 100 }, (_, i) => i));
    expect(fills).toBe(2);
  });
});
