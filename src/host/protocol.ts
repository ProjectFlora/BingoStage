/**
 * The message protocol between the operator window and the projection window.
 *
 * Every message is a plain, structured-clone-safe object with an envelope:
 * `{ app: 'bingostage', version: PROTOCOL_VERSION, type, payload }`. Both windows check every
 * message they receive with {@link parseMessage}, which never throws: anything it does not accept
 * comes back as a rejection with a reason for the log.
 *
 * The operator window is the single source of truth. It sends the game state and the draw
 * commands; the projection window only says it is ready (`hello`), that it has asked an effect to
 * land (`effect-stopping`, so the operator window times the `stop` sounds from the real landing),
 * that an effect has landed (`effect-settled`), that it is going away (`bye`, on close or reload),
 * whether its window is hidden (`visibility`, #105, so the operator window can warn that its
 * throttled timers slow the effects down), and forwards a shortcut key the organizer pressed in it
 * (`shortcut`, #10), which the operator window validates and applies.
 */
import {
  type DisplayMode,
  type DrawReason,
  type EffectId,
  type GameState,
  parseGameState,
} from '../core';
import type { ShortcutAction } from './shortcuts';

/** Identifies BingoStage messages among anything else posted to the window. */
export const PROTOCOL_APP = 'bingostage';

/** Bump when a message changes in a way the other side cannot read. */
export const PROTOCOL_VERSION = 1;

/** Messages the operator window sends to the projection window. */
export type ToProjectionMessage =
  | { readonly type: 'state-sync'; readonly payload: { readonly state: GameState } }
  | { readonly type: 'effect-start'; readonly payload: EffectStartPayload }
  | { readonly type: 'effect-stop-request'; readonly payload: { readonly round: number } }
  | { readonly type: 'display-mode'; readonly payload: { readonly mode: DisplayMode } }
  /**
   * The board page to show for a pool too large for one page (#64). An absolute 0-based index:
   * the operator window owns the page, so it sends this with every state sync and after a `hello`,
   * and the projection window shows exactly it, clamped to the page range. Additive: an older peer
   * rejects the unknown type and renders as before, without paging.
   */
  | { readonly type: 'board-page'; readonly payload: { readonly page: number } }
  /**
   * A recap playback command (#117). The operator window owns whether the recap runs and sends
   * these commands; the projection window owns the scroll animation and the position it has
   * scrolled to. Additive: an older peer rejects the unknown type and renders as before, without
   * the recap.
   */
  | { readonly type: 'recap'; readonly payload: RecapPayload };

/** The order the recap lists the drawn numbers in (#117). */
export type RecapOrder = 'draw' | 'ascending';

/** The commands the operator window sends to drive the recap (#117). */
export type RecapAction = 'start' | 'stop' | 'pause' | 'resume' | 'step' | 'speed';

/** A recap command and the fields its action needs (#117). */
export interface RecapPayload {
  readonly action: RecapAction;
  /** The list order, required on `start`. */
  readonly order?: RecapOrder;
  /** The scroll speed multiplier, on `start` and `speed`. */
  readonly speed?: number;
  /** The step direction, on `step`: -1 (back) or 1 (forward). */
  readonly delta?: number;
}

/**
 * The shortcut actions the projection window forwards to the operator window (#10). F is not among
 * them: fullscreen needs a gesture in the window that becomes fullscreen, so the projection window
 * handles it itself.
 */
export type ForwardedShortcutAction = Exclude<ShortcutAction, 'fullscreen'>;

/** Messages the projection window sends to the operator window. */
export type ToOperatorMessage =
  | { readonly type: 'hello'; readonly payload: Record<string, never> }
  | {
      readonly type: 'effect-stopping';
      /**
       * `at`: when the projection window asked the effect to land, in milliseconds since the Unix
       * epoch. Both windows run on the same computer and share its clock, so the operator window
       * can subtract the time the report spent on the way.
       */
      readonly payload: EffectReportPayload & { readonly at: number };
    }
  | { readonly type: 'effect-settled'; readonly payload: EffectReportPayload }
  | {
      /**
       * Whether this window is hidden right now (covered by another window, or a background tab),
       * #105: Chrome throttles the timers of a hidden page, so its effects settle late.
       */
      readonly type: 'visibility';
      readonly payload: { readonly hidden: boolean };
    }
  | { readonly type: 'shortcut'; readonly payload: { readonly action: ForwardedShortcutAction } }
  | { readonly type: 'bye'; readonly payload: Record<string, never> };

