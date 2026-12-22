/**
 * The projection window. It renders only what the operator window sends it and keeps no game
 * state of its own. The effects and the number board come later; for now it shows the latest
 * number and the display mode as plain text.
 */
import type { Messages } from '../i18n';
import { createProjectionLink } from './projectionLink';
import { createProjectionRenderer } from './projectionRenderer';

export function mountProjectionView(root: HTMLElement, messages: Messages): void {
  document.title = messages.projectionWindowTitle;
  root.classList.add('projection');

  const number = document.createElement('p');
  number.className = 'projection-number';
  number.setAttribute('aria-live', 'polite');
  const displayMode = document.createElement('p');
  displayMode.className = 'projection-display-mode';
  root.replaceChildren(number, displayMode);

  const renderer = createProjectionRenderer({
    number,
    displayMode,
    messages,
    onDisplayMode: (mode) => {
      root.dataset.displayMode = mode;
    },
    settle: (round) => link.settle(round),
  });

  const link = createProjectionLink({
    origin: window.location.origin,
    opener: (window.opener as Window | null) ?? null,
    addMessageListener: (listener) => {
      window.addEventListener('message', listener);
      return () => window.removeEventListener('message', listener);
    },
    logger: console,
    onMessage: (message) => renderer.render(message),
  });

  // Closing or reloading this window: let the operator window know at once. A page restored from
  // the back/forward cache asks for the state again, since it may have missed messages. The
  // operator window settled any effect that was running when this window left, so drop it first.
  window.addEventListener('pagehide', () => link.goodbye());
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) {
      renderer.reconnect();
      link.hello();
    }
  });

  if (link.hasOperator) {
    renderer.showWaiting();
  } else {
    number.textContent = messages.projectionNoOperator;
  }
}
