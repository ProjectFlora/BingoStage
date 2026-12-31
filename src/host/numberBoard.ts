/**
 * The number board: every number of the pool and whether it has been drawn. A plain view model
 * that the projection view writes to the DOM, so it is tested without a DOM.
 */
import { labelForNumber, type StoredPool } from '../core';

/** How the board shows a number. The three states differ in lightness, not hue alone. */
export type BoardCellState = 'not-drawn' | 'drawn' | 'latest';

export interface BoardCell {
  readonly number: number;
  /** The column label of the number, or `null` for a pool without labels. */
  readonly label: string | null;
  readonly state: BoardCellState;
}

/** One column of a pool with labels, or the single group of a pool without them. */
export interface BoardColumn {
  /** The column label, or `null` for a pool without labels. */
  readonly label: string | null;
  /** The numbers of the column, in ascending order. */
  readonly cells: readonly BoardCell[];
}

export interface NumberBoard {
  /** Whether the pool has column labels. A pool without them is shown as a plain grid. */
  readonly labeled: boolean;
  /** One column per label, in label order, or a single column holding the whole pool. */
  readonly columns: readonly BoardColumn[];
}

/**
 * The cell factory of a board build: every number with its state among the drawn ones. Shared by
 * {@link buildNumberBoard} and {@link buildBoardPages}, which show the same cells on different
 * slices of the pool.
 */
function createCellFactory(
  pool: StoredPool,
  drawnSet: Set<number>,
  latest: number | null,
): (number: number) => BoardCell {
  return (number) => ({
    number,
    label: labelForNumber(pool, number),
    state: number === latest ? 'latest' : drawnSet.has(number) ? 'drawn' : 'not-drawn',
  });
}

/**
 * Builds the board of a pool.
 *
 * @param drawn The numbers drawn so far, the latest included.
 * @param latest The newest drawn number, or `null` before the first draw.
 */
export function buildNumberBoard(
  pool: StoredPool,
  drawn: Iterable<number>,
  latest: number | null,
): NumberBoard {
  const drawnSet = new Set(drawn);
  const cellOf = createCellFactory(pool, drawnSet, latest);

  const labels = pool.labels;
  if (labels === null) {
    const cells = Array.from({ length: pool.max - pool.min + 1 }, (_, i) => cellOf(pool.min + i));
    return { labeled: false, columns: [{ label: null, cells }] };
  }

  // The pool splits into equal consecutive columns, one per label (see PoolConfig).
  const perColumn = (pool.max - pool.min + 1) / labels.length;
  return {
    labeled: true,
    columns: labels.map((label, column) => ({
      label,
      cells: Array.from({ length: perColumn }, (_, i) => cellOf(pool.min + column * perColumn + i)),
    })),
  };
}

/**
 * How many numbers a row of the plain grid holds, for a pool without labels. A larger pool gets a
 * multiple of it (see {@link boardGridSize}), so that every row still starts at a round number.
 */
export const PLAIN_GRID_COLUMNS = 10;

/**
 * The width-to-height ratio each layout is shaped for: the full-screen board fills a landscape
 * screen (1024×768 is the smallest supported); the compact board fills the tall slot beside the
 * current number.
 */
export const BOARD_ASPECT = Object.freeze({ compact: 0.5, full: 4 / 3 });

/** Rows and columns of cells, label cells included. */
export interface GridSize {
  readonly columns: number;
  readonly rows: number;
}

/**
 * The plain grid of `count` numbers for a layout of the given aspect: rows of
 * {@link PLAIN_GRID_COLUMNS}, or of a multiple of it when the pool is so large that rows of 10
 * would stack far more rows than the layout's shape holds. Square-ish cells keep the numbers as
 * large as the layout allows.
 */
function plainGrid(count: number, aspect: number): GridSize {
  const multiple = Math.max(1, Math.round(Math.sqrt(count * aspect) / PLAIN_GRID_COLUMNS));
  const columns = PLAIN_GRID_COLUMNS * multiple;
  return { columns, rows: Math.ceil(count / columns) };
}

/**
 * The size of the board's grid in each layout, for sizing its numbers. The compact board shows each
 * label as a column with its label on top; the full-screen board turns them into rows with the
 * label in front, which suits a landscape screen. A pool without labels is a plain grid (see
 * {@link plainGrid}) shaped for each layout.
 */
export function boardGridSize(board: NumberBoard): { compact: GridSize; full: GridSize } {
  const perColumn = board.columns[0]?.cells.length ?? 0;
  if (!board.labeled) {
    return {
      compact: plainGrid(perColumn, BOARD_ASPECT.compact),
      full: plainGrid(perColumn, BOARD_ASPECT.full),
    };
  }
  const labels = board.columns.length;
  return {
    compact: { columns: labels, rows: perColumn + 1 },
    full: { columns: perColumn + 1, rows: labels },
  };
}

