/**
 * The game state: a serializable snapshot of one game, changed only through pure transitions.
 *
 * The state is plain JSON-safe data (no classes, `undefined`, or `Date`), so `JSON.stringify`
 * serializes it and {@link parseGameState} reads it back. Every transition returns a new state and
 * never mutates its input. Invalid input throws a `RangeError`; the messages are for developers,
 * not for the UI.
 *
 * The draw engine decides the numbers and the effect selection decides the effects; this module
 * only records them.
 */

import {
  DEFAULT_POOL_CONFIG,
  labelForNumber,
  type PoolConfig,
  validatePoolConfig,
} from './drawEngine';

/** The id of a draw effect, such as `'simple'`. */
export type EffectId = string;

/** Why a draw used its effect. */
export type DrawReason = 'normal' | 'milestone' | 'reach';

/** How the normal effect is chosen: always the same one, or at random from the enabled ones. */
export type EffectMode = 'fixed' | 'random';

/** What the projection window shows: the draw effect or the number board. */
export type DisplayMode = 'effect' | 'board';

/** The milestone intervals the operator can choose from. */
export const MILESTONE_INTERVALS = Object.freeze([5, 10, 25] as const);

/** A milestone interval, in rounds. */
export type MilestoneInterval = (typeof MILESTONE_INTERVALS)[number];

/**
 * The named board text sizes the operator can choose from (#118): a size decides how many numbers
 * a page of the full-screen board holds, so a larger size shows fewer numbers per page at a larger
 * text. The grids behind the sizes live with the page model in the host; this module only stores
 * the choice.
 */
export const BOARD_TEXT_SIZES = Object.freeze(['standard', 'large'] as const);

/** A board text size, such as `'standard'`. */
export type BoardTextSize = (typeof BOARD_TEXT_SIZES)[number];

const DRAW_REASONS: readonly DrawReason[] = ['normal', 'milestone', 'reach'];
const EFFECT_MODES: readonly EffectMode[] = ['fixed', 'random'];
const DISPLAY_MODES: readonly DisplayMode[] = ['effect', 'board'];

/** The settings in effect for the game. */
export interface GameSettings {
  readonly effectMode: EffectMode;
  /** The effect used in `fixed` mode. */
  readonly fixedEffect: EffectId;
  /** The effects `random` mode picks from. Not empty, no duplicates. */
  readonly enabledEffects: readonly EffectId[];
  /** Use the milestone effect every this many rounds, or `null` for no milestones. */
  readonly milestoneInterval: MilestoneInterval | null;
  readonly milestoneEffect: EffectId;
  /** The effect used for a round with the reach reservation. */
  readonly reachEffect: EffectId;
  /** The minimum time an effect spins before it may stop, in milliseconds. */
  readonly minSpinMs: number;
  /** Sound volume, from 0 to 1. */
  readonly volume: number;
  readonly muted: boolean;
  /** The named text size of the full-screen number board (#118). */
  readonly boardTextSize: BoardTextSize;
}

/** The default effect: the reference effect. */
const DEFAULT_EFFECT: EffectId = 'simple';

export const DEFAULT_SETTINGS: GameSettings = Object.freeze({
  effectMode: 'fixed',
  fixedEffect: DEFAULT_EFFECT,
  enabledEffects: Object.freeze([DEFAULT_EFFECT]),
  milestoneInterval: null,
  // Kusudama is the default milestone effect by the maintainer's decision (#81, from #24 / PR #79).
  milestoneEffect: 'kusudama',
  reachEffect: DEFAULT_EFFECT,
  minSpinMs: 2000,
  volume: 1,
  muted: false,
  boardTextSize: 'standard',
});

/** The pool of the game, in the form stored in the state. */
export interface StoredPool {
  readonly min: number;
  readonly max: number;
  /** Column labels, or `null` for a pool without labels. */
  readonly labels: readonly string[] | null;
}

