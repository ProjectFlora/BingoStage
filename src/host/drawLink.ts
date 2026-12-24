/**
 * Connects the draw flow of the operator window to its projection links.
 *
 * - `effect-stopping` from the projection window starts the timed `stop` cue from the time it
 *   reports, and `effect-settled` ends the round. Both follow the same `settles` rule, so the cue
 *   follows the display that lands it. The operator window's preview follows along and settles a round only when it alone received the stop (no projection window
 *   is connected), so its link is bound with `settles: sender.previewSettles`, and the projection
 *   window's with `settles: sender.projectionSettles` (see `createDrawSender`). A projection window
 *   that connects while the preview lands such a round gets it replayed, but it must not end it:
 *   if it then closes or reloads, its link reports the round as settled while the preview is
 *   still landing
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
  /**
   * Whether this link's `effect-settled` ends the round, or a function that decides it when the
   * message arrives. Defaults to true.
   */
  settles?: boolean | (() => boolean);
}

function decide(settles: boolean | (() => boolean)): boolean {
  return typeof settles === 'function' ? settles() : settles;
}

/** Listens to `link` for `controller`. Returns a function that stops listening. */
export function bindDrawToLink(
  controller: Pick<DrawController, 'stopping' | 'settled' | 'resumeMessages'>,
  link: Pick<OperatorLink, 'onMessage' | 'send'>,
  { settles = true }: DrawLinkOptions = {},
): () => void {
  return link.onMessage((message) => {
    switch (message.type) {
      case 'effect-stopping':
        if (decide(settles)) {
          controller.stopping(message.payload.round, message.payload.at);
        }
        break;
      case 'effect-settled':
        if (decide(settles)) {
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

/** The draw controller's `send` for the operator window, and who settles the stopped round. */
export interface DrawSender {
  /**
   * Sends to the preview and the projection window. Reports whether a display will settle the
   * round: the projection window when it is connected, otherwise the preview when it is.
   */
  readonly send: (message: ToProjectionMessage) => boolean;
  /**
   * Whether the preview settles the current round: it was the only connected display when the
   * stop was sent. Its `effect-settled` then ends the round, so the reveal cue and the next draw
   * wait for its landing.
   */
  readonly previewSettles: () => boolean;
  /**
   * Whether the projection window may settle the current round: always, except a round whose stop
   * only the preview received. It keeps ending a round that it interrupts while spinning.
   */
  readonly projectionSettles: () => boolean;
}

/**
 * Creates the draw controller's `send` for the operator window.
 *
 * A projection window that is open but has not said `hello` drops what it is sent, and it may
 * never connect (a failed load keeps the popup open). It then cannot settle a stop. The connected
 * preview settles it instead, once it has landed. With neither display connected, `send` reports
 * `false`, so the stop settles the round here; a display that connects later gets the settled
 * state with its `hello`.
 *
 * The preview stays the settler of a round until it settles: if it reloads or goes away first,
 * its link reports the round as settled (see `OperatorLink.onMessage`), so the round still ends.
 */
export function createDrawSender(
  projection: Pick<OperatorLink, 'send' | 'status'>,
  preview: Pick<OperatorLink, 'send' | 'status'>,
): DrawSender {
  let previewSettles = false;
  return {
    send(message) {
      if (message.type === 'effect-start') {
        previewSettles = false;
      }
      const previewReached = preview.send(message) && preview.status === 'connected';
      const isStop = message.type === 'effect-stop-request';
      // The preview settles a stop it received unless the projection window turns out to be
      // connected. Decide it before sending to the projection window: a closed window is noticed
      // in its `send`, which reports its interrupted round as settled at once, and that must not
      // end a round the preview is about to land.
      if (isStop) {
        previewSettles = previewReached;
      }
      // `send` first, since it notices a closed window and updates the status.
      if (projection.send(message) && projection.status === 'connected') {
        if (isStop) {
          previewSettles = false;
        }
        return true;
      }
      return previewReached;
    },
    previewSettles: () => previewSettles,
    projectionSettles: () => !previewSettles,
  };
}
