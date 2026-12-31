import { describe, it, expect } from 'vitest';
import { digitCountOf } from './poolDigits';

describe('digitCountOf', () => {
  it('counts the digits of the pool max', () => {
    expect(digitCountOf(0)).toBe(1);
    expect(digitCountOf(9)).toBe(1);
    expect(digitCountOf(10)).toBe(2);
    expect(digitCountOf(75)).toBe(2);
    expect(digitCountOf(99)).toBe(2);
    expect(digitCountOf(100)).toBe(3);
    expect(digitCountOf(999)).toBe(3);
    expect(digitCountOf(1000)).toBe(4);
    expect(digitCountOf(9999)).toBe(4);
    expect(digitCountOf(10_000)).toBe(5);
  });

  it('falls back when the host gave no usable pool max', () => {
    expect(digitCountOf(undefined)).toBe(2);
    expect(digitCountOf(-1)).toBe(2);
    expect(digitCountOf(1.5)).toBe(2);
    expect(digitCountOf(Number.NaN)).toBe(2);
    expect(digitCountOf(Number.POSITIVE_INFINITY)).toBe(2);
    expect(digitCountOf(2 ** 53)).toBe(2);
  });

  it('honours a custom fallback', () => {
    expect(digitCountOf(undefined, 3)).toBe(3);
    expect(digitCountOf(-1, 3)).toBe(3);
    expect(digitCountOf(999, 3)).toBe(3);
  });
});
