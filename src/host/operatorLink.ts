/**
 * The operator window's side of the link: opens the projection window, sends it the game state and
 * commands, and tracks whether it is connected.
 *
 * The operator window is the single source of truth. Whenever the projection window says `hello`
 * (on its first load and on every reload), the link answers with the current state. Listeners get
 * the `hello` before that `state-sync`, so they can first send a draw that is still running (see
 * `DrawController.resumeMessages`) and keep its number hidden.
 *
 * Recovery: when the projection window goes away (`bye` on close or reload, or a close found by
 * polling), the link becomes not connected. An effect that was running in it can no longer
 * settle, so the link reports it as settled itself: the draw is already in the state, and the
 * next projection window shows the settled number from its `state-sync` instead of replaying the
 * effect. A `hello` while still connected (a reload whose `bye` was lost) is handled the same way.
 *
 * An effect sent while not connected (to a window that is still loading) is not interrupted: it
 * was lost before it started, and the round is still running. The first `hello` of that window
 * does not settle it; its listeners send the round again instead.
 *
 * Rounds are used again after an undo (#33) or a new game, so the link numbers every `effect-start`
 * it sends (its `attempt`), and the projection window repeats that number in its reports. A report
 * about an earlier attempt is dropped, and a new effect replaces one that is still pending: neither
 * may end the new draw that has the same round.
 *
 * The link also tracks whether the projection window is hidden (#105), from its `visibility`
 * reports, and resets the flag when the window goes away: Chrome throttles the timers of a
 * hidden page, so the operator window can warn that its effects settle slowly.
 */
import type { GameState } from '../core';
import {
  createMessage,
  type EffectReportPayload,
  parseMessage,
  type ToOperatorMessage,
  type ToProjectionMessage,
} from './protocol';
import {
  type AddMessageListener,
  LOG_PREFIX,
  type Logger,
  type MessageTarget,
  targetOriginFor,
  untrustedReason,
} from './windowMessaging';

/** The name of the projection window, so a second open reuses it. */
export const PROJECTION_WINDOW_NAME = 'bingostage-projection';

/** How often the link checks whether the projection window was closed, in milliseconds. */
export const CLOSED_POLL_MS = 1000;

/** The parts of the opened `Window` the link uses. */
export interface ProjectionWindowHandle extends MessageTarget {
  readonly closed: boolean;
  focus(): void;
}

export type ConnectionStatus = 'connected' | 'not-connected';

/** What `open()` did. `blocked` means the browser refused to open a window (a popup blocker). */
export type OpenResult = 'opened' | 'focused' | 'blocked';

export interface OperatorLinkOptions {
  /** This window's origin (`location.origin`). */
  readonly origin: string;
  /** The URL of the projection view. */
  readonly projectionUrl: string;
  /** Opens a window, like `window.open`. Returns `null` when the browser blocks it. */
  readonly openWindow: (url: string, name: string) => ProjectionWindowHandle | null;
  readonly addMessageListener: AddMessageListener;
  /** The current game state, sent in every `state-sync`. */
  readonly getState: () => GameState;
  readonly logger: Logger;
  readonly setInterval: (callback: () => void, ms: number) => unknown;
  readonly clearInterval: (id: unknown) => void;
}

export interface OperatorLink {
  readonly status: ConnectionStatus;
  /**
   * Whether the projection window last reported itself hidden (#105). `false` while no window is
   * connected: a window that went away cannot be hidden.
   */
  readonly projectionHidden: boolean;
  /** Opens the projection window, or focuses it if it is already open. */
  open(): OpenResult;
  /**
   * Sends a message to the projection window. Returns `false` if no projection window is open.
   * A message sent before the window has loaded is lost; its `hello` then brings the state.
   */
  send(message: ToProjectionMessage): boolean;
  /** Sends the current state. */
  syncState(): boolean;
  /**
   * Replaces where the link reads the game state from, for a link handed to a new owner (the
   * single-screen mode hands its link to the operator window, which keeps its own state). Every
   * later `state-sync`, including the answer to a `hello`, reads the new source.
   */
  setStateSource(getState: () => GameState): void;
  onStatusChange(listener: (status: ConnectionStatus) => void): () => void;
  /** Calls `listener` whenever the projection window's hidden flag (#105) changes. */
  onProjectionHiddenChange(listener: (hidden: boolean) => void): () => void;
  /**
   * Receives valid messages from the projection window, such as `effect-settled`. A `hello` comes
   * before the `state-sync` that answers it, so a listener can send to the new page first. An effect that
   * was interrupted because the projection window closed or reloaded is also reported here, once,
   * as `effect-settled` for its round.
   */
  onMessage(listener: (message: ToOperatorMessage) => void): () => void;
  dispose(): void;
}

