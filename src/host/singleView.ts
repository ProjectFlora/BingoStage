/**
 * The single-screen mode (issue #9): one window that shows the projection layout full-window with
 * the operator toolbar overlaid at the bottom center, for venues with a single screen or when the
 * second display fails.
 *
 * The window owns the game state itself, like the operator window, and drives the projection
 * renderer directly with the same draw controller, so no second window and no window messaging
 * are involved. The draw button starts a draw and stops it, and each draw plays its sounds and is
 * saved. The keyboard shortcuts (#10) draw, reserve reach, toggle the display mode, mute, and
 * fullscreen this window; B and its toolbar button switch between the draw effect and the
 * full-screen number board (#76). The page buttons of a paged board (#64) step its page, rendered
 * into the renderer directly. The toolbar shows the reach reservation, the mute state, and a
 * save failure (#97) while they apply. "Back to two screens" opens the projection window through
 * a new operator link and swaps this page to the operator screen in place, keeping the same state.
 */
import {
  createGameState,
  type DisplayMode,
  type GameState,
  setDisplayMode,
  setReachReserved,
  updateSettings,
} from '../core';
import type { Messages } from '../i18n';
import { boardColorProperties } from './boardColors';
import { createBoardPageControl, type BoardPageControl } from './boardPageControl';
import { toggleFullscreen } from './fullscreen';
import { createProjectionWindowLink, mountOperatorView } from './operatorView';
import { createWindowEffectStage } from './effectStage';
import { countBoardPages, pageGridFor } from './numberBoard';
import { createProjectionDom } from './projectionDom';
import { createProjectionRenderer } from './projectionRenderer';
import type { RecapOrder, RecapPayload } from './protocol';
import {
  applySoundSettings,
  createSessionDrawController,
  saveGame,
  saveSettings,
  type SessionServices,
} from './session';
import { createShortcutHandlers, shortcutFromEvent } from './shortcuts';
import { createAutoHide } from './toolbarAutoHide';

/** How long the toolbar stays visible without input, in milliseconds. */
export const TOOLBAR_HIDE_DELAY_MS = 3000;

/** The options of {@link mountSingleView} beyond the window services. */
export interface SingleViewOptions {
  /**
   * The board page control to continue with, when the caller has one, such as the one handed over
   * by the operator window; a fresh control otherwise (#64).
   */
  readonly boardPage?: BoardPageControl | undefined;
}

