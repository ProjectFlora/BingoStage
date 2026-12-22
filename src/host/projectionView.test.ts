import { describe, expect, it } from 'vitest';
import { nextFit } from './projectionView';

describe('nextFit', () => {
  const box = { width: 800, height: 600 };

  it('keeps content that fits', () => {
    expect(nextFit(1, box, { width: 800, height: 600 })).toBeNull();
    expect(nextFit(0.5, box, { width: 400, height: 300 })).toBeNull();
  });

  it('scales down by the tighter of the two directions, with a margin', () => {
    expect(nextFit(1, box, { width: 800, height: 750 })).toBeCloseTo(0.8 * 0.97);
    expect(nextFit(1, box, { width: 1000, height: 600 })).toBeCloseTo(0.8 * 0.97);
  });

  it('scales from the current fit', () => {
    expect(nextFit(0.5, box, { width: 800, height: 1200 })).toBeCloseTo(0.25 * 0.97);
  });
});