export function createOperatorLink(options: OperatorLinkOptions): OperatorLink {
  const { origin, logger } = options;
  const targetOrigin = targetOriginFor(origin);
  const statusListeners = new Set<(status: ConnectionStatus) => void>();
  const messageListeners = new Set<(message: ToOperatorMessage) => void>();
  const hiddenListeners = new Set<(hidden: boolean) => void>();
  let projection: ProjectionWindowHandle | null = null;
  let status: ConnectionStatus = 'not-connected';
  let projectionHidden = false;
  let pollId: unknown = null;
  // The round of the effect sent to the projection window that has not settled yet.
  let pendingRound: number | null = null;
  // The number of the last `effect-start`; reports about an earlier one are stale.
  let attempt = 0;
  let getState = options.getState;

  function setStatus(next: ConnectionStatus): void {
    if (next === status) {
      return;
    }
    status = next;
    for (const listener of statusListeners) {
      listener(next);
    }
  }

  function stopPolling(): void {
    if (pollId !== null) {
      options.clearInterval(pollId);
      pollId = null;
    }
  }

  function emit(message: ToOperatorMessage): void {
    for (const listener of messageListeners) {
      listener(message);
    }
  }

  /** Tracks whether the projection window is hidden (#105), notifying the listeners on change. */
  function setHidden(next: boolean): void {
    if (next === projectionHidden) {
      return;
    }
    projectionHidden = next;
    for (const listener of hiddenListeners) {
      listener(next);
    }
  }

  /** Reports a running effect as settled when the window showing it is gone. */
  function settleInterrupted(): void {
    if (pendingRound === null) {
      return;
    }
    const round = pendingRound;
    pendingRound = null;
    emit({ type: 'effect-settled', payload: { round } });
  }

  function checkClosed(): void {
    if (projection !== null && projection.closed) {
      projection = null;
      stopPolling();
      setStatus('not-connected');
      setHidden(false);
      settleInterrupted();
    }
  }

  function send(message: ToProjectionMessage): boolean {
    let outgoing = message;
    if (message.type === 'effect-start') {
      attempt += 1;
      outgoing = { type: message.type, payload: { ...message.payload, attempt } };
      // The new effect replaces a pending one. Forget it before `checkClosed`, which would report
      // it as settled while the new draw, possibly of the same round, is already running.
      pendingRound = null;
    }
    checkClosed();
    if (projection === null) {
      return false;
    }
    projection.postMessage(createMessage(outgoing), targetOrigin);
    if (message.type === 'effect-start') {
      pendingRound = message.payload.round;
    }
    return true;
  }

  /** Whether a report is about an effect that a later `effect-start` has replaced. */
  function isStale(report: EffectReportPayload): boolean {
    return report.attempt !== undefined && report.attempt !== attempt;
  }

  function syncState(): boolean {
    return send({ type: 'state-sync', payload: { state: getState() } });
  }

  const removeListener = options.addMessageListener((event) => {
    const untrusted = untrustedReason(event, origin, projection);
    if (untrusted !== null) {
      // Other windows and extensions may post to this window too; only note it, quietly.
      logger.warn(LOG_PREFIX, 'Ignored a message:', untrusted);
      return;
    }
    const result = parseMessage(event.data, 'to-operator');
    if (!result.ok) {
      logger.warn(LOG_PREFIX, 'Ignored a message from the projection window:', result.reason);
      return;
    }
    const message = result.message;
    switch (message.type) {
      case 'hello':
        if (status === 'connected') {
          // A reloaded page whose `bye` never arrived: an effect sent to the previous page will
          // never settle there.
          settleInterrupted();
        } else {
          // The first hello of a page that was still loading: an effect sent to it was lost, but
          // the round is still running. Listeners send it again (see `DrawController.resumeMessages`),
          // which makes it pending once more.
          pendingRound = null;
        }
        setStatus('connected');
        emit(message);
        syncState();
        return;
      case 'bye':
        setStatus('not-connected');
        setHidden(false);
        settleInterrupted();
        break;
      case 'effect-stopping':
        if (isStale(message.payload)) {
          return;
        }
        break;
      case 'effect-settled':
        if (isStale(message.payload)) {
          return;
        }
        if (message.payload.round === pendingRound) {
          pendingRound = null;
        }
        break;
      case 'visibility':
        setHidden(message.payload.hidden);
        break;
    }
    emit(message);
  });

  return {
    get status() {
      return status;
    },
    get projectionHidden() {
      return projectionHidden;
    },
    open() {
      checkClosed();
      if (projection !== null) {
        projection.focus();
        return 'focused';
      }
      const opened = options.openWindow(options.projectionUrl, PROJECTION_WINDOW_NAME);
      if (opened === null) {
        return 'blocked';
      }
      projection = opened;
      pollId = options.setInterval(checkClosed, CLOSED_POLL_MS);
      return 'opened';
    },
    send,
    syncState,
    setStateSource(source) {
      getState = source;
    },
    onStatusChange(listener) {
      statusListeners.add(listener);
      return () => statusListeners.delete(listener);
    },
    onProjectionHiddenChange(listener) {
      hiddenListeners.add(listener);
      return () => hiddenListeners.delete(listener);
    },
    onMessage(listener) {
      messageListeners.add(listener);
      return () => messageListeners.delete(listener);
    },
    dispose() {
      stopPolling();
      removeListener();
      statusListeners.clear();
      messageListeners.clear();
      hiddenListeners.clear();
    },
  };
}
