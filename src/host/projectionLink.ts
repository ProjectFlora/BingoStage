/**
 * The projection window's side of the link: says `hello` to the operator window, passes every
 * valid message on to the renderer, reports when an effect starts landing and when it has settled,
 * reports when the window is hidden (#105), forwards a shortcut key the organizer pressed here
 * (#10), and says `bye` when the window closes or reloads. It also notices when the operator window
 * was closed (#130): a new operator window cannot reach this one, so the link never comes back.
 *
 * The projection window keeps no game state of its own; it renders only what it receives, and a
 * forwarded shortcut is only a request the operator window validates and applies.
 */
import { CLOSED_POLL_MS } from './operatorLink';
import {
  createMessage,
  parseMessage,
  type ForwardedShortcutAction,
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

/** The parts of the operator `Window` the link uses. */
export interface OperatorWindowHandle extends MessageTarget {
  /** `true` once the window is closed for good; it stays `false` while the window reloads. */
  readonly closed: boolean;
}

export interface ProjectionLinkOptions {
  /** This window's origin (`location.origin`). */
  readonly origin: string;
  /** The operator window (`window.opener`), or `null` if this window was not opened by it. */
  readonly opener: OperatorWindowHandle | null;
  readonly addMessageListener: AddMessageListener;
  readonly logger: Logger;
  /** Receives every valid message from the operator window. */
  readonly onMessage: (message: ToProjectionMessage) => void;
  /** Called once, when the operator window was closed (#130). */
  readonly onOperatorClosed: () => void;
  readonly setInterval: (callback: () => void, ms: number) => unknown;
  readonly clearInterval: (id: unknown) => void;
  /**
   * The current time in milliseconds since the Unix epoch, the clock the operator window also
   * uses. Defaults to `Date.now`.
   */
  readonly now?: () => number;
}

export interface ProjectionLink {
  /** Whether an operator window is there to talk to. */
  readonly hasOperator: boolean;
  /**
   * Tells the operator window this window has asked the effect of `round` to land, and when, so
   * that it times the `stop` sounds from then however late the report arrives.
   */
  stopping(round: number): void;
  /** Tells the operator window the effect of `round` has landed on its number. */
  settle(round: number): void;
  /**
   * Tells the operator window whether this window is hidden right now (#105): Chrome throttles the
   * timers of a hidden page, so the operator window can warn that its effects settle slowly.
   */
  visibility(hidden: boolean): void;
  /**
   * Tells the operator window the organizer pressed a shortcut key in this window (#10). The
   * operator window validates the action and applies it to the game; this window keeps no state
   * of its own and never applies it here.
   */
  shortcut(action: ForwardedShortcutAction): void;
  /** Asks the operator window for the full state again, for example when the page is restored. */
  hello(): void;
  /** Tells the operator window this page is going away (closed or reloaded). */
  goodbye(): void;
  dispose(): void;
}

export function createProjectionLink(options: ProjectionLinkOptions): ProjectionLink {
  const { origin, opener, logger, now = Date.now } = options;
  const targetOrigin = targetOriginFor(origin);
  // The `attempt` of the last `effect-start`, repeated in the reports about its effect. The
  // renderer only reports the effect it was last asked to play.
  let attempt: { readonly attempt?: number } = {};

  function post(message: Parameters<typeof createMessage>[0]): void {
    if (opener === null) {
      return;
    }
    try {
      opener.postMessage(createMessage(message), targetOrigin);
    } catch (error) {
      // The opener may have navigated away or closed.
      logger.warn(LOG_PREFIX, 'Could not reach the operator window:', error);
    }
  }

  const removeListener = options.addMessageListener((event) => {
    const untrusted = untrustedReason(event, origin, opener);
    if (untrusted !== null) {
      logger.warn(LOG_PREFIX, 'Ignored a message:', untrusted);
      return;
    }
    const result = parseMessage(event.data, 'to-projection');
    if (!result.ok) {
      logger.warn(LOG_PREFIX, 'Ignored a message from the operator window:', result.reason);
      return;
    }
    if (result.message.type === 'effect-start') {
      const { payload } = result.message;
      attempt = payload.attempt === undefined ? {} : { attempt: payload.attempt };
    }
    options.onMessage(result.message);
  });

  let pollId: unknown = null;

  function stopPolling(): void {
    if (pollId !== null) {
      options.clearInterval(pollId);
      pollId = null;
    }
  }

  if (opener === null) {
    logger.warn(LOG_PREFIX, 'No operator window: open the projection from the operator window.');
  } else {
    post({ type: 'hello', payload: {} });
    // A closed window sends no message that tells it apart from a reload, so look at it instead.
    pollId = options.setInterval(() => {
      if (opener.closed) {
        stopPolling();
        options.onOperatorClosed();
      }
    }, CLOSED_POLL_MS);
  }

  return {
    hasOperator: opener !== null,
    stopping(round) {
      post({ type: 'effect-stopping', payload: { round, ...attempt, at: now() } });
    },
    settle(round) {
      post({ type: 'effect-settled', payload: { round, ...attempt } });
    },
    visibility(hidden) {
      post({ type: 'visibility', payload: { hidden } });
    },
    shortcut(action) {
      post({ type: 'shortcut', payload: { action } });
    },
    hello() {
      post({ type: 'hello', payload: {} });
    },
    goodbye() {
      post({ type: 'bye', payload: {} });
    },
    dispose() {
      stopPolling();
      removeListener();
    },
  };
}