export function mountSingleView(
  root: HTMLElement,
  messages: Messages,
  services: SessionServices,
  state?: GameState,
  options: SingleViewOptions = {},
): void {
  document.title = messages.singleWindowTitle;
  root.classList.add('projection', 'single');
  // The board's state colors, as CSS custom properties for the stylesheet, as the projection
  // window sets them: the board shows here too (#76), and its drawn and latest states must tell
  // apart from the rest of the pool.
  for (const [name, value] of boardColorProperties()) {
    root.style.setProperty(name, value);
  }

  // This window is the single source of truth for the game, like the operator window. The given
  // state is the one the startup screen chose; a new game otherwise.
  let gameState = state ?? createGameState();

  const dom = createProjectionDom(root, messages);
  // The renderer stands in for the projection window: it gets the same messages, plays the effect,
  // and settles a draw once the effect has landed.
  const renderer = createProjectionRenderer({
    messages,
    show: dom.show,
    onDisplayMode: dom.setDisplayMode,
    stopping: (round) => controller.stopping(round),
    settle: (round) => controller.settled(round),
    stage: createWindowEffectStage(dom.effectContainer, messages),
  });
  const syncState = () => renderer.render({ type: 'state-sync', payload: { state: gameState } });

  // The board page of a paged pool (#64): this window owns it and renders it into the renderer
  // directly — it owns the renderer, so there is no messaging. A handover from the operator window
  // brings its control, so the pin survives the switch.
  const boardPage = options.boardPage ?? createBoardPageControl();
  /** Tracks the settled latest of the state: lifts the pin when a draw lands, an undo, or a new game changes it. */
  const syncBoardPage = () => {
    // A running round's draw is not settled yet: its number does not count as latest until the
    // effect lands, so the pin survives the spin.
    if (controller.phase !== 'waiting') {
      return;
    }
    boardPage.sync(
      gameState.pool,
      gameState.history.at(-1)?.number ?? null,
      gameState.settings.boardTextSize,
    );
  };
  /** Renders the effective page into the renderer, when the pool is paged. */
  const renderBoardPage = () => {
    const page = boardPage.page();
    if (page !== null) {
      renderer.render({ type: 'board-page', payload: { page } });
    }
  };

  // The scrolling recap (#117): this window owns whether it runs, its order, speed, and paused
  // state, and renders the commands into the renderer directly. The renderer owns the scroll.
  let recapActive = false;
  let recapPaused = false;
  let recapOrder: RecapOrder = 'draw';
  let recapSpeed = 1;
  const sendRecap = (payload: RecapPayload) => {
    renderer.render({ type: 'recap', payload });
  };
  const startRecap = () => {
    recapActive = true;
    recapPaused = false;
    sendRecap({ action: 'start', order: recapOrder, speed: recapSpeed });
    updateRecapControls();
  };
  const endRecap = () => {
    recapActive = false;
    sendRecap({ action: 'stop' });
    updateRecapControls();
  };

  // The reach reservation and the mute state, checkable in the toolbar while they are on (#10).
  // The reach mark is a discreet dot without a label, so it does not spell out "reach" to the
  // audience; the mute mark is a small text badge.
  const reachMark = document.createElement('span');
  reachMark.className = 'single-toolbar-mark single-toolbar-reach';
  reachMark.setAttribute('aria-hidden', 'true');
  const muteMark = document.createElement('span');
  muteMark.className = 'single-toolbar-mark single-toolbar-mute';
  muteMark.textContent = messages.singleMuted;
  muteMark.hidden = true;
  // The save-failure badge (#97): the projected screen must not carry operator-facing text, so a
  // failed save shows here instead, and the handoff to the operator screen carries it on.
  const saveMark = document.createElement('span');
  saveMark.className = 'single-toolbar-mark single-toolbar-save-failed';
  saveMark.textContent = messages.singleSaveFailed;
  saveMark.hidden = true;
  /** Whether the last save failed, for the badge and the handoff to the operator screen. */
  let saveFailed = false;
  /** Shows the reach reservation and the mute state in the toolbar (#10). */
  const updateStatus = () => {
    reachMark.hidden = !gameState.reachReserved;
    muteMark.hidden = !gameState.settings.muted;
  };
  /** Stores a new state: keeps the save, the projected screen, and the toolbar in step with it. */
  const applyState = (next: GameState) => {
    gameState = next;
    // A failed save cannot be shown on the projected screen: the toolbar badge shows it here
    // (#97), hidden again once a save succeeds, like the operator screen's notice.
    saveFailed = !saveGame(services, next);
    saveMark.hidden = !saveFailed;
    if (saveFailed) {
      // A keyboard draw or B saves without revealing the toolbar (#10), so the badge could show
      // inside the hidden toolbar and the failure would go unseen. Reveal the toolbar, so the
      // badge is visible whenever a save fails.
      autoHide.reveal();
    }
    // Before the state, so the renderer shows the page of the state it is about to get (#64).
    syncBoardPage();
    renderBoardPage();
    syncState();
    updateStatus();
    updateDisplayButton();
    updatePageButtons();
  };
  const controller = createSessionDrawController(services, {
    getState: () => gameState,
    setState: applyState,
    send: (message) => {
      renderer.render(message);
      return true;
    },
  });
  applySoundSettings(services.sound, gameState.settings);
  // The page control starts from this window's settled state (#64), or continues a handed-over
  // one: render its page before the state, so a pinned page survives the mode switch and the
  // renderer shows the page of the latest draw until a pin or a button steps it.
  syncBoardPage();
  renderBoardPage();
  syncState();
  updateStatus();

  const drawButton = document.createElement('button');
  drawButton.type = 'button';
  drawButton.className = 'single-toolbar-button';
  drawButton.textContent = messages.singleDraw;

  // The display button switches the screen between the draw effect and the full-screen number
  // board (#76), like the operator window's own display button. Its label is the view it switches
  // to, set by `updateDisplayButton`.
  const displayButton = document.createElement('button');
  displayButton.type = 'button';
  displayButton.className = 'single-toolbar-button';

  // The board page buttons of a paged pool (#64), beside the display button; the visibility
  // follows the display mode and the pool in `updatePageButtons`.
  const prevPageButton = document.createElement('button');
  prevPageButton.type = 'button';
  prevPageButton.className = 'single-toolbar-button';
  prevPageButton.textContent = messages.boardPrevPage;
  const nextPageButton = document.createElement('button');
  nextPageButton.type = 'button';
  nextPageButton.className = 'single-toolbar-button';
  nextPageButton.textContent = messages.boardNextPage;

  // The scrolling recap's controls (#117), rendered into the renderer directly. Start/End and the
  // order are the entry point; the playback controls show only while the recap runs.
  const recapToggleButton = document.createElement('button');
  recapToggleButton.type = 'button';
  recapToggleButton.className = 'single-toolbar-button';
  const recapOrderSelect = document.createElement('select');
  recapOrderSelect.className = 'single-toolbar-select';
  // The toolbar has no visible field labels: the controls carry their accessible name.
  recapOrderSelect.setAttribute('aria-label', messages.recapOrder);
  for (const [value, text] of [
    ['draw', messages.recapOrderDraw],
    ['ascending', messages.recapOrderAscending],
  ] as const) {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = text;
    recapOrderSelect.append(option);
  }
  const recapPauseButton = document.createElement('button');
  recapPauseButton.type = 'button';
  recapPauseButton.className = 'single-toolbar-button';
  const recapPrevButton = document.createElement('button');
  recapPrevButton.type = 'button';
  recapPrevButton.className = 'single-toolbar-button';
  recapPrevButton.textContent = messages.recapStepBack;
  const recapNextButton = document.createElement('button');
  recapNextButton.type = 'button';
  recapNextButton.className = 'single-toolbar-button';
  recapNextButton.textContent = messages.recapStepForward;
  const recapSpeedInput = document.createElement('input');
  recapSpeedInput.type = 'range';
  recapSpeedInput.className = 'single-toolbar-speed';
  recapSpeedInput.setAttribute('aria-label', messages.recapSpeed);
  recapSpeedInput.min = '0.5';
  recapSpeedInput.max = '3';
  recapSpeedInput.step = '0.25';
  recapSpeedInput.value = '1';
  const recapPlayback = document.createElement('div');
  recapPlayback.className = 'single-recap-playback';
  recapPlayback.append(recapPauseButton, recapPrevButton, recapNextButton, recapSpeedInput);
  recapPlayback.hidden = true;

  const backButton = document.createElement('button');
  backButton.type = 'button';
  backButton.className = 'single-toolbar-button';
  backButton.textContent = messages.singleBackToTwoScreens;

  const toolbar = document.createElement('div');
  toolbar.className = 'single-toolbar';
  toolbar.append(
    drawButton,
    displayButton,
    prevPageButton,
    nextPageButton,
    recapToggleButton,
    recapOrderSelect,
    recapPlayback,
    backButton,
    reachMark,
    muteMark,
    saveMark,
  );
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
    const phase = controller.phase;
    drawButton.textContent = phase === 'waiting' ? messages.singleDraw : messages.drawStop;
    drawButton.disabled = phase === 'revealing' || (phase === 'waiting' && !controller.canDraw);
    backButton.disabled = phase !== 'waiting';
  };
  // A round that just settled may have changed the latest settled number (a draw landed or was
  // interrupted): sync the page control and render its page before the toolbar refreshes (#64).
  let lastPhase = controller.phase;
  controller.onChange(() => {
    // A draw start ends the recap and returns to the previous display (#117).
    if (controller.phase !== 'waiting' && recapActive) {
      endRecap();
    }
    if (controller.phase === 'waiting' && lastPhase !== 'waiting') {
      syncBoardPage();
      renderBoardPage();
    }
    lastPhase = controller.phase;
    updateDrawButton();
    updatePageButtons();
    updateRecapControls();
  });
  updateDrawButton();

  const draw = () => controller.press();
  drawButton.addEventListener('click', draw);

  /** Switches the screen between the draw effect and the full-screen number board (#76). */
  const toggleDisplayMode = () => {
    const mode: DisplayMode = gameState.displayMode === 'board' ? 'effect' : 'board';
    // The window owns the state: applying it switches the screen (through the renderer's state
    // sync) and saves the mode with the game, like the operator window's toggle.
    applyState(setDisplayMode(gameState, mode));
  };
  /** The display button offers the view the operator can switch to, like the operator window's. */
  const updateDisplayButton = () => {
    displayButton.textContent =
      gameState.displayMode === 'board' ? messages.showEffect : messages.showBoard;
  };
  displayButton.addEventListener('click', toggleDisplayMode);
  updateDisplayButton();

  // The page buttons step the pinned page (#64), rendered into the renderer directly.
  const stepBoardPage = (delta: number) => {
    if (boardPage.step(delta) !== null) {
      renderBoardPage();
    }
  };
  prevPageButton.addEventListener('click', () => stepBoardPage(-1));
  nextPageButton.addEventListener('click', () => stepBoardPage(1));

  // The recap controls (#117): the toggle starts or ends it, pause and resume hold the scroll, the
  // step buttons move one number while paused, and the speed and order shape the next start.
  recapToggleButton.addEventListener('click', () => {
    if (recapActive) {
      endRecap();
    } else {
      startRecap();
    }
  });
  recapPauseButton.addEventListener('click', () => {
    recapPaused = !recapPaused;
    sendRecap({ action: recapPaused ? 'pause' : 'resume' });
    updateRecapControls();
  });
  recapPrevButton.addEventListener('click', () => sendRecap({ action: 'step', delta: -1 }));
  recapNextButton.addEventListener('click', () => sendRecap({ action: 'step', delta: 1 }));
  recapSpeedInput.addEventListener('input', () => {
    recapSpeed = Number(recapSpeedInput.value);
    sendRecap({ action: 'speed', speed: recapSpeed });
  });
  recapOrderSelect.addEventListener('change', () => {
    recapOrder = recapOrderSelect.value as RecapOrder;
  });
  /** Keeps the recap controls in step with the running recap and the round (#117). */
  const updateRecapControls = () => {
    const phase = controller.phase;
    recapToggleButton.textContent = recapActive ? messages.recapStop : messages.recapStart;
    recapToggleButton.disabled = phase !== 'waiting' || gameState.history.length === 0;
    recapOrderSelect.disabled = recapActive;
    recapPlayback.hidden = !recapActive;
    recapPauseButton.textContent = recapPaused ? messages.recapResume : messages.recapPause;
    recapPrevButton.disabled = !recapPaused;
    recapNextButton.disabled = !recapPaused;
  };

  /** Shows the page buttons only for a paged pool in the board display mode (#64), at the
   * current board text size (#118). */
  const updatePageButtons = () => {
    const size = gameState.settings.boardTextSize;
    const paged =
      gameState.displayMode === 'board' &&
      countBoardPages(gameState.pool, pageGridFor(gameState.pool, size), size) > 1;
    prevPageButton.hidden = !paged;
    nextPageButton.hidden = !paged;
  };
  updatePageButtons();
  updateRecapControls();

  // The shortcut keys (#10) through the shared mapping. B toggles the display mode (#76): the
  // button and the key run the same toggle.
  const handleShortcut = createShortcutHandlers({
    draw,
    reach: () => applyState(setReachReserved(gameState, !gameState.reachReserved)),
    display: toggleDisplayMode,
    mute: () => {
      const next = updateSettings(gameState, { muted: !gameState.settings.muted });
      applySoundSettings(services.sound, next.settings);
      saveSettings(services, next.settings);
      applyState(next);
    },
    fullscreen: () => {
      // This window is the projection: F toggles its fullscreen.
      toggleFullscreen(document);
    },
  });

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
    const action = shortcutFromEvent(event);
    if (action === null) {
      return;
    }
    if (action === 'draw') {
      // Space activates a focused button or checkbox; the draw shortcut is for the rest of the
      // page, and must not scroll it. Key repeat never draws more than once.
      event.preventDefault();
    }
    handleShortcut(action);
  };
  const onFocusOut = () => autoHide.noteInput();
  // A mouse click must not leave focus on a button: Space would press that button again instead
  // of drawing (#10). Focus from Tab is untouched, so a button focused with Tab still activates
  // with Space.
  const onMouseDown = (event: MouseEvent) => {
    if (event.target instanceof Element && event.target.closest('button')) {
      event.preventDefault();
    }
  };
  window.addEventListener('mousemove', onPointerMove);
  window.addEventListener('keydown', onKeyDown);
  document.addEventListener('mousedown', onMouseDown);
  toolbar.addEventListener('focusout', onFocusOut);

  const backToTwoScreens = () => {
    if (controller.phase !== 'waiting') {
      return;
    }
    const link = createProjectionWindowLink(() => gameState);
    if (link.open() === 'blocked') {
      // The link listens for projection messages from construction; drop it so a blocked retry
      // does not leave a listener behind.
      link.dispose();
      blocked.hidden = false;
      return;
    }
    // Swap this page to the operator screen in place: no reload, so the game state carries over.
    // The last save result carries over too, so a failed save shows its notice at once (#97).
    window.removeEventListener('mousemove', onPointerMove);
    window.removeEventListener('keydown', onKeyDown);
    document.removeEventListener('mousedown', onMouseDown);
    toolbar.removeEventListener('focusout', onFocusOut);
    autoHide.dispose();
    controller.dispose();
    renderer.dispose();
    dom.dispose();
    // Drop the projection layout so the operator screen is not laid out as projection grid items.
    root.classList.remove('projection', 'single');
    root.style.removeProperty('--digits');
    delete root.dataset.displayMode;
    mountOperatorView(root, messages, services, {
      state: gameState,
      existingLink: link,
      saveFailed,
      // The page control carries over with the game, so a pinned page survives the switch (#64).
      boardPage,
    });
  };
  backButton.addEventListener('click', backToTwoScreens);
}
