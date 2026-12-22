/**
 * The projection window's side of the link: says `hello` to the operator window, passes every
 * valid message on to the renderer, reports when an effect has settled, and says `bye` when the
 * window closes or reloads.
 *
 * The projection window keeps no game state of its own; it renders only what it receives.
 */
import { createMessage, parseMessage, type ToProjectionMessage } from './protocol';
import {
  type AddMessageListener,
  LOG_PREFIX,
  type Logger,
  type MessageTarget,
  targetOriginFor,
  untrustedReason,
} from './windowMessaging';

export interface ProjectionLinkOptions {
  /** This window's origin (`location.origin`). */
  readonly origin: string;
  /** The operator window (`window.opener`), or `null` if this window was not opened by it. */
  readonly opener: MessageTarget | null;
  readonly addMessageListener: AddMessageListener;
  readonly logger: Logger;
  /** Receives every valid message from the operator window. */
  readonly onMessage: (message: ToProjectionMessage) => void;
}

export interface ProjectionLink {
  /** Whether an operator window is there to talk to. */
  readonly hasOperator: boolean;
  /** Tells the operator window the effect of `round` has landed on its number. */
  settle(round: number): void;
  /** Asks the operator window for the full state again, for example when the page is restored. */
  hello(): void;
  /** Tells the operator window this page is going away (closed or reloaded). */
  goodbye(): void;
  dispose(): void;
}

export function createProjectionLink(options: ProjectionLinkOptions): ProjectionLink {
  const { origin, opener, logger } = options;
  const targetOrigin = targetOriginFor(origin);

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
    options.onMessage(result.message);
  });

  if (opener === null) {
    logger.warn(LOG_PREFIX, 'No operator window: open the projection from the operator window.');
  } else {
    post({ type: 'hello', payload: {} });
  }

  return {
    hasOperator: opener !== null,
    settle(round) {
      post({ type: 'effect-settled', payload: { round } });
    },
    hello() {
      post({ type: 'hello', payload: {} });
    },
    goodbye() {
      post({ type: 'bye', payload: {} });
    },
    dispose() {
      removeListener();
    },
  };
}