/** Starts the effect of a draw. The draw engine has already decided the number. */
export interface EffectStartPayload {
  readonly round: number;
  readonly number: number;
  readonly label: string | null;
  readonly effect: EffectId;
  readonly reason: DrawReason;
  /**
   * The numbers still in the pool when the draw started, in ascending order, the drawn number
   * included: it stays in the pool until the stop lands it. Effects that show the pool (Number
   * shuffle) build their display from it; the field is optional, and an effect without it falls
   * back to its waiting state (see `EffectContext.remaining`).
   */
  readonly remaining?: readonly number[];
  /**
   * Which `effect-start` of the operator link this is, counted from 1. The link sets it on
   * sending, and the projection window repeats it in its reports. The round alone does not
   * identify a draw: an undone draw's round, or a round of a new game, is used again. Optional,
   * since an operator page loaded before an update does not send it.
   */
  readonly attempt?: number;
}

/** What the projection window reports about the effect of a draw. */
export interface EffectReportPayload {
  readonly round: number;
  /** The `attempt` of the `effect-start` the report is about, if it had one. */
  readonly attempt?: number;
}

/** Which window receives the message. */
export type Direction = 'to-projection' | 'to-operator';

type MessageFor<D extends Direction> = D extends 'to-projection'
  ? ToProjectionMessage
  : ToOperatorMessage;

/** A message with its envelope, as posted with `postMessage`. */
export type Envelope<M extends ToProjectionMessage | ToOperatorMessage> = M & {
  readonly app: typeof PROTOCOL_APP;
  readonly version: typeof PROTOCOL_VERSION;
};

export type ParseResult<M> =
  { readonly ok: true; readonly message: M } | { readonly ok: false; readonly reason: string };

/** Wraps a message in the protocol envelope. */
export function createMessage<M extends ToProjectionMessage | ToOperatorMessage>(
  message: M,
): Envelope<M> {
  return { app: PROTOCOL_APP, version: PROTOCOL_VERSION, ...message };
}

const DISPLAY_MODES: readonly unknown[] = ['effect', 'board'] satisfies DisplayMode[];
const DRAW_REASONS: readonly unknown[] = ['normal', 'milestone', 'reach'] satisfies DrawReason[];
const RECAP_ACTIONS: readonly unknown[] = [
  'start',
  'stop',
  'pause',
  'resume',
  'step',
  'speed',
] satisfies RecapAction[];
const RECAP_ORDERS: readonly unknown[] = ['draw', 'ascending'] satisfies RecapOrder[];
const SHORTCUT_ACTIONS: readonly unknown[] = [
  'draw',
  'reach',
  'display',
  'mute',
] satisfies ForwardedShortcutAction[];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isRound(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1;
}

