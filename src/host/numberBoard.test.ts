import { describe, expect, it } from 'vitest';
import { createGameState, type StoredPool } from '../core';
import {
  boardGridSize,
  buildBoardPages,
  buildNumberBoard,
  countBoardPages,
  latestBoardPage,
  needsBoardPaging,
  pageGridFor,
} from './numberBoard';

const standardPool = createGameState().pool;

/** A pool of `count` numbers per label, or of `count` numbers without labels. */
function poolOf(count: number, labels: readonly string[] | null = null): StoredPool {
  const size = labels === null ? count : count * labels.length;
  return { min: 1, max: size, labels };
}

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

describe('pageGridFor', () => {
  it('sizes pages by the digit count of the pool, single-page pools included', () => {
    expect(pageGridFor({ min: 1, max: 75, labels: null })).toEqual({ columns: 10, rows: 15 });
    expect(pageGridFor({ min: 1000, max: 1074, labels: null })).toEqual({
      columns: 10,
      rows: 15,
    });
    expect(pageGridFor({ min: 1, max: 99_999, labels: null })).toEqual({ columns: 10, rows: 15 });
    expect(pageGridFor({ min: 100_000, max: 100_100, labels: null })).toEqual({
      columns: 8,
      rows: 15,
    });
    expect(pageGridFor({ min: 1_000_000, max: 1_000_100, labels: null })).toEqual({
      columns: 6,
      rows: 15,
    });
    expect(pageGridFor({ min: 100_000_000, max: 100_000_100, labels: null })).toEqual({
      columns: 6,
      rows: 15,
    });
  });
});

