/**
 * The projection window. It renders only what the operator window sends it and keeps no game
 * state of its own. The effects and the number board come later; for now it shows the latest
 * number as plain text.
 */
import type { Messages } from '../i18n';
import { createProjectionLink } from './projectionLink';
import type { ToProjectionMessage } from './protocol';

export function mountProjectionView(root: HTMLElement, messages: Messages): void {
  document.title = messages.projectionWindowTitle;
  root.classList.add('projection');

  const number = document.createElement('p');
  number.className = 'projection-number';
  number.setAttribute('aria-live', 'polite');
  root.replaceChildren(number);

  const showNumber = (value: number | null, label: string | null) => {
    number.textContent =
      value === null
        ? messages.projectionWaiting
        : `${label ?? ''}${label === null ? '' : ' '}${value}`;
  };

  // The round whose effect is running, until it settles.
  let activeRound: number | null = null;

  const render = (message: ToProjectionMessage) => {
    switch (message.type) {
      case 'state-sync': {
        const { state } = message.payload;
        const last = state.history.at(-1);
        // A state sync never interrupts a running effect: it lands on its own number.
        if (activeRound === null) {
          showNumber(last?.number ?? null, last?.label ?? null);
        }
        root.dataset.displayMode = state.displayMode;
        break;
      }
      case 'effect-start':
        // No effect animations yet: land on the given number at once.
        activeRound = message.payload.round;
        showNumber(message.payload.number, message.payload.label);
        break;
      case 'effect-stop-request':
        if (message.payload.round === activeRound) {
          activeRound = null;
          link.settle(message.payload.round);
        }
        break;
      case 'display-mode':
        root.dataset.displayMode = message.payload.mode;
        break;
    }
  };

  const link = createProjectionLink({
    origin: window.location.origin,
    opener: (window.opener as Window | null) ?? null,
    addMessageListener: (listener) => {
      window.addEventListener('message', listener);
      return () => window.removeEventListener('message', listener);
    },
    logger: console,
    onMessage: render,
  });

  if (link.hasOperator) {
    showNumber(null, null);
  } else {
    number.textContent = messages.projectionNoOperator;
  }
}
