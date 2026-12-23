/**
 * The operator window. For now it only opens the projection window, shows whether it is
 * connected, and switches the projection window between the draw effect and the number board; the
 * full operator screen comes later. The screen itself is built by {@link mountOperatorScreen},
 * which the single-screen mode reuses when it hands the window back to two-screen mode with an
 * existing game state and link.
 */
import {
  BINGO_MAX_NUMBER,
  BINGO_MIN_NUMBER,
  createGameState,
  type DisplayMode,
  type GameState,
  setDisplayMode,
} from '../core';
import type { Messages } from '../i18n';
import { type ConnectionStatus, createOperatorLink, type OperatorLink } from './operatorLink';
import { PROJECTION_VIEW } from './views';

/**
 * How the operator screen reads and changes the display mode of the projection window. The window
 * that owns the game state provides it: `getDisplayMode` reports the current mode, and
 * `setDisplayMode` records the new mode in the state and tells the projection window.
 */
export interface DisplayModeControl {
  readonly getDisplayMode: () => DisplayMode;
  readonly setDisplayMode: (mode: DisplayMode) => void;
}

/**
 * Opens the operator window with a game: the given `state` when the caller has one, such as a
 * game resumed from the startup screen, and a new game otherwise.
 */
export function mountOperatorView(root: HTMLElement, messages: Messages, state?: GameState): void {
  // The operator window is the single source of truth for the game.
  let gameState = state ?? createGameState();

  const projectionUrl = new URL(`?view=${PROJECTION_VIEW}`, window.location.href).href;
  const link = createOperatorLink({
    origin: window.location.origin,
    projectionUrl,
    openWindow: (url, name) => window.open(url, name),
    addMessageListener: (listener) => {
      window.addEventListener('message', listener);
      return () => window.removeEventListener('message', listener);
    },
    getState: () => gameState,
    logger: console,
    setInterval: (callback, ms) => window.setInterval(callback, ms),
    clearInterval: (id) => window.clearInterval(id as number),
  });

  // Switches the projection window between the draw effect and the full-screen number board.
  const display: DisplayModeControl = {
    getDisplayMode: () => gameState.displayMode,
    setDisplayMode: (mode) => {
      gameState = setDisplayMode(gameState, mode);
      link.send({ type: 'display-mode', payload: { mode } });
    },
  };

  mountOperatorScreen(root, messages, link, display);
}

/**
 * Builds the operator screen around an existing link, which carries the game state: the title, the
 * range note, the button that opens (or focuses) the projection window, the button that switches
 * the projection window between the draw effect and the number board, and the connection status.
 */
export function mountOperatorScreen(
  root: HTMLElement,
  messages: Messages,
  link: OperatorLink,
  display: DisplayModeControl,
): void {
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
    displayButton.textContent =
      display.getDisplayMode() === 'board' ? messages.showEffect : messages.showBoard;
  };
  showDisplayButton();
  displayButton.addEventListener('click', () => {
    display.setDisplayMode(display.getDisplayMode() === 'board' ? 'effect' : 'board');
    showDisplayButton();
  });

  root.replaceChildren(heading, note, openButton, displayButton, status, blocked);
}