/** One completed draw. */
export interface DrawRecord {
  readonly number: number;
  /** The column label of the number, or `null` if the pool has no labels. */
  readonly label: string | null;
  /** 1 for the first draw of the game, then 2, 3, and so on. */
  readonly round: number;
  /** When the draw happened, in milliseconds since the Unix epoch. */
  readonly timestamp: number;
  readonly effect: EffectId;
  readonly reason: DrawReason;
}

/** The input of {@link recordDraw}. The round is assigned by the state. */
export type DrawInput = Omit<DrawRecord, 'round'>;

export interface GameState {
  /** The pool the game draws from. */
  readonly pool: StoredPool;
  /** The completed draws, in draw order. */
  readonly history: readonly DrawRecord[];
  /** Whether the operator reserved the reach effect for the next round. */
  readonly reachReserved: boolean;
  readonly settings: GameSettings;
  readonly displayMode: DisplayMode;
}

export interface CreateGameStateOptions {
  /** Settings that replace the defaults. */
  readonly settings?: Partial<GameSettings>;
  /** The pool to draw from. Defaults to {@link DEFAULT_POOL_CONFIG}. */
  readonly pool?: PoolConfig;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

function oneOf<T>(values: readonly T[], value: unknown): value is T {
  return (values as readonly unknown[]).includes(value);
}

function checkEffectId(name: string, value: unknown): EffectId {
  if (!isNonEmptyString(value)) {
    throw new RangeError(`${name} must be a non-empty string, got ${String(value)}`);
  }
  return value;
}

/** Validates settings and returns a fresh copy holding only the known fields. */
function checkSettings(value: unknown): GameSettings {
  if (!isRecord(value)) {
    throw new RangeError('settings must be an object');
  }
  const { effectMode, enabledEffects, milestoneInterval, minSpinMs, volume, muted } = value;
  // A settings record saved before #118 has no boardTextSize: it loads as the default, so the
  // additive field needs no schema bump.
  const boardTextSize =
    value.boardTextSize === undefined ? DEFAULT_SETTINGS.boardTextSize : value.boardTextSize;
  if (!oneOf(EFFECT_MODES, effectMode)) {
    throw new RangeError(`effectMode must be 'fixed' or 'random', got ${String(effectMode)}`);
  }
  if (!Array.isArray(enabledEffects) || enabledEffects.length === 0) {
    throw new RangeError('enabledEffects must be a non-empty array');
  }
  // Array.from visits holes in sparse arrays (as undefined); map would skip them.
  const enabled = Array.from(enabledEffects, (id: unknown) =>
    checkEffectId('enabledEffects[]', id),
  );
  if (new Set(enabled).size !== enabled.length) {
    throw new RangeError('enabledEffects must not contain duplicates');
  }
  if (milestoneInterval !== null && !oneOf(MILESTONE_INTERVALS, milestoneInterval)) {
    throw new RangeError(
      `milestoneInterval must be one of ${MILESTONE_INTERVALS.join(', ')} or null, got ${String(milestoneInterval)}`,
    );
  }
  if (typeof minSpinMs !== 'number' || !Number.isSafeInteger(minSpinMs) || minSpinMs < 0) {
    throw new RangeError(`minSpinMs must be a non-negative integer, got ${String(minSpinMs)}`);
  }
  if (typeof volume !== 'number' || !(volume >= 0 && volume <= 1)) {
    throw new RangeError(`volume must be a number from 0 to 1, got ${String(volume)}`);
  }
  if (typeof muted !== 'boolean') {
    throw new RangeError(`muted must be a boolean, got ${String(muted)}`);
  }
  if (!oneOf(BOARD_TEXT_SIZES, boardTextSize)) {
    throw new RangeError(
      `boardTextSize must be one of ${BOARD_TEXT_SIZES.join(', ')}, got ${String(boardTextSize)}`,
    );
  }
  return {
    effectMode,
    fixedEffect: checkEffectId('fixedEffect', value.fixedEffect),
    enabledEffects: enabled,
    milestoneInterval,
    milestoneEffect: checkEffectId('milestoneEffect', value.milestoneEffect),
    reachEffect: checkEffectId('reachEffect', value.reachEffect),
    minSpinMs,
    volume,
    muted,
    boardTextSize,
  };
}

/**
 * Reads settings from untrusted data, such as the result of `JSON.parse`.
 *
 * Returns a fresh settings object holding only the known fields. This is the validation the
 * settings store uses when it loads saved settings.
 *
 * @throws {RangeError} If the data is not valid settings.
 */
export function parseGameSettings(value: unknown): GameSettings {
  return checkSettings(value);
}

/** Validates a pool and returns it in stored form. */
function checkPool(value: unknown): StoredPool {
  if (!isRecord(value)) {
    throw new RangeError('pool must be an object');
  }
  const { min, max, labels } = value;
  if (typeof min !== 'number' || typeof max !== 'number') {
    throw new RangeError('pool.min and pool.max must be numbers');
  }
  // Array.from turns holes in sparse arrays into undefined, so they fail the check below.
  const labelList: unknown[] | null = Array.isArray(labels)
    ? Array.from(labels as unknown[])
    : null;
  if (labels != null && !(labelList !== null && labelList.every((l) => typeof l === 'string'))) {
    throw new RangeError('pool.labels must be an array of strings or null');
  }
  const pool: StoredPool = { min, max, labels: labelList as string[] | null };
  validatePoolConfig(pool);
  return pool;
}

/** Validates a draw against the pool and the draws before it, and returns a fresh record. */
function checkDraw(
  value: unknown,
  pool: StoredPool,
  drawn: ReadonlySet<number>,
  round: number,
): DrawRecord {
  if (!isRecord(value)) {
    throw new RangeError('a draw must be an object');
  }
  const { number, label, timestamp, reason } = value;
  if (
    typeof number !== 'number' ||
    !Number.isInteger(number) ||
    number < pool.min ||
    number > pool.max
  ) {
    throw new RangeError(
      `number must be an integer from ${pool.min} to ${pool.max}, got ${String(number)}`,
    );
  }
  if (drawn.has(number)) {
    throw new RangeError(`${number} has already been drawn`);
  }
  const expectedLabel = labelForNumber(pool, number);
  if (label !== expectedLabel) {
    throw new RangeError(
      `the label of ${number} must be ${String(expectedLabel)}, got ${String(label)}`,
    );
  }
  if (typeof timestamp !== 'number' || !Number.isFinite(timestamp) || timestamp < 0) {
    throw new RangeError(
      `timestamp must be a non-negative finite number, got ${String(timestamp)}`,
    );
  }
  if (!oneOf(DRAW_REASONS, reason)) {
    throw new RangeError(`reason must be 'normal', 'milestone', or 'reach', got ${String(reason)}`);
  }
  return {
    number,
    label: expectedLabel,
    round,
    timestamp,
    effect: checkEffectId('effect', value.effect),
    reason,
  };
}

/**
 * Creates the state of a new game: no draws, no reach reservation, and the effect view.
 *
 * @throws {RangeError} If the settings or the pool are invalid.
 */
export function createGameState(options: CreateGameStateOptions = {}): GameState {
  return {
    pool: checkPool(options.pool ?? DEFAULT_POOL_CONFIG),
    history: [],
    reachReserved: false,
    settings: checkSettings({ ...DEFAULT_SETTINGS, ...options.settings }),
    displayMode: 'effect',
  };
}

/**
 * Records a completed draw as the next round.
 *
 * A draw with reason `reach` uses up the reach reservation, so it is cleared. Other reasons keep
 * it.
 *
 * @throws {RangeError} If the number is not in the pool or already drawn, the label does not match
 *   the pool, or another field is invalid.
 */
export function recordDraw(state: GameState, draw: DrawInput): GameState {
  const drawn = new Set(state.history.map((d) => d.number));
  const record = checkDraw(draw, state.pool, drawn, state.history.length + 1);
  return {
    ...state,
    history: [...state.history, record],
    reachReserved: record.reason === 'reach' ? false : state.reachReserved,
  };
}

/**
 * Takes back the last draw: its number returns to the pool, and its round is the next one again.
 *
 * Undoing a draw with reason `reach` restores the reach reservation that the draw used up. Other
 * reasons keep the reservation as it is. A draw engine created before the undo still counts the
 * number as drawn, so the caller must create a new one from {@link drawnNumbers}.
 *
 * @throws {RangeError} If nothing has been drawn.
 */
export function undoLastDraw(state: GameState): GameState {
  const last = state.history.at(-1);
  if (last === undefined) {
    throw new RangeError('there is no draw to undo');
  }
  return {
    ...state,
    history: state.history.slice(0, -1),
    reachReserved: last.reason === 'reach' ? true : state.reachReserved,
  };
}

/**
 * Reserves the reach effect for the next round, or cancels the reservation.
 *
 * @throws {RangeError} If `reserved` is not a boolean.
 */
export function setReachReserved(state: GameState, reserved: boolean): GameState {
  if (typeof reserved !== 'boolean') {
    throw new RangeError(`reserved must be a boolean, got ${String(reserved)}`);
  }
  return { ...state, reachReserved: reserved };
}

/**
 * Changes some settings and keeps the others.
 *
 * @throws {RangeError} If the resulting settings are invalid.
 */
export function updateSettings(state: GameState, changes: Partial<GameSettings>): GameState {
  return { ...state, settings: checkSettings({ ...state.settings, ...changes }) };
}

/**
 * Switches the projection window between the effect view and the number board.
 *
 * @throws {RangeError} If `mode` is not a display mode.
 */
export function setDisplayMode(state: GameState, mode: DisplayMode): GameState {
  if (!oneOf(DISPLAY_MODES, mode)) {
    throw new RangeError(`mode must be 'effect' or 'board', got ${String(mode)}`);
  }
  return { ...state, displayMode: mode };
}

/** The numbers drawn so far, in draw order. */
export function drawnNumbers(state: GameState): number[] {
  return state.history.map((d) => d.number);
}

/** How many numbers of the pool have not been drawn yet. */
export function remainingCount(state: GameState): number {
  return state.pool.max - state.pool.min + 1 - state.history.length;
}

/** The numbers of the pool that have not been drawn yet, in ascending order. */
export function remainingNumbers(state: GameState): number[] {
  const drawn = new Set(drawnNumbers(state));
  const remaining: number[] = [];
  for (let number = state.pool.min; number <= state.pool.max; number++) {
    if (!drawn.has(number)) {
      remaining.push(number);
    }
  }
  return remaining;
}

/**
 * Reads a game state from untrusted data, such as the result of `JSON.parse`.
 *
 * Returns a fresh state holding only the known fields. Checks every field, and that the history is
 * consistent: rounds numbered 1, 2, 3, ... in order, each number in the pool and drawn once, and
 * each label matching the pool.
 *
 * @throws {RangeError} If the data is not a valid game state.
 */
export function parseGameState(value: unknown): GameState {
  if (!isRecord(value)) {
    throw new RangeError('the game state must be an object');
  }
  const { history, reachReserved, displayMode } = value;
  const pool = checkPool(value.pool);
  if (!Array.isArray(history)) {
    throw new RangeError('history must be an array');
  }
  const drawn = new Set<number>();
  // Array.from visits holes in sparse arrays (as undefined); map would skip them.
  const records = Array.from(history as unknown[], (entry: unknown, index) => {
    const round = index + 1;
    if (isRecord(entry) && entry.round !== round) {
      throw new RangeError(`history[${index}].round must be ${round}, got ${String(entry.round)}`);
    }
    const record = checkDraw(entry, pool, drawn, round);
    drawn.add(record.number);
    return record;
  });
  if (typeof reachReserved !== 'boolean') {
    throw new RangeError(`reachReserved must be a boolean, got ${String(reachReserved)}`);
  }
  if (!oneOf(DISPLAY_MODES, displayMode)) {
    throw new RangeError(`displayMode must be 'effect' or 'board', got ${String(displayMode)}`);
  }
  return {
    pool,
    history: records,
    reachReserved,
    settings: checkSettings(value.settings),
    displayMode,
  };
}
