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
 */
import type { DrawController } from './drawController';
import type { OperatorLink } from './operatorLink';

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
