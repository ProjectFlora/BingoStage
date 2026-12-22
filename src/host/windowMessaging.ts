/**
 * The window-like types both links work with, and the sender check they share.
 *
 * The links take these instead of `window`, so their logic runs and is tested without a browser.
 */

/** Anything a message can be posted to, such as a `Window`. */
export interface MessageTarget {
  postMessage(message: unknown, targetOrigin: string): void;
}

/** The parts of a `MessageEvent` the links read. */
export interface MessageEventLike {
  readonly data: unknown;
  readonly origin: string;
  readonly source: unknown;
}

/** Registers a `message` listener and returns a function that removes it. */
export type AddMessageListener = (listener: (event: MessageEventLike) => void) => () => void;

/** Where rejected messages are logged. */
export interface Logger {
  warn(...args: unknown[]): void;
}

/** Prefix for log entries, so they are easy to filter in the console. */
export const LOG_PREFIX = '[BingoStage]';

/**
 * The `targetOrigin` to post with. A page with an opaque origin (`"null"`, for example a sandboxed
 * or `file:` page) cannot name its own origin, so it posts with `'*'` and relies on the receiver's
 * `source` check, which still limits messages to the one window it expects.
 */
export function targetOriginFor(origin: string): string {
  return origin === 'null' ? '*' : origin;
}

/**
 * Why an event does not come from the expected window, or `null` if it does. A message is
 * trusted only when it comes from our own origin and from the exact window we talk to.
 */
export function untrustedReason(
  event: MessageEventLike,
  origin: string,
  expectedSource: unknown,
): string | null {
  if (event.origin !== origin) {
    return `origin ${event.origin} is not ${origin}`;
  }
  if (expectedSource === null || expectedSource === undefined || event.source !== expectedSource) {
    return 'the sender is not the expected window';
  }
  return null;
}
