/**
 * Host app: operator window, projection window, and single-screen mode.
 * May import from `src/core/` and `src/effects/`.
 */
import { BINGO_MAX_NUMBER, BINGO_MIN_NUMBER } from '../core';

export function mountHost(root: HTMLElement): void {
  const heading = document.createElement('h1');
  heading.textContent = 'BingoStage';

  const note = document.createElement('p');
  note.textContent = `Numbers ${BINGO_MIN_NUMBER}–${BINGO_MAX_NUMBER}`;

  root.replaceChildren(heading, note);
}