/*
 * The page model (#64): a pool too large for one legible full-screen board is shown as pages of
 * fixed grids, every page at the legibility target. The page size is a parameter of the model, so a
 * text-size setting (a separate issue, related to #38) can pass its own grid.
 */

/**
 * The page grid of a pool without labels, chosen from the digit count of its largest number, so a
 * page keeps the legibility target at every digit count: 10×15 up to 5 digits (≈24.8 px at
 * 1024×768), then narrower grids whose width term stays above it. The grid is chosen for every
 * pool, single-page ones included (a 1–150 pool is one 10×15 page). Beyond 9 digits the width term
 * falls below the target; the grid stays fixed rather than chase the formula, since 10+ digit
 * values exceed any realistic bingo pool.
 */
export function pageGridFor(pool: StoredPool): GridSize {
  const digits = String(pool.max).length;
  if (digits <= 5) {
    return { columns: 10, rows: 15 };
  }
  if (digits === 6) {
    return { columns: 8, rows: 15 };
  }
  return { columns: 6, rows: 15 };
}

/** The labels a page of a labeled pool shows, one row per label with its label in front. */
const LABELED_LABELS_PER_PAGE = 15;

/**
 * The cells of one label a page of a paged labeled pool holds, by the digit count of the pool's
 * largest number. The label takes the first column, so the page is one column wider. From 4 digits
 * the approval of #64 fixes these limits so every page's width term stays at the legibility target
 * (15 cells would render 4 digits at ≈18.9 px and 5 digits at ≈15.7 px); below 4 digits the plan's
 * rule holds: the page grid minus the label column.
 */
function labeledPageCells(pool: StoredPool): number {
  const digits = String(pool.max).length;
  if (digits >= 7) {
    return 5;
  }
  if (digits === 6) {
    return 7;
  }
  if (digits === 4) {
    return 11;
  }
  return 9;
}

/**
 * The cells of one label that keep a labeled pool on a single page, rendered exactly as the whole
 * board today (grid (cells+1)×labels). Pools of 3 or fewer digits allow the full 15; from 4 digits
 * the approval of #64 applies the page limits above, so a 5×15 pool of 4-digit numbers pages
 * instead of rendering at ≈18.9 px.
 */
function labeledSinglePageCells(pool: StoredPool): number {
  return String(pool.max).length <= 3 ? LABELED_LABELS_PER_PAGE : labeledPageCells(pool);
}

/**
 * Whether the full-screen board shows the pool as pages: a labeled pool of more than 15 labels or
 * more than its single-page cell limit per label, a pool without labels of more numbers than the
 * page grid holds. A pool that fits one page keeps today's rendering.
 *
 * @param grid The page grid a pool without labels is measured against; the digit-count grid of
 *   {@link pageGridFor} by default, so the decision follows the same grid the pages are built on.
 *   A labeled pool's pages follow its digit count and ignore the grid.
 */
export function needsBoardPaging(pool: StoredPool, grid: GridSize = pageGridFor(pool)): boolean {
  if (pool.labels === null) {
    return pool.max - pool.min + 1 > grid.columns * grid.rows;
  }
  const perLabel = (pool.max - pool.min + 1) / pool.labels.length;
  return pool.labels.length > LABELED_LABELS_PER_PAGE || perLabel > labeledSinglePageCells(pool);
}

/** The number of full-screen pages of the pool, computed arithmetically, for button visibility. */
export function countBoardPages(pool: StoredPool, grid: GridSize): number {
  if (pool.labels === null) {
    const capacity = grid.columns * grid.rows;
    return Math.max(1, Math.ceil((pool.max - pool.min + 1) / capacity));
  }
  if (!needsBoardPaging(pool)) {
    return 1;
  }
  const perLabel = (pool.max - pool.min + 1) / pool.labels.length;
  return (
    Math.ceil(pool.labels.length / LABELED_LABELS_PER_PAGE) *
    Math.ceil(perLabel / labeledPageCells(pool))
  );
}

/**
 * The page holding `latest`, computed arithmetically from the same paging rule as
 * {@link buildBoardPages}: the label blocks and cell chunks of a labeled pool, the capacity of the
 * page grid for a pool without labels. Page 0 before the first draw, and of a pool that fits one
 * page. The `grid` parameter sizes a pool without labels' pages; a labeled pool's pages follow its
 * digit count (see {@link labeledPageCells}).
 */
export function latestBoardPage(pool: StoredPool, grid: GridSize, latest: number | null): number {
  const pageCount = countBoardPages(pool, grid);
  if (latest === null || pageCount === 1) {
    return 0;
  }
  const clamp = (page: number) => Math.min(Math.max(page, 0), pageCount - 1);
  if (pool.labels === null) {
    return clamp(Math.floor((latest - pool.min) / (grid.columns * grid.rows)));
  }
  // A number outside the pool has no page of its own; only drawn numbers reach this function.
  if (labelForNumber(pool, latest) === null) {
    return 0;
  }
  const perLabel = (pool.max - pool.min + 1) / pool.labels.length;
  // The column index comes from the number's offset, the same split labelForNumber makes. An
  // indexOf(label) lookup would select the first of repeated labels, hiding the latest number.
  const labelIndex = Math.floor((latest - pool.min) / perLabel);
  const cells = labeledPageCells(pool);
  const chunks = Math.ceil(perLabel / cells);
  return clamp(
    Math.floor(labelIndex / LABELED_LABELS_PER_PAGE) * chunks +
      Math.floor((latest - pool.min - labelIndex * perLabel) / cells),
  );
}

