/**
 * The single-screen mode (issue #9): one window that shows the projection layout full-window with
 * the operator toolbar overlaid at the bottom center, for venues with a single screen or when the
 * second display fails.
 *
 * The window owns the game state itself, like the operator window, and drives the projection
 * renderer directly, so no second window and no window messaging are involved. "Back to two
 * screens" opens the projection window through a new operator link and swaps this page to the
 * operator screen in place, keeping the same state.
 */
import {
  createCryptoRandomSource,
  createDrawEngine,
  createGameState,
  recordDraw,
  remainingCount,
  setDisplayMode,
  type DrawEngine,
  type GameState,
} from '../core';
import type { Messages } from '../i18n';
import { createOperatorLink } from './operatorLink';
import { createProjectionDom } from './projectionDom';
import { createProjectionRenderer } from './projectionRenderer';
import { type DisplayModeControl, mountOperatorScreen } from './operatorView';
import { createAutoHide } from './toolbarAutoHide';
import { PROJECTION_VIEW } from './views';

/** How long the toolbar stays visible without input, in milliseconds. */
export const TOOLBAR_HIDE_DELAY_MS = 3000;

/** The result of one draw: the new state, and the drawn number, or `null` when none was drawn. */
export interface DrawOutcome {
  readonly state: GameState;
  readonly number: number | null;
}

/**
 * Draws the next number with the engine and records it as the next round. There are no effect
 * animations yet, so the draw lands at once; when the pool is exhausted the state is untouched.
 */
export function performDraw(state: GameState, engine: DrawEngine, now: () => number): DrawOutcome {
  const number = engine.draw();
  if (number === null) {
    return { state, number: null };
  }
  return {
    state: recordDraw(state, {
      number,
      label: engine.labelOf(number),
      timestamp: now(),
      effect: state.settings.fixedEffect,
      reason: 'normal',
    }),
    number,
  };
}

export function mountSingleView(root: HTMLElement, messages: Messages, state?: GameState): void {
  document.title = messages.singleWindowTitle;
  root.classList.add('projection', 'single');

  // This window is the single source of truth for the game, like the operator window. The given
  // state is the one the startup screen chose; a new game otherwise.
  let gameState = state ?? createGameState();
  const engine = createDrawEngine(createCryptoRandomSource(crypto), gameState.pool);

  const dom = createProjectionDom(root, messages);
  const renderer = createProjectionRenderer({
    messages,
    show: dom.show,
    onDisplayMode: dom.setDisplayMode,
    // No effect animations yet, so no effect ever needs settling.
    settle: () => {},
  });
  const syncState = () => renderer.render({ type: 'state-sync', payload: { state: gameState } });
  syncState();

  const drawButton = document.createElement('button');
  drawButton.type = 'button';
  drawButton.className = 'single-toolbar-button';
  drawButton.textContent = messages.singleDraw;

  const backButton = document.createElement('button');
  backButton.type = 'button';
  backButton.className = 'single-toolbar-button';
  backButton.textContent = messages.singleBackToTwoScreens;

  const toolbar = document.createElement('div');
  toolbar.className = 'single-toolbar';
  toolbar.append(drawButton, backButton);
  root.append(toolbar);

  // Shown when the browser blocks the projection window; outside the toolbar, so hiding the
  // toolbar never hides the reason the switch did not happen.
  const blocked = document.createElement('p');
  blocked.className = 'notice single-blocked';
  blocked.setAttribute('role', 'alert');
  blocked.hidden = true;
  blocked.textContent = messages.projectionBlocked;
  root.append(blocked);

  const updateDrawButton = () => {
    drawButton.disabled = remainingCount(gameState) === 0;
  };
  updateDrawButton();

  const draw = () => {
    const outcome = performDraw(gameState, engine, () => Date.now());
    if (outcome.number === null) {
      return;
    }
    gameState = outcome.state;
    syncState();
    updateDrawButton();
  };
  drawButton.addEventListener('click', draw);

  const autoHide = createAutoHide({
    delayMs: TOOLBAR_HIDE_DELAY_MS,
    setTimeout: (callback, ms) => window.setTimeout(callback, ms),
    clearTimeout: (id) => window.clearTimeout(id as number),
    show: () => {
      toolbar.hidden = false;
    },
    hide: () => {
      toolbar.hidden = true;
    },
    hasFocus: () => toolbar.contains(document.activeElement),
  });
  autoHide.reveal();

  const onPointerMove = () => autoHide.reveal();
  const onKeyDown = (event: KeyboardEvent) => {
    // Tab reveals the toolbar before its default focus navigation moves on, so a keyboard-only
    // user can reach the buttons even after the toolbar has hidden; other keys just restart the
    // hide timer.
    if (event.key === 'Tab') {
      autoHide.reveal();
    } else {
      autoHide.noteInput();
    }
    if (event.code !== 'Space' || event.repeat) {
      return;
    }
    // Space activates a focused button (or types in a field); the draw shortcut is for the rest
    // of the page. Key repeat must never draw more than once per press.
    const target = event.target;
    if (
      target instanceof HTMLElement &&
      (target.tagName === 'BUTTON' ||
        target.tagName === 'INPUT' ||
        target.tagName === 'SELECT' ||
        target.tagName === 'TEXTAREA' ||
        target.isContentEditable)
    ) {
      return;
    }
    event.preventDefault();
    draw();
  };
  const onFocusOut = () => autoHide.noteInput();
  window.addEventListener('mousemove', onPointerMove);
  window.addEventListener('keydown', onKeyDown);
  toolbar.addEventListener('focusout', onFocusOut);

  const backToTwoScreens = () => {
    const link = createOperatorLink({
      origin: window.location.origin,
      projectionUrl: new URL(`?view=${PROJECTION_VIEW}`, window.location.href).href,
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
    if (link.open() === 'blocked') {
      // The link listens for projection messages from construction; drop it so a blocked retry
      // does not leave a listener behind.
      link.dispose();
      blocked.hidden = false;
      return;
    }
    // Swap this page to the operator screen in place: no reload, so the game state carries over.
    window.removeEventListener('mousemove', onPointerMove);
    window.removeEventListener('keydown', onKeyDown);
    toolbar.removeEventListener('focusout', onFocusOut);
    autoHide.dispose();
    dom.dispose();
    // Drop the projection layout so the operator screen is not laid out as projection grid items,
    // and give the tab back its operator title.
    root.classList.remove('projection', 'single');
    root.style.removeProperty('--digits');
    delete root.dataset.displayMode;
    document.title = messages.appName;
    // The display mode toggle of the operator screen: this window owns the game state, so it
    // records the new mode itself and tells the projection window.
    const display: DisplayModeControl = {
      getDisplayMode: () => gameState.displayMode,
      setDisplayMode: (mode) => {
        gameState = setDisplayMode(gameState, mode);
        link.send({ type: 'display-mode', payload: { mode } });
      },
    };
    mountOperatorScreen(root, messages, link, display);
  };
  backButton.addEventListener('click', backToTwoScreens);
}
