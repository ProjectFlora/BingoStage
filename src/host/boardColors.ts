/**
 * The colors of the number board's three states. They differ in lightness (dark, mid, bright), not
 * hue alone, and each text color meets 4.5:1 contrast on its background (see the tests). The
 * projection view sets them as CSS custom properties, `--board-{state}-bg` and `--board-{state}-text`.
 */
import type { BoardCellState } from './numberBoard';

export interface BoardColor {
  /** A `#rrggbb` color. */
  readonly background: string;
  /** A `#rrggbb` color. */
  readonly text: string;
}

export const BOARD_COLORS: Readonly<Record<BoardCellState, BoardColor>> = Object.freeze({
  'not-drawn': { background: '#161a23', text: '#8f98a8' },
  drawn: { background: '#4b5568', text: '#ffffff' },
  latest: { background: '#ffd23f', text: '#111111' },
});

/** The CSS custom properties that carry {@link BOARD_COLORS}. */
export function boardColorProperties(): [name: string, value: string][] {
  return Object.entries(BOARD_COLORS).flatMap(([state, color]) => [
    [`--board-${state}-bg`, color.background],
    [`--board-${state}-text`, color.text],
  ]);
}
