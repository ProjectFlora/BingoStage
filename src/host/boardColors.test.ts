import { describe, expect, it } from 'vitest';
import { BOARD_COLORS, boardColorProperties } from './boardColors';
import type { BoardCellState } from './numberBoard';

/** WCAG 2 relative luminance of a #rrggbb color. */
function luminance(hex: string): number {
  expect(hex).toMatch(/^#[0-9a-f]{6}$/i);
  const [r = 0, g = 0, b = 0] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

const STATES: readonly BoardCellState[] = ['not-drawn', 'drawn', 'latest'];

describe('BOARD_COLORS', () => {
  it.each(STATES)('give %s numbers at least 4.5:1 text contrast', (state) => {
    const { text, background } = BOARD_COLORS[state];
    expect(contrast(text, background)).toBeGreaterThanOrEqual(4.5);
  });

  it('tell the states apart by lightness: not drawn < drawn < latest', () => {
    const [notDrawn = 0, drawn = 0, latest = 0] = STATES.map((state) =>
      luminance(BOARD_COLORS[state].background),
    );
    expect(notDrawn).toBeLessThan(drawn);
    expect(drawn).toBeLessThan(latest);
  });

  it('computes contrast as WCAG does', () => {
    expect(contrast('#ffffff', '#000000')).toBeCloseTo(21);
    expect(contrast('#767676', '#ffffff')).toBeCloseTo(4.54, 2);
  });
});

describe('boardColorProperties', () => {
  it('names a background and a text property for each state', () => {
    expect(boardColorProperties()).toEqual([
      ['--board-not-drawn-bg', '#161a23'],
      ['--board-not-drawn-text', '#8f98a8'],
      ['--board-drawn-bg', '#4b5568'],
      ['--board-drawn-text', '#ffffff'],
      ['--board-latest-bg', '#ffd23f'],
      ['--board-latest-text', '#111111'],
    ]);
  });
});
