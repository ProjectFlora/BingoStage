import { describe, expect, it } from 'vitest';
import { BINGO_MAX_NUMBER, BINGO_MIN_NUMBER } from './index';

describe('bingo number range', () => {
  it('covers the 75 numbers of a standard game', () => {
    expect(BINGO_MIN_NUMBER).toBe(1);
    expect(BINGO_MAX_NUMBER).toBe(75);
    expect(BINGO_MAX_NUMBER - BINGO_MIN_NUMBER + 1).toBe(75);
  });
});