function isPageIndex(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function reject(reason: string): { ok: false; reason: string } {
  return { ok: false, reason };
}

function parseRoundPayload(
  type: string,
  payload: Record<string, unknown>,
): ParseResult<{ round: number }> {
  if (!isRound(payload.round)) {
    return reject(`${type}: round must be a positive integer`);
  }
  return { ok: true, message: { round: payload.round } };
}

/** Reads the optional `attempt` of a payload: a positive integer when present. */
function parseAttempt(
  type: string,
  payload: Record<string, unknown>,
): ParseResult<{ attempt?: number }> {
  const { attempt } = payload;
  if (attempt === undefined) {
    return { ok: true, message: {} };
  }
  if (!isRound(attempt)) {
    return reject(`${type}: attempt must be a positive integer`);
  }
  return { ok: true, message: { attempt } };
}

function parseReportPayload(
  type: string,
  payload: Record<string, unknown>,
): ParseResult<EffectReportPayload> {
  const round = parseRoundPayload(type, payload);
  if (!round.ok) {
    return round;
  }
  const attempt = parseAttempt(type, payload);
  return attempt.ok ? { ok: true, message: { ...round.message, ...attempt.message } } : attempt;
}

function isRecapSpeed(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= 8;
}

/**
 * Reads a recap command (#117). `start` needs an order and a speed, `speed` needs a speed, and
 * `step` needs a direction of -1 or 1; the other actions carry no extra fields.
 */
function parseRecapPayload(payload: Record<string, unknown>): ParseResult<RecapPayload> {
  const { order, speed, delta } = payload;
  const action = payload.action;
  if (!RECAP_ACTIONS.includes(action)) {
    return reject('recap: unknown action');
  }
  const known = action as RecapAction;
  switch (known) {
    case 'start': {
      if (!RECAP_ORDERS.includes(order)) {
        return reject('recap: start needs order "draw" or "ascending"');
      }
      if (!isRecapSpeed(speed)) {
        return reject('recap: start speed must be a finite number in (0, 8]');
      }
      return { ok: true, message: { action: known, order: order as RecapOrder, speed } };
    }
    case 'speed': {
      if (!isRecapSpeed(speed)) {
        return reject('recap: speed must be a finite number in (0, 8]');
      }
      return { ok: true, message: { action: known, speed } };
    }
    case 'step': {
      if (delta !== 1 && delta !== -1) {
        return reject('recap: step delta must be 1 or -1');
      }
      return { ok: true, message: { action: known, delta } };
    }
    default:
      return { ok: true, message: { action: known } };
  }
}

function parseToProjection(
  type: unknown,
  payload: Record<string, unknown>,
): ParseResult<ToProjectionMessage> {
  switch (type) {
    case 'state-sync': {
      try {
        return { ok: true, message: { type, payload: { state: parseGameState(payload.state) } } };
      } catch (error) {
        return reject(`state-sync: invalid game state: ${String(error)}`);
      }
    }
    case 'effect-start': {
      const { round, number, label, effect, reason, remaining } = payload;
      if (!isRound(round)) {
        return reject('effect-start: round must be a positive integer');
      }
      if (typeof number !== 'number' || !Number.isSafeInteger(number)) {
        return reject('effect-start: number must be an integer');
      }
      if (label !== null && typeof label !== 'string') {
        return reject('effect-start: label must be a string or null');
      }
      if (typeof effect !== 'string' || effect.length === 0) {
        return reject('effect-start: effect must be a non-empty string');
      }
      if (!DRAW_REASONS.includes(reason)) {
        return reject('effect-start: unknown reason');
      }
      if (
        remaining !== undefined &&
        (!Array.isArray(remaining) ||
          !remaining.every((item) => typeof item === 'number' && Number.isSafeInteger(item)))
      ) {
        return reject('effect-start: remaining must be an array of integers');
      }
      const attempt = parseAttempt(type, payload);
      if (!attempt.ok) {
        return attempt;
      }
      return {
        ok: true,
        message: {
          type,
          payload: {
            round,
            number,
            label,
            effect,
            reason: reason as DrawReason,
            ...(remaining === undefined ? {} : { remaining: remaining as readonly number[] }),
            ...attempt.message,
          },
        },
      };
    }
    case 'effect-stop-request': {
      const result = parseRoundPayload(type, payload);
      return result.ok ? { ok: true, message: { type, payload: result.message } } : result;
    }
    case 'display-mode': {
      if (!DISPLAY_MODES.includes(payload.mode)) {
        return reject('display-mode: unknown mode');
      }
      return { ok: true, message: { type, payload: { mode: payload.mode as DisplayMode } } };
    }
    case 'board-page': {
      if (!isPageIndex(payload.page)) {
        return reject('board-page: page must be a non-negative integer');
      }
      return { ok: true, message: { type, payload: { page: payload.page } } };
    }
    case 'recap': {
      const result = parseRecapPayload(payload);
      return result.ok ? { ok: true, message: { type, payload: result.message } } : result;
    }
    default:
      return reject(`unknown message type for the projection window: ${String(type)}`);
  }
}

function parseToOperator(
  type: unknown,
  payload: Record<string, unknown>,
): ParseResult<ToOperatorMessage> {
  switch (type) {
    case 'hello':
    case 'bye':
      return { ok: true, message: { type, payload: {} } };
    case 'effect-stopping': {
      const result = parseReportPayload(type, payload);
      if (!result.ok) {
        return result;
      }
      if (typeof payload.at !== 'number' || !Number.isFinite(payload.at) || payload.at < 0) {
        return reject('effect-stopping: at must be a non-negative finite number');
      }
      return { ok: true, message: { type, payload: { ...result.message, at: payload.at } } };
    }
    case 'effect-settled': {
      const result = parseReportPayload(type, payload);
      return result.ok ? { ok: true, message: { type, payload: result.message } } : result;
    }
    case 'visibility': {
      if (typeof payload.hidden !== 'boolean') {
        return reject('visibility: hidden must be a boolean');
      }
      return { ok: true, message: { type, payload: { hidden: payload.hidden } } };
    }
    case 'shortcut': {
      if (!SHORTCUT_ACTIONS.includes(payload.action)) {
        return reject('shortcut: unknown action');
      }
      return {
        ok: true,
        message: { type, payload: { action: payload.action as ForwardedShortcutAction } },
      };
    }
    default:
      return reject(`unknown message type for the operator window: ${String(type)}`);
  }
}

/**
 * Checks received data against the protocol for the given direction.
 *
 * Returns a fresh message holding only the known fields, or a rejection with a reason. Never
 * throws, whatever the data is.
 */
export function parseMessage<D extends Direction>(
  data: unknown,
  direction: D,
): ParseResult<MessageFor<D>> {
  try {
    if (!isRecord(data) || data.app !== PROTOCOL_APP) {
      return reject('not a BingoStage message');
    }
    if (data.version !== PROTOCOL_VERSION) {
      return reject(
        `unsupported protocol version ${String(data.version)} (expected ${PROTOCOL_VERSION})`,
      );
    }
    if (!isRecord(data.payload)) {
      return reject(`${String(data.type)}: payload must be an object`);
    }
    const result =
      direction === 'to-projection'
        ? parseToProjection(data.type, data.payload)
        : parseToOperator(data.type, data.payload);
    return result as ParseResult<MessageFor<D>>;
  } catch (error) {
    // Getters or proxies in the data can throw; a message must never break the receiver.
    return reject(`unreadable message: ${String(error)}`);
  }
}
