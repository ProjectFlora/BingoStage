/**
 * The operator window. For now it only opens the projection window, shows whether it is
 * connected, and switches the projection window between the draw effect and the number board; the
 * full operator screen comes later.
 */
import { BINGO_MAX_NUMBER, BINGO_MIN_NUMBER, createGameState, setDisplayMode } from '../core';
import type { Messages } from '../i18n';
import { type ConnectionStatus, createOperatorLink } from './operatorLink';
import { PROJECTION_VIEW } from './views';

export function mountOperatorView(root: HTMLElement, messages: Messages): void {
  // The operator window is the single source of truth for the game.
  let state = createGameState();

  const heading = document.createElement('h1');
  heading.textContent = messages.appName;

  const note = document.createElement('p');
  note.textContent = messages.numberRange(BINGO_MIN_NUMBER, BINGO_MAX_NUMBER);

  const openButton = document.createElement('button');
  openButton.type = 'button';
  openButton.textContent = messages.openProjection;

  const status = document.createElement('p');
  status.className = 'connection-status';
  status.setAttribute('role', 'status');

  const blocked = document.createElement('p');
  blocked.className = 'notice';
  blocked.setAttribute('role', 'alert');
  blocked.hidden = true;
  blocked.textContent = messages.projectionBlocked;

  const projectionUrl = new URL(`?view=${PROJECTION_VIEW}`, window.location.href).href;
  const link = createOperatorLink({
    origin: window.location.origin,
    projectionUrl,
    openWindow: (url, name) => window.open(url, name),
    addMessageListener: (listener) => {
      window.addEventListener('message', listener);
      return () => window.removeEventListener('message', listener);
    },
    getState: () => state,
    logger: console,
    setInterval: (callback, ms) => window.setInterval(callback, ms),
    clearInterval: (id) => window.clearInterval(id as number),
  });

  const showStatus = (value: ConnectionStatus) => {
    status.dataset.status = value;
    status.textContent =
      value === 'connected' ? messages.projectionConnected : messages.projectionNotConnected;
  };
  showStatus(link.status);
  link.onStatusChange(showStatus);

  openButton.addEventListener('click', () => {
    blocked.hidden = link.open() !== 'blocked';
  });

  // Switches the projection window between the draw effect and the full-screen number board.
  const displayButton = document.createElement('button');
  displayButton.type = 'button';
  const showDisplayButton = () => {
    const showingBoard = state.displayMode === 'board';
    displayButton.textContent = showingBoard ? messages.showEffect : messages.showBoard;
  };
  showDisplayButton();
  displayButton.addEventListener('click', () => {
    state = setDisplayMode(state, state.displayMode === 'board' ? 'effect' : 'board');
    showDisplayButton();
    link.send({ type: 'display-mode', payload: { mode: state.displayMode } });
  });

  root.replaceChildren(heading, note, openButton, displayButton, status, blocked);
}
