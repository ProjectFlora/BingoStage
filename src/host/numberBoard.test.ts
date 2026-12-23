import { describe, expect, it } from 'vitest';
import { createGameState } from '../core';
import { boardGridSize, buildNumberBoard } from './numberBoard';

const standardPool = createGameState().pool;

describe('buildNumberBoard', () => {
  it('splits the 75-ball pool into B I N G O columns of 15', () => {
    const board = buildNumberBoard(standardPool, [], null);
    expect(board.labeled).toBe(true);
    expect(board.columns.map((c) => c.label)).toEqual(['B', 'I', 'N', 'G', 'O']);
    for (const column of board.columns) {
      expect(column.cells).toHaveLength(15);
      expect(column.cells.every((cell) => cell.label === column.label)).toBe(true);
    }
    expect(board.columns[0]?.cells.map((c) => c.number)).toEqual(
      Array.from({ length: 15 }, (_, i) => i + 1),
    );
    expect(board.columns[4]?.cells.at(-1)?.number).toBe(75);
  });

  it('marks every number not drawn before the first draw', () => {
    const board = buildNumberBoard(standardPool, [], null);
    const states = board.columns.flatMap((c) => c.cells.map((cell) => cell.state));
    expect(new Set(states)).toEqual(new Set(['not-drawn']));
  });

  it('marks the drawn numbers and the latest one', () => {
    const board = buildNumberBoard(standardPool, [7, 42, 75], 75);
    const stateOf = (n: number) =>
      board.columns.flatMap((c) => c.cells).find((cell) => cell.number === n)?.state;
    expect(stateOf(7)).toBe('drawn');
    expect(stateOf(42)).toBe('drawn');
    expect(stateOf(75)).toBe('latest');
    expect(stateOf(1)).toBe('not-drawn');
  });

  it('marks the latest number even if the drawn list leaves it out', () => {
    const board = buildNumberBoard(standardPool, [3], 9);
    const cells = board.columns[0]?.cells ?? [];
    expect(cells[2]?.state).toBe('drawn');
    expect(cells[8]?.state).toBe('latest');
  });

  it('follows custom labels and offsets', () => {
    const board = buildNumberBoard({ min: 11, max: 16, labels: ['Red', 'Blue'] }, [15], null);
    expect(board.columns).toEqual([
      {
        label: 'Red',
        cells: [11, 12, 13].map((number) => ({ number, label: 'Red', state: 'not-drawn' })),
      },
      {
        label: 'Blue',
        cells: [
          { number: 14, label: 'Blue', state: 'not-drawn' },
          { number: 15, label: 'Blue', state: 'drawn' },
          { number: 16, label: 'Blue', state: 'not-drawn' },
        ],
      },
    ]);
  });

  it('puts a pool without labels in one plain group', () => {
    const board = buildNumberBoard({ min: 1, max: 90, labels: null }, [90], 90);
    expect(board.labeled).toBe(false);
    expect(board.columns).toHaveLength(1);
    expect(board.columns[0]?.label).toBeNull();
    expect(board.columns[0]?.cells).toHaveLength(90);
    expect(board.columns[0]?.cells.at(-1)).toEqual({ number: 90, label: null, state: 'latest' });
  });
});

describe('boardGridSize', () => {
  it('turns labeled columns into rows for the full-screen board', () => {
    expect(boardGridSize(buildNumberBoard(standardPool, [], null))).toEqual({
      compact: { columns: 5, rows: 16 },
      full: { columns: 16, rows: 5 },
    });
  });

  it('uses rows of 10 for a pool without labels', () => {
    const size = { columns: 10, rows: 8 };
    expect(boardGridSize(buildNumberBoard({ min: 1, max: 75, labels: null }, [], null))).toEqual({
      compact: size,
      full: size,
    });
  });

  it('widens the plain grid in multiples of 10 for a large pool, shaped for each layout', () => {
    expect(boardGridSize(buildNumberBoard({ min: 1, max: 2000, labels: null }, [], null))).toEqual({
      compact: { columns: 30, rows: 67 },
      full: { columns: 50, rows: 40 },
    });
    expect(
      boardGridSize(buildNumberBoard({ min: 1, max: 10_000, labels: null }, [], null)),
    ).toEqual({
      compact: { columns: 70, rows: 143 },
      full: { columns: 120, rows: 84 },
    });
  });

  it('keeps rows of 10 for a 90-ball pool in both layouts', () => {
    const size = { columns: 10, rows: 9 };
    expect(boardGridSize(buildNumberBoard({ min: 1, max: 90, labels: null }, [], null))).toEqual({
      compact: size,
      full: size,
    });
  });
});