describe('needsBoardPaging', () => {
  it('keeps the standard 75-ball board and the 90-ball board on one page', () => {
    expect(needsBoardPaging(standardPool)).toBe(false);
    expect(needsBoardPaging(poolOf(10, ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I']))).toBe(false);
  });

  it('pages an unlabeled pool over its page grid, and keeps a 1-150 pool on one page', () => {
    expect(needsBoardPaging(poolOf(150))).toBe(false);
    expect(needsBoardPaging(poolOf(151))).toBe(true);
    expect(needsBoardPaging(poolOf(2_000))).toBe(true);
  });

  it('pages a labeled pool past 15 labels or its single-page cell limit', () => {
    expect(needsBoardPaging(poolOf(15, ['A', 'B', 'C', 'D', 'E']))).toBe(false);
    expect(needsBoardPaging(poolOf(16, ['A', 'B', 'C', 'D', 'E']))).toBe(true);
    expect(
      needsBoardPaging(
        poolOf(
          15,
          Array.from({ length: 16 }, (_, i) => `L${i}`),
        ),
      ),
    ).toBe(true);
  });

  it('applies the digit-count limits of the approval to labeled pools from 4 digits', () => {
    // 4 digits: 11 cells fit one page, 12 do not. 5 digits: 9 fit, 10 do not.
    expect(needsBoardPaging({ min: 1_000, max: 1_054, labels: ['A', 'B', 'C', 'D', 'E'] })).toBe(
      false,
    );
    expect(needsBoardPaging({ min: 1_000, max: 1_059, labels: ['A', 'B', 'C', 'D', 'E'] })).toBe(
      true,
    );
    expect(needsBoardPaging({ min: 10_000, max: 10_044, labels: ['A', 'B', 'C', 'D', 'E'] })).toBe(
      false,
    );
    expect(needsBoardPaging({ min: 10_000, max: 10_049, labels: ['A', 'B', 'C', 'D', 'E'] })).toBe(
      true,
    );
  });
});

describe('buildBoardPages', () => {
  const pageNumbers = (columns: readonly { cells: readonly { number: number }[] }[]) =>
    columns.flatMap((column) => column.cells.map((cell) => cell.number));

  it('keeps the standard 75-ball board on one page, rendered as today', () => {
    const board = buildNumberBoard(standardPool, [7], 7);
    const pages = buildBoardPages(standardPool, [7], 7, pageGridFor(standardPool));
    expect(pages.pages).toHaveLength(1);
    expect(pages.pages[0]?.grid).toEqual({ columns: 16, rows: 5 });
    expect(pages.pages[0]?.board).toEqual(board);
    expect(pages.latestPage).toBe(0);
  });

  it('keeps a 90-ball board (9 labels of 10) on one page', () => {
    const pool = poolOf(10, ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I']);
    const pages = buildBoardPages(pool, [], null, pageGridFor(pool));
    expect(pages.pages).toHaveLength(1);
    expect(pages.pages[0]?.grid).toEqual({ columns: 11, rows: 9 });
  });

  it('keeps a small unlabeled pool on one page of the digit-count grid', () => {
    const full = buildBoardPages(poolOf(150), [], null, pageGridFor(poolOf(150)));
    expect(full.pages).toHaveLength(1);
    expect(full.pages[0]?.grid).toEqual({ columns: 10, rows: 15 });
    // 1-90 stays the 10x9 grid it renders on today.
    const ninety = buildBoardPages(poolOf(90), [], null, pageGridFor(poolOf(90)));
    expect(ninety.pages).toHaveLength(1);
    expect(ninety.pages[0]?.grid).toEqual({ columns: 10, rows: 9 });
  });

  it('pages an unlabeled pool on a supplied grid smaller than its digit-count grid', () => {
    // 1-100 fits the 10x15 digit-count grid on one page, but not a 5x10 grid of 50 cells.
    const pool = poolOf(100);
    const grid = { columns: 5, rows: 10 };
    // The paging decision, the page count, the latest page, and the built pages all agree.
    expect(needsBoardPaging(pool, grid)).toBe(true);
    expect(countBoardPages(pool, grid)).toBe(2);
    expect(latestBoardPage(pool, grid, 80)).toBe(1);
    const pages = buildBoardPages(pool, [], null, grid);
    expect(pages.pages).toHaveLength(2);
    expect(pageNumbers(pages.pages[0]?.board.columns ?? [])).toEqual(
      Array.from({ length: 50 }, (_, i) => i + 1),
    );
    expect(pageNumbers(pages.pages[1]?.board.columns ?? [])).toEqual(
      Array.from({ length: 50 }, (_, i) => 51 + i),
    );
    expect(pages.pages[0]?.grid).toEqual(grid);
    expect(pages.pages[1]?.grid).toEqual(grid);
  });

  it('lays a pool that fits one supplied grid out on that grid', () => {
    // 1-40 fits the 5x10 grid (50 cells), so it stays one page — on the supplied columns, not the
    // 10-column digit-count grid.
    const pool = poolOf(40);
    const grid = { columns: 5, rows: 10 };
    expect(needsBoardPaging(pool, grid)).toBe(false);
    const pages = buildBoardPages(pool, [], null, grid);
    expect(pages.pages).toHaveLength(1);
    expect(pages.pages[0]?.grid).toEqual({ columns: 5, rows: 8 });
  });

  it('pages a 1-2,000 pool into 14 pages, the last one partial', () => {
    const pool = poolOf(2_000);
    const pages = buildBoardPages(pool, [150, 160], 160, pageGridFor(pool));
    expect(pages.pages).toHaveLength(14);
    expect(pages.pages[0]?.grid).toEqual({ columns: 10, rows: 15 });
    expect(pages.pages[12]?.grid).toEqual({ columns: 10, rows: 15 });
    // The partial last page holds 50 numbers in 5 rows, so its text only grows.
    expect(pages.pages[13]?.grid).toEqual({ columns: 10, rows: 5 });
    expect(pageNumbers(pages.pages[0]?.board.columns ?? [])).toEqual(
      Array.from({ length: 150 }, (_, i) => i + 1),
    );
    expect(pageNumbers(pages.pages[13]?.board.columns ?? [])).toEqual(
      Array.from({ length: 50 }, (_, i) => 1_951 + i),
    );
    // The states land on the pages holding their numbers.
    const stateOf = (page: number, number: number) =>
      pages.pages[page]?.board.columns[0]?.cells.find((cell) => cell.number === number)?.state;
    expect(stateOf(0, 150)).toBe('drawn');
    expect(stateOf(1, 160)).toBe('latest');
    expect(stateOf(1, 151)).toBe('not-drawn');
  });

  it('pages a 1-10,000 pool into 67 pages', () => {
    const pool = poolOf(10_000);
    const pages = buildBoardPages(pool, [], null, pageGridFor(pool));
    expect(pages.pages).toHaveLength(67);
    expect(pages.pages[66]?.grid).toEqual({ columns: 10, rows: 10 });
  });

  it('pages 5- and 6-digit pools on their digit-count grids', () => {
    // 100,001-100,120: 6 digits, one page of the 8x15 grid instead of today's ~12.6 px board.
    const onePage = buildBoardPages(
      { min: 100_001, max: 100_120, labels: null },
      [],
      null,
      pageGridFor({ min: 100_001, max: 100_120, labels: null }),
    );
    expect(onePage.pages).toHaveLength(1);
    expect(onePage.pages[0]?.grid).toEqual({ columns: 8, rows: 15 });
    // 100,001-110,000: 10,000 six-digit numbers, 84 pages of 120 on the 8x15 grid.
    const pool = { min: 100_001, max: 110_000, labels: null };
    const pages = buildBoardPages(pool, [], null, pageGridFor(pool));
    expect(pages.pages).toHaveLength(84);
    expect(pages.pages[0]?.grid).toEqual({ columns: 8, rows: 15 });
    expect(pages.pages[83]?.grid).toEqual({ columns: 8, rows: 5 });
  });

  it('pages a 5x2,000 labeled pool into 223 pages of 5 rows and 10 columns', () => {
    const pool = poolOf(2_000, ['A', 'B', 'C', 'D', 'E']);
    const pages = buildBoardPages(pool, [], null, pageGridFor(pool));
    expect(pages.pages).toHaveLength(223);
    expect(pages.pages[0]?.grid).toEqual({ columns: 10, rows: 5 });
    // 9 cells per label per page (the 5-digit limit), the last chunk holds the remaining 2.
    expect(pages.pages[0]?.board.columns.map((c) => c.cells)).toHaveLength(5);
    expect(pages.pages[0]?.board.columns[0]?.cells).toHaveLength(9);
    expect(pages.pages[222]?.board.columns[0]?.cells).toHaveLength(2);
    // The grid stays at the cell limit, so the thin last chunk keeps the font size.
    expect(pages.pages[222]?.grid).toEqual({ columns: 10, rows: 5 });
  });

  it('pages a 100x100 labeled pool into 7 label blocks of 12 cell chunks', () => {
    const pool = poolOf(
      100,
      Array.from({ length: 100 }, (_, i) => `L${i}`),
    );
    const pages = buildBoardPages(pool, [], null, pageGridFor(pool));
    expect(pages.pages).toHaveLength(7 * 12);
    expect(pages.pages[0]?.grid).toEqual({ columns: 10, rows: 15 });
    // The 6th block holds 10 labels, and a block starts after the 12 chunks of the one before.
    expect(pages.pages[12]?.board.columns).toHaveLength(15);
    expect(pages.pages[7 * 12 - 1]?.board.columns).toHaveLength(10);
  });

  it('sweeps cell chunks first, then label blocks, with all labels of a block together', () => {
    const pool = poolOf(25, ['A', 'B', 'C']);
    const pages = buildBoardPages(pool, [], null, pageGridFor(pool));
    expect(pages.pages).toHaveLength(3);
    expect(
      pages.pages.map((page) =>
        page.board.columns.map((column) => [
          column.label,
          column.cells[0]?.number,
          column.cells.at(-1)?.number,
        ]),
      ),
    ).toEqual([
      [
        ['A', 1, 9],
        ['B', 26, 34],
        ['C', 51, 59],
      ],
      [
        ['A', 10, 18],
        ['B', 35, 43],
        ['C', 60, 68],
      ],
      [
        ['A', 19, 25],
        ['B', 44, 50],
        ['C', 69, 75],
      ],
    ]);
  });

  it('pages the 5x15 pools of 4- and 5-digit numbers the approval asks for', () => {
    // 4 digits: 15 cells exceed the 11-cell limit, so the pool pages 11 + 4 cells per label.
    const four = { min: 1_000, max: 1_074, labels: ['A', 'B', 'C', 'D', 'E'] };
    const fourPages = buildBoardPages(four, [], null, pageGridFor(four));
    expect(fourPages.pages).toHaveLength(2);
    expect(fourPages.pages[0]?.grid).toEqual({ columns: 12, rows: 5 });
    expect(fourPages.pages[0]?.board.columns[0]?.cells).toHaveLength(11);
    expect(fourPages.pages[1]?.board.columns[0]?.cells).toHaveLength(4);
    expect(fourPages.pages[1]?.board.columns[0]?.cells[0]?.number).toBe(1_011);

    // 5 digits: the 9-cell limit pages the same pool 9 + 6 cells per label.
    const five = { min: 10_000, max: 10_074, labels: ['A', 'B', 'C', 'D', 'E'] };
    const fivePages = buildBoardPages(five, [], null, pageGridFor(five));
    expect(fivePages.pages).toHaveLength(2);
    expect(fivePages.pages[0]?.grid).toEqual({ columns: 10, rows: 5 });
    expect(fivePages.pages[0]?.board.columns[0]?.cells).toHaveLength(9);
    expect(fivePages.pages[1]?.board.columns[0]?.cells).toHaveLength(6);
    expect(fivePages.pages[1]?.board.columns[0]?.cells[0]?.number).toBe(10_009);
  });

  it('marks the states on the pages of a labeled pool', () => {
    const pool = poolOf(2_000, ['A', 'B', 'C', 'D', 'E']);
    const pages = buildBoardPages(pool, [9, 2_500], 2_500, pageGridFor(pool));
    const stateOf = (page: number, column: number, number: number) =>
      pages.pages[page]?.board.columns[column]?.cells.find((cell) => cell.number === number)?.state;
    // 9 is in label A's first chunk (page 0); 2,500 is in label B, cell chunk 55.
    expect(stateOf(0, 0, 9)).toBe('drawn');
    expect(stateOf(55, 1, 2_500)).toBe('latest');
  });
});

describe('countBoardPages and latestBoardPage', () => {
  it('counts the pages arithmetically, equal to buildBoardPages for each pool', () => {
    const pools: StoredPool[] = [
      standardPool,
      poolOf(10, ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I']),
      poolOf(150),
      poolOf(151),
      poolOf(2_000),
      poolOf(10_000),
      { min: 100_001, max: 110_000, labels: null },
      { min: 10_001, max: 10_120, labels: null },
      poolOf(2_000, ['A', 'B', 'C', 'D', 'E']),
      poolOf(
        100,
        Array.from({ length: 100 }, (_, i) => `L${i}`),
      ),
      { min: 1_000, max: 1_074, labels: ['A', 'B', 'C', 'D', 'E'] },
      { min: 10_000, max: 10_074, labels: ['A', 'B', 'C', 'D', 'E'] },
    ];
    for (const pool of pools) {
      const grid = pageGridFor(pool);
      expect(countBoardPages(pool, grid)).toBe(buildBoardPages(pool, [], null, grid).pages.length);
    }
  });

  it('returns page 0 before the first draw and the page of the latest after', () => {
    const pool = poolOf(2_000);
    const grid = pageGridFor(pool);
    expect(latestBoardPage(pool, grid, null)).toBe(0);
    // Pages hold 150 numbers: 1-150 on page 0, 151-300 on page 1.
    expect(latestBoardPage(pool, grid, 150)).toBe(0);
    expect(latestBoardPage(pool, grid, 151)).toBe(1);
    expect(latestBoardPage(pool, grid, 2_000)).toBe(13);

    const labeled = poolOf(2_000, ['A', 'B', 'C', 'D', 'E']);
    const labeledGrid = pageGridFor(labeled);
    expect(latestBoardPage(labeled, labeledGrid, null)).toBe(0);
    // Label B starts at 2,001; cell chunk 55 (9 cells each) holds cells 495-503, so 2,500.
    expect(latestBoardPage(labeled, labeledGrid, 2_001)).toBe(0);
    expect(latestBoardPage(labeled, labeledGrid, 2_500)).toBe(55);
    // The last page holds the thin last chunk (cells 1,998-2,000) of every label.
    expect(latestBoardPage(labeled, labeledGrid, 10_000)).toBe(222);
  });

  it('selects the page of the latest number when labels repeat', () => {
    // Repeated labels are valid: validatePoolConfig accepts them. The column of the latest number
    // must come from its offset, not from its label text, or the automatic page hides the latest
    // draw (review finding on #64).
    const pool = { min: 1, max: 80, labels: ['A', 'A'] };
    const grid = pageGridFor(pool);
    // perLabel 40, 9 cells per chunk: each page holds one chunk of both columns, so page 0 holds
    // 1-9 and 41-49, page 1 holds 10-18 and 50-58, and page 4 the thin last chunks 37-40, 77-80.
    expect(countBoardPages(pool, grid)).toBe(5);
    expect(latestBoardPage(pool, grid, 1)).toBe(0);
    expect(latestBoardPage(pool, grid, 40)).toBe(4);
    expect(latestBoardPage(pool, grid, 41)).toBe(0);
    expect(latestBoardPage(pool, grid, 50)).toBe(1);
    expect(latestBoardPage(pool, grid, 80)).toBe(4);
    // The selected page holds the number on the pages buildBoardPages lays out.
    const latest = 50;
    const built = buildBoardPages(pool, [latest], latest, grid);
    const page = built.latestPage;
    expect(latestBoardPage(pool, grid, latest)).toBe(page);
    const holds = built.pages[page]?.board.columns.some((column) =>
      column.cells.some((cell) => cell.number === latest),
    );
    expect(holds).toBe(true);
  });

  it('keeps latestBoardPage within the pages of a pool that fits one', () => {
    expect(latestBoardPage(standardPool, pageGridFor(standardPool), 75)).toBe(0);
    expect(latestBoardPage(poolOf(90), pageGridFor(poolOf(90)), 90)).toBe(0);
  });
});

describe('board text size (#118)', () => {
  const pageNumbers = (columns: readonly { cells: readonly { number: number }[] }[]) =>
    columns.flatMap((column) => column.cells.map((cell) => cell.number));

  it('keeps the digit-count columns and drops the page rows at the large size', () => {
    expect(pageGridFor({ min: 1, max: 9_999, labels: null }, 'large')).toEqual({
      columns: 10,
      rows: 10,
    });
    expect(pageGridFor({ min: 100_000, max: 100_100, labels: null }, 'large')).toEqual({
      columns: 8,
      rows: 10,
    });
    expect(pageGridFor({ min: 1_000_000, max: 1_000_100, labels: null }, 'large')).toEqual({
      columns: 6,
      rows: 10,
    });
    // The standard size is unchanged by the parameter.
    expect(pageGridFor({ min: 1, max: 9_999, labels: null })).toEqual({ columns: 10, rows: 15 });
  });

  it('pages a 1-150 pool into two pages at the large size and keeps it on one at the standard', () => {
    const pool = poolOf(150);
    expect(countBoardPages(pool, pageGridFor(pool))).toBe(1);
    const grid = pageGridFor(pool, 'large');
    expect(needsBoardPaging(pool, grid, 'large')).toBe(true);
    expect(countBoardPages(pool, grid, 'large')).toBe(2);
    expect(latestBoardPage(pool, grid, 100, 'large')).toBe(0);
    expect(latestBoardPage(pool, grid, 101, 'large')).toBe(1);
    const pages = buildBoardPages(pool, [100, 101], 101, grid, 'large');
    expect(pages.pages).toHaveLength(2);
    expect(pages.pages[0]?.grid).toEqual({ columns: 10, rows: 10 });
    expect(pages.pages[1]?.grid).toEqual({ columns: 10, rows: 5 });
    expect(pageNumbers(pages.pages[0]?.board.columns ?? [])).toEqual(
      Array.from({ length: 100 }, (_, i) => i + 1),
    );
    expect(pageNumbers(pages.pages[1]?.board.columns ?? [])).toEqual(
      Array.from({ length: 50 }, (_, i) => 101 + i),
    );
    expect(pages.latestPage).toBe(1);
  });

  it('keeps a pool that fits the large grid on one page', () => {
    const pool = poolOf(90);
    const grid = pageGridFor(pool, 'large');
    expect(needsBoardPaging(pool, grid, 'large')).toBe(false);
    const pages = buildBoardPages(pool, [], null, grid, 'large');
    expect(pages.pages).toHaveLength(1);
    expect(pages.pages[0]?.grid).toEqual({ columns: 10, rows: 9 });
  });

  it('pages the standard 75-ball board into three pages at the large size', () => {
    const grid = pageGridFor(standardPool, 'large');
    expect(needsBoardPaging(standardPool, grid, 'large')).toBe(true);
    expect(countBoardPages(standardPool, grid, 'large')).toBe(3);
    const pages = buildBoardPages(standardPool, [1, 16, 75], 75, grid, 'large');
    expect(pages.pages).toHaveLength(3);
    // Each page holds six cells of every label, the label column included; the last chunk is thin.
    const widths = pages.pages.map((page) => page.board.columns[0]?.cells.length);
    expect(widths).toEqual([6, 6, 3]);
    expect(pages.pages[0]?.grid).toEqual({ columns: 7, rows: 5 });
    expect(pages.pages[2]?.grid).toEqual({ columns: 7, rows: 5 });
    // Page 0 sweeps the first six numbers of every column; page 2 the last ones.
    expect(pageNumbers(pages.pages[0]?.board.columns ?? [])).toEqual([
      1, 2, 3, 4, 5, 6, 16, 17, 18, 19, 20, 21, 31, 32, 33, 34, 35, 36, 46, 47, 48, 49, 50, 51, 61,
      62, 63, 64, 65, 66,
    ]);
    expect(pageNumbers(pages.pages[2]?.board.columns ?? [])).toEqual([
      13, 14, 15, 28, 29, 30, 43, 44, 45, 58, 59, 60, 73, 74, 75,
    ]);
    // 75 is in the last chunk of every label: the latest page holds it.
    expect(pages.latestPage).toBe(2);
    expect(latestBoardPage(standardPool, grid, 75, 'large')).toBe(2);
  });

  it('splits more than ten labels into blocks at the large size', () => {
    const pool = poolOf(
      5,
      Array.from({ length: 12 }, (_, i) => `L${i}`),
    );
    // Standard: 12 labels fit one page of 15, 5 cells fit the single-page limit.
    expect(countBoardPages(pool, pageGridFor(pool))).toBe(1);
    const grid = pageGridFor(pool, 'large');
    // Large: 10 labels per page, so the 12 labels form two blocks; 5 cells fit the 6-cell page.
    expect(countBoardPages(pool, grid, 'large')).toBe(2);
    const pages = buildBoardPages(pool, [], null, grid, 'large');
    expect(pages.pages).toHaveLength(2);
    expect(pages.pages[0]?.grid).toEqual({ columns: 7, rows: 10 });
    expect(pages.pages[1]?.grid).toEqual({ columns: 7, rows: 2 });
    expect(pages.pages[0]?.board.columns).toHaveLength(10);
    expect(pages.pages[1]?.board.columns.map((column) => column.label)).toEqual(['L10', 'L11']);
  });

  it('keeps the four-digit page limits at two thirds at the large size', () => {
    // 5 labels of 15 four-digit numbers: 11 cells per page standard (2 pages), 7 large (3 pages).
    const pool = { min: 1_000, max: 1_074, labels: ['A', 'B', 'C', 'D', 'E'] };
    expect(countBoardPages(pool, pageGridFor(pool))).toBe(2);
    const grid = pageGridFor(pool, 'large');
    expect(countBoardPages(pool, grid, 'large')).toBe(3);
    const pages = buildBoardPages(pool, [], null, grid, 'large');
    expect(pages.pages[0]?.grid).toEqual({ columns: 8, rows: 5 });
    expect(pages.pages[0]?.board.columns[0]?.cells).toHaveLength(7);
    expect(pages.pages[2]?.board.columns[0]?.cells).toHaveLength(1);
  });

  it('agrees with the built pages at both sizes for representative pools', () => {
    const pools: StoredPool[] = [
      standardPool,
      poolOf(150),
      poolOf(151),
      poolOf(2_000),
      poolOf(2_000, ['A', 'B', 'C', 'D', 'E']),
      poolOf(
        5,
        Array.from({ length: 12 }, (_, i) => `L${i}`),
      ),
      { min: 1_000, max: 1_074, labels: ['A', 'B', 'C', 'D', 'E'] },
      { min: 100_000, max: 100_050, labels: null },
    ];
    for (const size of ['standard', 'large'] as const) {
      for (const pool of pools) {
        const grid = pageGridFor(pool, size);
        const built = buildBoardPages(pool, [], null, grid, size);
        expect(countBoardPages(pool, grid, size)).toBe(built.pages.length);
        // The latest page of a drawn number holds it, at both sizes.
        const numbers = built.pages.flatMap((page) =>
          page.board.columns.flatMap((column) => column.cells.map((cell) => cell.number)),
        );
        for (const latest of [pool.min, Math.floor((pool.min + pool.max) / 2), pool.max]) {
          const page = latestBoardPage(pool, grid, latest, size);
          expect(page).toBeGreaterThanOrEqual(0);
          expect(page).toBeLessThan(built.pages.length);
          const builtLatest = buildBoardPages(pool, [latest], latest, grid, size);
          expect(builtLatest.latestPage).toBe(page);
          expect(
            builtLatest.pages[page]?.board.columns.some((column) =>
              column.cells.some((cell) => cell.number === latest),
            ),
          ).toBe(true);
          expect(numbers).toContain(latest);
        }
      }
    }
  });
});
