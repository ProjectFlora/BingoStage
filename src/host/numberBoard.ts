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
  const cellOf = (number: number): BoardCell => ({
    number,
    label: labelForNumber(pool, number),
    state: number === latest ? 'latest' : drawnSet.has(number) ? 'drawn' : 'not-drawn',
  });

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
