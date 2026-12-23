/**
 * Connects the draw flow of the operator window to its projection link.
 *
 * - `effect-settled` from the projection window ends the round (only the projection window
 *   settles a draw; the operator window's preview follows along)
 * - `hello` from a projection window that has just connected gets the running round first, before
 *   the link answers it with the state. A window opened mid-spin never got the `effect-start`;
 *   without it, the state sync would show the number early and the stop would never settle
 */
import type { DrawController } from './drawController';
import type { OperatorLink } from './operatorLink';

/** Listens to `link` for `controller`. Returns a function that stops listening. */
export function bindDrawToLink(
  controller: Pick<DrawController, 'settled' | 'resumeMessages'>,
  link: Pick<OperatorLink, 'onMessage' | 'send'>,
): () => void {
  return link.onMessage((message) => {
    switch (message.type) {
      case 'effect-settled':
        controller.settled(message.payload.round);
        break;
      case 'hello':
        for (const resume of controller.resumeMessages()) {
          link.send(resume);
        }
        break;
    }
  });
}