/** One page of the full-screen board: the slice of the pool it shows, and its grid. */
export interface BoardPage {
  readonly board: NumberBoard;
  readonly grid: GridSize;
}

export interface BoardPages {
  readonly pages: readonly BoardPage[];
  /** The page holding `latest`, page 0 before the first draw (see {@link latestBoardPage}). */
  readonly latestPage: number;
}

/**
 * Builds the pages of the full-screen board. A pool that fits one page keeps today's rendering: one
 * page of the whole board, its grid the full-screen grid of {@link boardGridSize}. A pool without
 * labels pages in numbers: the last page is partial, its rows `ceil(remainder/columns)`, so its
 * text only grows. A labeled pool pages in both dimensions: ≤15 labels per page, one row per label,
 * and cells per label up to {@link labeledPageCells}; cell chunks advance first, so pages sweep
 * number ranges ascending, then label blocks advance, all labels of a block together (example: 3
 * labels × 25 cells page as A1-9/B1-9/C1-9, then A10-18/B10-18/C10-18, then A19-25/B19-25/C19-25).
 * The page grid is fixed at the cell limit plus the label column, so a thin last chunk keeps the
 * page's font size.
 *
 * @param grid The page grid of a pool without labels: it decides whether the pool pages and sizes
 *   every page, so {@link countBoardPages} and {@link latestBoardPage} agree with these pages for
 *   the same grid. {@link pageGridFor} supplies it for now. A labeled pool's pages follow its digit
 *   count and ignore it.
 */
export function buildBoardPages(
  pool: StoredPool,
  drawn: Iterable<number>,
  latest: number | null,
  grid: GridSize,
): BoardPages {
  if (!needsBoardPaging(pool, grid)) {
    const board = buildNumberBoard(pool, drawn, latest);
    if (pool.labels !== null) {
      // A labeled pool that fits one page renders exactly as the whole board today.
      return { pages: [{ board, grid: boardGridSize(board).full }], latestPage: 0 };
    }
    // A pool without labels keeps the whole board, on the page grid it was given: the same columns,
    // with the rows the pool fills.
    return {
      pages: [
        {
          board,
          grid: {
            columns: grid.columns,
            rows: Math.ceil((pool.max - pool.min + 1) / grid.columns),
          },
        },
      ],
      latestPage: 0,
    };
  }

  const cell = createCellFactory(pool, new Set(drawn), latest);
  const pages: BoardPage[] = [];

  if (pool.labels === null) {
    const capacity = grid.columns * grid.rows;
    const count = pool.max - pool.min + 1;
    const remainder = count % capacity;
    const pageCount = Math.max(1, Math.ceil(count / capacity));
    for (let page = 0; page < pageCount; page++) {
      const from = pool.min + page * capacity;
      const width = Math.min(capacity, pool.max - from + 1);
      // The partial last page has fewer rows, so its numbers only grow.
      const rows =
        page === pageCount - 1 && remainder !== 0 ? Math.ceil(remainder / grid.columns) : grid.rows;
      pages.push({
        board: {
          labeled: false,
          columns: [
            { label: null, cells: Array.from({ length: width }, (_, i) => cell(from + i)) },
          ],
        },
        grid: { columns: grid.columns, rows },
      });
    }
    return { pages, latestPage: latestBoardPage(pool, grid, latest) };
  }

  const labels = pool.labels;
  const perLabel = (pool.max - pool.min + 1) / labels.length;
  const cells = labeledPageCells(pool);
  const chunks = Math.ceil(perLabel / cells);
  for (let block = 0; ; block++) {
    const blockLabels = labels.slice(
      block * LABELED_LABELS_PER_PAGE,
      (block + 1) * LABELED_LABELS_PER_PAGE,
    );
    if (blockLabels.length === 0) {
      break;
    }
    for (let chunk = 0; chunk < chunks; chunk++) {
      const from = chunk * cells;
      const width = Math.min(cells, perLabel - from);
      pages.push({
        board: {
          labeled: true,
          columns: blockLabels.map((label, i) => {
            const start = pool.min + (block * LABELED_LABELS_PER_PAGE + i) * perLabel + from;
            return { label, cells: Array.from({ length: width }, (_, j) => cell(start + j)) };
          }),
        },
        // Fixed at the cell limit plus the label column: a thin last chunk keeps the font size.
        grid: { columns: cells + 1, rows: blockLabels.length },
      });
    }
  }
  return { pages, latestPage: latestBoardPage(pool, grid, latest) };
}
