/** Numbers used in a standard 75-ball bingo game. */
export const BINGO_MIN_NUMBER = 1;
export const BINGO_MAX_NUMBER = 75;

/** The column labels of a standard 75-ball bingo game, `B I N G O`. */
export const BINGO_COLUMN_LABELS: readonly string[] = Object.freeze(['B', 'I', 'N', 'G', 'O']);

/**
 * The largest number a pool endpoint can take (#38). The board paging keeps every page at the
 * legibility target up to nine digits (see `pageGridFor` in `src/host/numberBoard.ts`), so the
 * settings reject endpoints beyond that. The engine's `PoolConfig` API is not bound by it: the
 * cap is a rule of the settings, for the operator inputs and for stored settings alike.
 */
export const MAX_POOL_ENDPOINT = 999_999_999;
