/**
 * Connects the draw flow of the operator window to its projection links.
 *
 * - `effect-settled` from the projection window ends the round (only the projection window
 *   settles a draw; the operator window's preview follows along, so its link is bound with
 *   `settles: false`)
 * - `hello` from a projection view that has just connected (the projection window or the preview)
 *   gets the running round first, before the link answers it with the state. A view that loads
 *   mid-spin never got the `effect-start`; without it, the state sync would show the number early
 *   and, for the projection window, the stop would never settle
 * - A stop while the projection window has not said `hello` yet (still loading, or stuck on a
 *   failed load) counts as not sent (see `createDrawSender`), so the round settles in this window
 *   instead of waiting for a handshake that may never come
 */
import type { DrawController } from './drawController';
import type { OperatorLink } from './operatorLink';
import type { ToProjectionMessage } from './protocol';

export interface DrawLinkOptions {
  /** Whether this link's `effect-settled` ends the round. Defaults to true. */
  settles?: boolean;
}

/** Listens to `link` for `controller`. Returns a function that stops listening. */
export function bindDrawToLink(
  controller: Pick<DrawController, 'settled' | 'resumeMessages'>,
  link: Pick<OperatorLink, 'onMessage' | 'send'>,
  { settles = true }: DrawLinkOptions = {},
): () => void {
  return link.onMessage((message) => {
    switch (message.type) {
      case 'effect-settled':
        if (settles) {
          controller.settled(message.payload.round);
        }
        break;
      case 'hello':
        for (const resume of controller.resumeMessages()) {
          link.send(resume);
        }
        break;
    }
  });
}

/**
 * The draw controller's `send` for the operator window: sends to the preview and the projection
 * window, and reports whether the projection window will act on it.
 *
 * A projection window that is open but has not said `hello` drops what it is sent, and it may
 * never connect (a failed load keeps the popup open). Reporting `false` then lets a stop settle the
 * round here; when that window does connect, its `hello` gets the settled state.
 */
export function createDrawSender(
  projection: Pick<OperatorLink, 'send' | 'status'>,
  preview: Pick<OperatorLink, 'send'>,
): (message: ToProjectionMessage) => boolean {
  return (message) => {
    preview.send(message);
    // `send` first, since it notices a closed window and updates the status.
    return projection.send(message) && projection.status === 'connected';
  };
}
