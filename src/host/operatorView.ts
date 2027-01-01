/**
 * The operator window (#13): the laptop screen the organizer runs the game from. It owns the game
 * state, the single source of truth, and drives the projection window through the operator link.
 *
 * - Header: title, projection status, "Open projection window", "Single-screen mode", settings
 * - A small preview of the projection, a frame of `?view=preview` that gets the same messages
 * - Draw control: the draw button (start / stop), the status, and the next round's effect
 * - The reach reservation, the projection's display mode, "Start new game", and "Undo"
 *   (#33), which takes back the last draw after a confirmation
 * - The board page buttons of a paged pool (#64): this window owns the page and sends it to the
 *   displays, so the preview and a reloaded projection window show the same page
 * - Effect and sound settings, applied to the state at once and used by the next round
 * - The history table, newest first
 * - The footer, listing the keyboard shortcuts (#10)
 * - The shortcut keys the projection window forwards (Space, R, B, M), validated and applied like
 *   the keys of this window (#10): the operator window stays the single source of truth
 *
 * Every state change is saved through the game store, and every settings change also through the
 * settings store, so that a new game keeps the settings (#95). The sounds of each draw play here
 * (see `drawController.ts`).
 */
import {
  changePool,
  BOARD_TEXT_SIZES,
  type BoardTextSize,
  createGameState,
  DEFAULT_SETTINGS,
  type DisplayMode,
  type EffectId,
  type GameSettings,
  type GameState,
  MAX_POOL_ENDPOINT,
  MAX_POOL_SIZE,
  MILESTONE_INTERVALS,
  type MilestoneInterval,
  poolFromSettings,
  setDisplayMode,
  setReachReserved,
  undoLastDraw,
  updateSettings,
} from '../core';
import { EFFECTS } from '../effects';
import type { Messages } from '../i18n';
import { createBoardPageControl, type BoardPageControl } from './boardPageControl';
import type { DrawController } from './drawController';
import { bindDrawToLink, createDrawSender } from './drawLink';
import { type ConnectionStatus, createOperatorLink, type OperatorLink } from './operatorLink';
import {
  drawnNumberText,
  drawStatusText,
  effectChoices,
  historyRows,
  minSpinSeconds,
  nextEffectText,
  parseMinSpinSeconds,
  parsePoolEdit,
} from './operatorModel';
import { countBoardPages, pageGridFor } from './numberBoard';
import type { ProjectionWindowHandle } from './operatorLink';
import type { RecapOrder, RecapPayload } from './protocol';
import { bindReachRow } from './reachRow';
import {
  applySoundSettings,
  createSessionDrawController,
  saveGame,
  saveSettings,
  type SessionServices,
} from './session';
import { createShortcutHandlers, shortcutFromEvent } from './shortcuts';
import { mountSingleView } from './singleView';
import { PREVIEW_VIEW, PROJECTION_VIEW } from './views';

/** The width the preview frame renders the projection at, in CSS pixels (see the stylesheet). */
const PREVIEW_WIDTH = 1280;

/** The milestone interval offered when milestones are turned on. */
const DEFAULT_MILESTONE_INTERVAL: MilestoneInterval = 10;

/**
 * Creates an operator link to a projection page opened by `openWindow`. `accepts` limits the
 * messages the link sees, so the projection window's link and the preview's link do not each log
 * the other's messages as untrusted.
 */
function linkTo(
  view: string,
  openWindow: (url: string, name: string) => ProjectionWindowHandle | null,
  getState: () => GameState,
  accepts: (event: MessageEvent) => boolean = () => true,
): OperatorLink {
  return createOperatorLink({
    origin: window.location.origin,
    projectionUrl: new URL(`?view=${view}`, window.location.href).href,
    openWindow,
    addMessageListener: (listener) => {
      const filtered = (event: MessageEvent) => {
        if (accepts(event)) {
          listener(event);
        }
      };
      window.addEventListener('message', filtered);
      return () => window.removeEventListener('message', filtered);
    },
    getState,
    logger: console,
    setInterval: (callback, ms) => window.setInterval(callback, ms),
    clearInterval: (id) => window.clearInterval(id as number),
  });
}

/** Whether a message comes from a frame of this page, such as the preview. */
function fromOwnFrame(event: MessageEvent): boolean {
  return (
    event.source !== null &&
    Array.from(document.querySelectorAll('iframe')).some(
      (frame) => frame.contentWindow === event.source,
    )
  );
}

/**
 * Creates the link to the projection window, which `open()` opens as a popup. Messages from the
 * frames of this page (the preview) are left to their own link.
 */
export function createProjectionWindowLink(getState: () => GameState): OperatorLink {
  return linkTo(
    PROJECTION_VIEW,
    (url, name) => window.open(url, name),
    getState,
    (event) => !fromOwnFrame(event),
  );
}

/**
 * Opens the projection window, or focuses it when it is already open, and shows the existing
 * notice when the browser refused the pop-up. Shared by the header button and the startup
 * flow's auto-open (#77).
 */
export function openProjectionWindow(link: OperatorLink, blockedNotice: HTMLElement): void {
  blockedNotice.hidden = link.open() !== 'blocked';
}

/**
 * Shows the notice while the projection window reports itself hidden (#105), and hides it again
 * when the window is visible or goes away: the link resets the hidden flag when the window
 * disconnects, so the notice cannot outlive the window it describes.
 */
export function bindProjectionHidden(link: OperatorLink, notice: HTMLElement): void {
  const show = (hidden: boolean) => {
    notice.hidden = !hidden;
  };
  show(link.projectionHidden);
  link.onProjectionHiddenChange(show);
}

function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className = '',
  text = '',
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (className !== '') {
    el.className = className;
  }
  if (text !== '') {
    el.textContent = text;
  }
  return el;
}

function button(text: string, className = ''): HTMLButtonElement {
  const el = element('button', className, text);
  el.type = 'button';
  return el;
}

/** A labeled control: the label wraps the control, so it needs no id. */
function labeled(text: string, control: HTMLElement, className = 'operator-field'): HTMLElement {
  const label = element('label', className);
  label.append(element('span', 'operator-field-label', text), control);
  return label;
}

function select(options: readonly { value: string; text: string }[]): HTMLSelectElement {
  const el = element('select');
  for (const option of options) {
    const opt = element('option', '', option.text);
    opt.value = option.value;
    el.append(opt);
  }
  return el;
}

function checkbox(): HTMLInputElement {
  const el = element('input');
  el.type = 'checkbox';
  return el;
}

/**
 * A modal confirmation: Cancel closes it, and the confirm button closes it and runs `onConfirm`.
 * `text` holds the question; a caller whose question depends on the game writes it before opening.
 */
function confirmDialog(
  textId: string,
  text: HTMLElement,
  confirmText: string,
  cancelText: string,
  onConfirm: () => void,
): HTMLDialogElement {
  const dialog = element('dialog', 'operator-dialog');
  text.id = textId;
  dialog.setAttribute('aria-labelledby', textId);
  const confirmButton = button(confirmText);
  const cancelButton = button(cancelText);
  const actions = element('div', 'operator-dialog-actions');
  actions.append(cancelButton, confirmButton);
  dialog.append(text, actions);
  cancelButton.addEventListener('click', () => dialog.close());
  confirmButton.addEventListener('click', () => {
    dialog.close();
    onConfirm();
  });
  return dialog;
}

/** The options of {@link mountOperatorView} beyond the window services. */
export interface OperatorViewOptions {
  /**
   * The game to open with, when the caller has one, such as a game resumed from the startup
   * screen or handed over by the single-screen mode; a new game otherwise.
   */
  readonly state?: GameState | undefined;
  /** An already opened projection window link, when the caller has one. */
  readonly existingLink?: OperatorLink;
  /**
   * Opens the projection window during the mount (#77): the startup screen promises the window
   * opens next, and the mount runs inside the start gesture, while the browser still allows the
   * pop-up. A blocked open shows the same notice as the header button.
   */
  readonly openProjectionOnMount?: boolean;
  /**
   * The last save failed in the view handing this screen over, such as the single-screen mode's
   * toolbar badge (#97): show the save notice at once, instead of waiting for this window's next
   * state change.
   */
  readonly saveFailed?: boolean;
  /**
   * The board page control to continue with, when the caller has one, such as the one handed over
   * by the single-screen mode; a fresh control otherwise (#64).
   */
  readonly boardPage?: BoardPageControl | undefined;
}

/**
 * Opens the operator window with a game: the given `state` when the caller has one, such as a
 * game resumed from the startup screen or handed over by the single-screen mode, and a new game
 * otherwise. `existingLink` is an already opened projection window link, when the caller has one.
 */
export function mountOperatorView(
  root: HTMLElement,
  messages: Messages,
  services: SessionServices,
  options: OperatorViewOptions = {},
): void {
  const { state, existingLink, openProjectionOnMount = false, saveFailed = false } = options;
  // The operator window is the single source of truth for the game.
  let gameState = state ?? createGameState();
  const getState = () => gameState;
  document.title = messages.appName;
  root.classList.add('operator');

  // The preview frame: a projection view inside this page, driven by its own link.
  const previewFrame = element('iframe', 'operator-preview-frame');
  const previewSource = () => previewFrame.contentWindow;
  const link = existingLink ?? createProjectionWindowLink(getState);
  // A handed-over link still reads the previous owner's state; this window owns the game now.
  link.setStateSource(getState);

  previewFrame.title = messages.operatorPreview;
  previewFrame.tabIndex = -1;
  previewFrame.setAttribute('inert', '');
  const previewLink = linkTo(
    PREVIEW_VIEW,
    (url) => {
      previewFrame.src = url;
      // The frame's window is the message source the link checks, so pass it as it is.
      return previewFrame.contentWindow;
    },
    getState,
    (event) => event.source !== null && event.source === previewSource(),
  );

  /** Sends to the projection window and the preview; reports whether a display will settle it. */
  const drawSender = createDrawSender(link, previewLink);
  const { send } = drawSender;

  // The board page of a paged pool (#64): this window owns it and sends the effective index with
  // every state sync and after a `hello`, so the preview and a reloaded projection window show it.
  // A handover from the single-screen mode brings its control, so the pin survives the switch.
  const boardPage = options.boardPage ?? createBoardPageControl();
  /** Tracks the settled latest of the state: lifts the pin when a draw lands, an undo, or a new game changes it. */
  const syncBoardPage = () => {
    // A running round's draw is not settled yet: its number does not count as latest until the
    // effect lands, so the pin survives the spin. While the round runs, that draw is the last
    // history entry, so the settled latest is the one before it. The sync runs in every phase:
    // a settings change during a spin re-pages the control at the new size at once, instead of
    // leaving it a size behind the page buttons and the displays.
    const settled =
      controller.phase === 'waiting' ? gameState.history.at(-1) : gameState.history.at(-2);
    boardPage.sync(gameState.pool, settled?.number ?? null, gameState.settings.boardTextSize);
  };
  const sendBoardPage = (target: OperatorLink) => {
    const page = boardPage.page();
    if (page !== null) {
      target.send({ type: 'board-page', payload: { page } });
    }
  };
  const sendBoardPageEverywhere = () => {
    sendBoardPage(link);
    sendBoardPage(previewLink);
  };

  const syncState = () => {
    // The page goes before the state it belongs to, so a window that shows the state at once
    // already shows the operator's page.
    sendBoardPage(previewLink);
    previewLink.syncState();
    sendBoardPage(link);
    link.syncState();
  };

  // The running recap (#117): this window owns whether it runs, its order, speed, and paused state,
  // and sends the commands to the displays. The displays own the scroll position.
  let recapActive = false;
  let recapPaused = false;
  let recapOrder: RecapOrder = 'draw';
  let recapSpeed = 1;
  const recapStartPayload = () =>
    ({ action: 'start', order: recapOrder, speed: recapSpeed }) as const;
  /** Sends a recap command to the projection window and the preview. */
  const sendRecap = (payload: RecapPayload) => {
    send({ type: 'recap', payload });
  };
  const startRecap = () => {
    recapActive = true;
    recapPaused = false;
    sendRecap(recapStartPayload());
  };
  const endRecap = () => {
    recapActive = false;
    sendRecap({ action: 'stop' });
  };
  /** Re-sends the running recap to a display that just loaded, so it shows the recap again. */
  const resendRecap = (target: OperatorLink) => {
    if (!recapActive) {
      return;
    }
    // A display that just loaded has no state yet, and a recap start needs the drawn history to
    // build its list. Sync first, so the start lands on a window that has the state: the link's
    // own `state-sync` after `hello` reaches the display only after the listeners run, too late.
    target.syncState();
    target.send({ type: 'recap', payload: recapStartPayload() });
    if (recapPaused) {
      target.send({ type: 'recap', payload: { action: 'pause' } });
    }
  };

  // ---- Header ----
  const heading = element('h1', 'operator-title', messages.appName);
  const status = element('p', 'connection-status');
  status.setAttribute('role', 'status');
  // #105: a hidden projection window runs its effects on throttled timers, so warn beside the
  // connection status while it is hidden.
  const hiddenNotice = element(
    'p',
    'connection-status projection-hidden',
    messages.projectionHidden,
  );
  hiddenNotice.setAttribute('role', 'status');
  hiddenNotice.hidden = true;
  const openButton = button(messages.openProjection);
  const singleButton = button(messages.operatorSingleScreen);
  const settingsButton = button(messages.operatorSettings);
  settingsButton.setAttribute('aria-expanded', 'false');
  settingsButton.setAttribute('aria-controls', 'operator-settings');
  const headerActions = element('div', 'operator-header-actions');
  headerActions.append(status, hiddenNotice, openButton, singleButton, settingsButton);
  const header = element('header', 'operator-header');
  header.append(heading, headerActions);

  const blocked = element('p', 'notice', messages.projectionBlocked);
  blocked.setAttribute('role', 'alert');
  blocked.hidden = true;
  const saveNotice = element('p', 'notice', messages.saveFailed);
  saveNotice.setAttribute('role', 'status');
  // A handed-over save failure shows at once (#97); later saves update it in `commit`.
  saveNotice.hidden = !saveFailed;

  // ---- Preview and draw control ----
  const preview = element('div', 'operator-preview');
  preview.append(previewFrame);
  // The frame renders the projection at PREVIEW_WIDTH and is scaled down to the box.
  const previewResize = new ResizeObserver(() => {
    preview.style.setProperty('--preview-scale', String(preview.clientWidth / PREVIEW_WIDTH));
  });
  previewResize.observe(preview);

  const drawButton = button(messages.drawStart, 'operator-draw');
  const drawStatus = element('p', 'operator-draw-status');
  drawStatus.setAttribute('role', 'status');
  const nextEffect = element('p', 'operator-next-effect');

  const reachButton = button(messages.reachReserve, 'operator-reach');
  const reachNote = element('p', 'operator-reach-note', messages.reachReserved);
  const reachCancel = button(messages.reachCancel);
  const reachRow = element('div', 'operator-reach-row');
  reachRow.append(reachButton, reachNote, reachCancel);

  const displayButton = button('');
  // The board page buttons of a paged pool (#64), beside the display button; the visibility
  // follows the display mode and the pool in `refresh`.
  const prevPageButton = button(messages.boardPrevPage);
  const nextPageButton = button(messages.boardNextPage);
  const newGameButton = button(messages.newGame);
  const undoButton = button(messages.undo);
  const gameActions = element('div', 'operator-game-actions');
  gameActions.append(displayButton, prevPageButton, nextPageButton, newGameButton, undoButton);

  // The scrolling recap (#117): this window owns whether it runs and sends the commands; the
  // displays own the scroll. Start/End and the order are the entry point; the playback controls
  // (pause, step, speed) show only while the recap runs.
  const recapToggleButton = button(messages.recapStart);
  const recapOrderSelect = select([
    { value: 'draw', text: messages.recapOrderDraw },
    { value: 'ascending', text: messages.recapOrderAscending },
  ]);
  const recapOrderField = labeled(messages.recapOrder, recapOrderSelect);
  const recapPauseButton = button(messages.recapPause);
  const recapPrevButton = button(messages.recapStepBack);
  const recapNextButton = button(messages.recapStepForward);
  const recapSpeedInput = element('input');
  recapSpeedInput.type = 'range';
  recapSpeedInput.min = '0.5';
  recapSpeedInput.max = '3';
  recapSpeedInput.step = '0.25';
  recapSpeedInput.value = '1';
  const recapSpeedField = labeled(messages.recapSpeed, recapSpeedInput);
  const recapPlayback = element('div', 'operator-recap-playback');
  recapPlayback.append(recapPauseButton, recapPrevButton, recapNextButton, recapSpeedField);
  recapPlayback.hidden = true;
  const recapRow = element('div', 'operator-recap-row');
  recapRow.append(recapToggleButton, recapOrderField, recapPlayback);

  const control = element('section', 'operator-control');
  control.append(drawButton, drawStatus, nextEffect, reachRow, gameActions, recapRow);

  // ---- Settings ----
  const settingsHeading = element('h2', '', messages.settingsHeading);
  // The pool of the game (#38): the number range and the column labels, locked once a number
  // has been drawn or a round runs, because the pool is then fixed for this game.
  const poolMinInput = element('input');
  poolMinInput.type = 'number';
  poolMinInput.min = '1';
  poolMinInput.step = '1';
  poolMinInput.inputMode = 'numeric';
  const poolMaxInput = element('input');
  poolMaxInput.type = 'number';
  poolMaxInput.min = '1';
  poolMaxInput.step = '1';
  poolMaxInput.inputMode = 'numeric';
  const columnLabelsCheckbox = checkbox();
  const poolLockedNote = element('p', 'notice operator-pool-locked', messages.settingsPoolLocked);
  poolLockedNote.hidden = true;
  const poolError = element('p', 'notice operator-pool-error');
  poolError.setAttribute('role', 'alert');
  poolError.hidden = true;
  // The range still in effect while a rejected pool edit waits for its second endpoint (#38).
  const poolEffective = element('p', 'notice operator-pool-effective');
  poolEffective.hidden = true;
  const effectModeSelect = select(
    (['fixed', 'random'] as const).map((mode) => ({
      value: mode,
      text: messages.effectMode[mode],
    })),
  );
  const fixedEffectSelect = select([]);
  /** The one-line description of the selected fixed effect; hidden while it has no text. */
  const effectDescription = element('p', 'operator-effect-description');
  effectDescription.hidden = true;
  const randomEffects = element('fieldset', 'operator-random-effects');
  randomEffects.append(element('legend', '', messages.settingsRandomEffects));
  /** The random-effect checkboxes, by effect, in the order shown. */
  const randomEffectBoxes = new Map<EffectId, HTMLInputElement>();
  const milestoneCheckbox = checkbox();
  const milestoneIntervalSelect = select(
    MILESTONE_INTERVALS.map((rounds) => ({
      value: String(rounds),
      text: messages.milestoneEvery(rounds),
    })),
  );
  const milestoneEffectSelect = select([]);
  const reachEffectSelect = select([]);
  const volumeInput = element('input');
  volumeInput.type = 'range';
  volumeInput.min = '0';
  volumeInput.max = '1';
  volumeInput.step = '0.05';
  const muteCheckbox = checkbox();
  const minSpinInput = element('input');
  minSpinInput.type = 'number';
  minSpinInput.min = '0';
  minSpinInput.step = '0.5';
  minSpinInput.inputMode = 'decimal';
  // The named board text size (#118): a larger size shows fewer numbers per page at a larger text.
  const boardTextSizeSelect = select(
    BOARD_TEXT_SIZES.map((size) => ({ value: size, text: messages.boardTextSize[size] })),
  );
  const resetSettingsButton = button(messages.settingsReset);
  const settingsActions = element('div', 'operator-settings-actions');
  settingsActions.append(resetSettingsButton);

  const settings = element('section', 'operator-settings');
  settings.id = 'operator-settings';
  settings.hidden = true;
  settings.append(
    settingsHeading,
    labeled(messages.settingsPoolMin, poolMinInput),
    labeled(messages.settingsPoolMax, poolMaxInput),
    labeled(messages.settingsColumnLabels, columnLabelsCheckbox, 'operator-field operator-check'),
    poolLockedNote,
    poolError,
    poolEffective,
    labeled(messages.settingsEffectMode, effectModeSelect),
    labeled(messages.settingsFixedEffect, fixedEffectSelect),
    effectDescription,
    randomEffects,
    labeled(messages.settingsMilestone, milestoneCheckbox, 'operator-field operator-check'),
    labeled(messages.settingsMilestoneInterval, milestoneIntervalSelect),
    labeled(messages.settingsMilestoneEffect, milestoneEffectSelect),
    labeled(messages.settingsReachEffect, reachEffectSelect),
    labeled(messages.settingsVolume, volumeInput),
    labeled(messages.settingsMute, muteCheckbox, 'operator-field operator-check'),
    labeled(messages.settingsMinSpin, minSpinInput),
    labeled(messages.settingsBoardTextSize, boardTextSizeSelect),
    settingsActions,
  );

  // ---- History ----
  const historyHeading = element('h2', '', messages.historyHeading);
  historyHeading.id = 'operator-history-heading';
  const table = element('table', 'operator-history');
  table.setAttribute('aria-labelledby', historyHeading.id);
  const headRow = element('tr');
  for (const key of ['round', 'number', 'effect', 'time'] as const) {
    const th = element('th', '', messages.historyColumns[key]);
    th.scope = 'col';
    headRow.append(th);
  }
  const thead = element('thead');
  thead.append(headRow);
  const tbody = element('tbody');
  table.append(thead, tbody);
  const historyEmpty = element('p', 'operator-history-empty', messages.historyEmpty);
  const history = element('section', 'operator-history-section');
  history.append(historyHeading, historyEmpty, table);

  // ---- Confirmations: new game, settings reset (#95), and undo (#33) ----
  const newGameDialog = confirmDialog(
    'operator-new-game-text',
    element('p', '', messages.newGameConfirm),
    messages.newGameConfirmYes,
    messages.cancel,
    () => startNewGame(),
  );
  const resetSettingsDialog = confirmDialog(
    'operator-reset-settings-text',
    element('p', '', messages.settingsResetConfirm),
    messages.settingsResetConfirmYes,
    messages.cancel,
    () => resetSettings(),
  );
  const undoQuestion = element('p');
  const undoDialog = confirmDialog(
    'operator-undo-text',
    undoQuestion,
    messages.undoConfirmYes,
    messages.cancel,
    () => undoDraw(),
  );
  const dialogOpen = () => newGameDialog.open || resetSettingsDialog.open || undoDialog.open;

  const main = element('main', 'operator-main');
  main.append(preview, control, settings, history);
  // The footer lists the keyboard shortcuts (#10).
  const footer = element('footer', 'operator-footer', messages.shortcutsHelp);
  root.replaceChildren(
    header,
    blocked,
    saveNotice,
    main,
    footer,
    newGameDialog,
    resetSettingsDialog,
    undoDialog,
  );

  // ---- State ----
  let lastMilestoneInterval: MilestoneInterval =
    gameState.settings.milestoneInterval ?? DEFAULT_MILESTONE_INTERVAL;

  /** Stores a new state: saves it, syncs it if asked, and updates the screen. */
  const commit = (next: GameState, sync: boolean) => {
    gameState = next;
    saveNotice.hidden = saveGame(services, next);
    // Before the sync, so the page that goes with the state is the one of this state (#64).
    syncBoardPage();
    if (sync) {
      syncState();
    }
    refresh();
  };

  const controller: DrawController = createSessionDrawController(services, {
    getState,
    setState: (next) => commit(next, true),
    send,
    // The projection window went away mid-spin, so no stop reaches the preview: end it there.
    interrupted: (round) => {
      previewLink.send({ type: 'effect-stop-request', payload: { round } });
    },
  });

  /** Whether the pool settings can change right now (#38): nothing drawn, and no round running. */
  const poolEditable = (): boolean =>
    gameState.history.length === 0 && controller.phase === 'waiting';

  const changeSettings = (changes: Partial<GameSettings>) => {
    try {
      const next = updateSettings(gameState, changes);
      // A pool edit changes the pool of the current game while it is editable (#38); once a
      // number is drawn the pool is fixed, and the settings only carry to the next game.
      const touchesPool = 'poolMin' in changes || 'poolMax' in changes || 'columnLabels' in changes;
      const withPool =
        touchesPool && poolEditable() ? changePool(next, poolFromSettings(next.settings)) : next;
      applySoundSettings(services.sound, withPool.settings);
      saveSettings(services, withPool.settings);
      commit(withPool, true);
    } catch {
      // An invalid value (for example an unreadable number) is not applied; show the state again.
      refresh();
    }
  };

  /**
   * Whether the pool controls hold a draft edit that has not been applied yet (#38): a rejected
   * edit keeps its draft values and applies automatically once both endpoints are valid, so the
   * refresh leaves the inputs and the notices alone until then.
   */
  let poolDraftPending = false;

  /**
   * Applies a pool edit from the settings inputs, or shows why it was rejected (#38). Returns
   * whether the inputs hold a range the game may draw from: a rejected draft keeps its values and
   * its notice, and the draw stays held until the draft becomes valid or the settings are reset
   * (#38 review).
   */
  const applyPoolEdit = (): boolean => {
    if (!poolEditable()) {
      return true;
    }
    const result = parsePoolEdit(
      poolMinInput.value,
      poolMaxInput.value,
      columnLabelsCheckbox.checked,
    );
    if (!result.ok) {
      // The draft stays on the inputs: a half-entered range applies automatically once both
      // endpoints are valid, and the notice names the reason and the range in effect (#38).
      poolDraftPending = true;
      poolError.textContent =
        result.reason === 'tooLarge'
          ? messages.settingsPoolTooLarge(MAX_POOL_SIZE)
          : result.reason === 'labels'
            ? messages.settingsPoolLabels
            : result.reason === 'endpointTooLarge'
              ? messages.settingsPoolEndpointTooLarge(MAX_POOL_ENDPOINT)
              : messages.settingsPoolInvalid;
      poolError.hidden = false;
      const pool = gameState.pool;
      poolEffective.textContent = messages.settingsPoolEffective(`${pool.min}–${pool.max}`);
      poolEffective.hidden = false;
      return false;
    }
    poolDraftPending = false;
    poolError.hidden = true;
    poolEffective.hidden = true;
    // An edit that changes nothing leaves the saved settings and the game as they are, so the
    // draw can commit the inputs without a save on every press (#38 review). The inputs show the
    // pool the game draws from, not the settings, and the two differ after a settings reset in a
    // locked game that was then undone: comparing with the settings would take that difference
    // for an edit and re-save the game's pool, losing the reset defaults for the next game
    // (#125 review).
    const pool = gameState.pool;
    if (
      result.poolMin !== pool.min ||
      result.poolMax !== pool.max ||
      result.columnLabels !== (pool.labels !== null)
    ) {
      changeSettings({
        poolMin: result.poolMin,
        poolMax: result.poolMax,
        columnLabels: result.columnLabels,
      });
    }
    return true;
  };

  /** Opens or closes the settings section, keeping the button's expanded state with it. */
  const setSettingsOpen = (open: boolean) => {
    settings.hidden = !open;
    settingsButton.setAttribute('aria-expanded', String(open));
  };

  // A click on Draw keeps the focus on a focused pool input, so its `change` event never runs:
  // the draw commits the inputs first, and a rejected draft holds the draw rather than drawing
  // from a range the operator is replacing (#38 review).
  const draw = () => {
    if (applyPoolEdit()) {
      controller.press();
    } else if (settings.hidden) {
      // The rejection notices live inside Settings, so a blocked draw would do nothing with no
      // visible reason: reopen Settings, where the operator sees the notice and can fix the
      // draft (#125 review).
      setSettingsOpen(true);
    }
  };

  const fillEffectSelect = (
    el: HTMLSelectElement,
    choices: readonly EffectId[],
    value: EffectId,
  ) => {
    el.replaceChildren(
      ...choices.map((id) => {
        const opt = element('option', '', messages.effectName(id));
        opt.value = id;
        return opt;
      }),
    );
    el.value = value;
  };

  const refreshSettings = () => {
    const s = gameState.settings;
    const choices = effectChoices(
      EFFECTS.map((effect) => effect.id),
      s,
    );
    effectModeSelect.value = s.effectMode;
    fillEffectSelect(fixedEffectSelect, choices, s.fixedEffect);
    fixedEffectSelect.disabled = s.effectMode !== 'fixed';
    // The description line follows the fixed-effect select, and hides while the effect has no text.
    const description = messages.effectDescription(s.fixedEffect);
    effectDescription.textContent = description;
    effectDescription.hidden = description === '';

    // Rebuild the checkboxes only when the available effects change, so toggling one with the
    // keyboard keeps its focus and Tab goes on from it.
    const shownIds = [...randomEffectBoxes.keys()];
    if (shownIds.length !== choices.length || shownIds.some((id, i) => id !== choices[i])) {
      const focusedId = shownIds.find((id) => randomEffectBoxes.get(id) === document.activeElement);
      const legend = randomEffects.querySelector('legend');
      randomEffects.replaceChildren(...(legend === null ? [] : [legend]));
      randomEffectBoxes.clear();
      for (const id of choices) {
        const box = checkbox();
        box.addEventListener('change', () => {
          const enabled = box.checked
            ? [...gameState.settings.enabledEffects, id]
            : gameState.settings.enabledEffects.filter((e) => e !== id);
          changeSettings({ enabledEffects: enabled });
        });
        randomEffectBoxes.set(id, box);
        randomEffects.append(
          labeled(messages.effectName(id), box, 'operator-field operator-check'),
        );
      }
      if (focusedId !== undefined) {
        randomEffectBoxes.get(focusedId)?.focus();
      }
    }
    for (const [id, box] of randomEffectBoxes) {
      box.checked = s.enabledEffects.includes(id);
      // Random mode needs at least one effect: the last one cannot be turned off.
      box.disabled = box.checked && s.enabledEffects.length === 1;
    }
    randomEffects.disabled = s.effectMode !== 'random';

    milestoneCheckbox.checked = s.milestoneInterval !== null;
    milestoneIntervalSelect.value = String(s.milestoneInterval ?? lastMilestoneInterval);
    milestoneIntervalSelect.disabled = s.milestoneInterval === null;
    fillEffectSelect(milestoneEffectSelect, choices, s.milestoneEffect);
    milestoneEffectSelect.disabled = s.milestoneInterval === null;
    fillEffectSelect(reachEffectSelect, choices, s.reachEffect);
    volumeInput.value = String(s.volume);
    muteCheckbox.checked = s.muted;
    boardTextSizeSelect.value = s.boardTextSize;
    if (document.activeElement !== minSpinInput) {
      minSpinInput.value = String(minSpinSeconds(s));
    }

    // The pool settings (#38): the range and the labels checkbox, locked once a number has been
    // drawn or a round runs, because the pool is fixed for this game then. While a rejected edit
    // waits for its second endpoint, the draft stays on the inputs and the notices stay visible
    // (#38): the edit applies automatically once both endpoints are valid.
    const editable = poolEditable();
    const keepDraft = poolDraftPending && editable;
    if (!keepDraft) {
      poolDraftPending = false;
      poolError.hidden = true;
      poolEffective.hidden = true;
      // The controls show the pool the game draws from, not the settings: a settings reset in a
      // locked game keeps this game's pool and carries the defaults to the next game, and the
      // locked controls must not misreport the active range (#38 review).
      const pool = gameState.pool;
      if (document.activeElement !== poolMinInput) {
        poolMinInput.value = String(pool.min);
      }
      if (document.activeElement !== poolMaxInput) {
        poolMaxInput.value = String(pool.max);
      }
      columnLabelsCheckbox.checked = pool.labels !== null;
    }
    poolMinInput.disabled = !editable;
    poolMaxInput.disabled = !editable;
    columnLabelsCheckbox.disabled = !editable;
    poolLockedNote.hidden = editable;
  };

  const refreshHistory = () => {
    const rows = historyRows(messages, gameState.history, (timestamp) =>
      new Date(timestamp).toLocaleTimeString(services.locale),
    );
    tbody.replaceChildren(
      ...rows.map((row) => {
        const tr = element('tr');
        tr.dataset.reason = row.reason;
        const roundCell = element('th', '', String(row.round));
        roundCell.scope = 'row';
        tr.append(
          roundCell,
          element('td', '', row.number),
          element('td', '', row.effect),
          element('td', '', row.time),
        );
        return tr;
      }),
    );
    historyEmpty.hidden = rows.length > 0;
    table.hidden = rows.length === 0;
  };

  /** Whether there is a finished draw to take back: a running round has to end first. */
  const canUndo = () => controller.phase === 'waiting' && gameState.history.length > 0;

  function refresh(): void {
    const phase = controller.phase;
    drawButton.textContent = phase === 'waiting' ? messages.drawStart : messages.drawStop;
    drawButton.dataset.phase = phase;
    drawButton.disabled = phase === 'revealing' || (phase === 'waiting' && !controller.canDraw);
    drawStatus.textContent = drawStatusText(messages, phase, controller.canDraw);
    nextEffect.textContent = nextEffectText(messages, gameState);
    nextEffect.hidden = !controller.canDraw;

    refreshReachRow();

    displayButton.textContent =
      gameState.displayMode === 'board' ? messages.showEffect : messages.showBoard;
    // The page buttons show only for a paged pool in the board display mode (#64), at the current
    // board text size (#118).
    const boardTextSize = gameState.settings.boardTextSize;
    const pagedBoard =
      gameState.displayMode === 'board' &&
      countBoardPages(gameState.pool, pageGridFor(gameState.pool, boardTextSize), boardTextSize) >
        1;
    prevPageButton.hidden = !pagedBoard;
    nextPageButton.hidden = !pagedBoard;
    newGameButton.disabled = phase !== 'waiting';
    undoButton.disabled = !canUndo();
    singleButton.disabled = phase !== 'waiting';

    // The recap controls (#117): Start/End toggles, the order is a start-time choice, and the
    // playback controls show only while the recap runs, stepping only while it is paused.
    recapToggleButton.textContent = recapActive ? messages.recapStop : messages.recapStart;
    recapToggleButton.disabled = phase !== 'waiting' || gameState.history.length === 0;
    recapOrderSelect.disabled = recapActive;
    recapPlayback.hidden = !recapActive;
    recapPauseButton.textContent = recapPaused ? messages.recapResume : messages.recapPause;
    recapPrevButton.disabled = !recapPaused;
    recapNextButton.disabled = !recapPaused;

    refreshSettings();
    refreshHistory();
  }

  // ---- Events ----
  const showStatus = (value: ConnectionStatus) => {
    status.dataset.status = value;
    status.textContent =
      value === 'connected' ? messages.projectionConnected : messages.projectionNotConnected;
  };
  showStatus(link.status);
  link.onStatusChange(showStatus);
  bindProjectionHidden(link, hiddenNotice);
  // The projection window settles a round, except one whose stop only the preview received.
  bindDrawToLink(controller, link, { settles: drawSender.projectionSettles });
  // A preview that loads mid-spin needs the running round too. It settles a round only when it
  // alone received the stop.
  bindDrawToLink(controller, previewLink, { settles: drawSender.previewSettles });
  // A projection view that loads or reloads gets the operator's board page before its state
  // arrives: the link emits `hello` to its listeners before it answers with the `state-sync` (#64).
  link.onMessage((message) => {
    if (message.type === 'hello') {
      sendBoardPage(link);
      resendRecap(link);
    }
  });
  previewLink.onMessage((message) => {
    if (message.type === 'hello') {
      sendBoardPage(previewLink);
      resendRecap(previewLink);
    }
  });
  // A round that just settled may have changed the latest settled number (a draw landed or was
  // interrupted): sync the page control and send its page before the screen refreshes (#64).
  let lastPhase = controller.phase;
  controller.onChange(() => {
    // A draw start ends the recap and returns to the previous display (#117). The displays also end
    // it on the effect they begin; this keeps the operator's controls in step.
    if (controller.phase !== 'waiting' && recapActive) {
      endRecap();
    }
    if (controller.phase === 'waiting' && lastPhase !== 'waiting') {
      syncBoardPage();
      sendBoardPageEverywhere();
    }
    lastPhase = controller.phase;
    refresh();
  });

  openButton.addEventListener('click', () => {
    openProjectionWindow(link, blocked);
  });
  settingsButton.addEventListener('click', () => setSettingsOpen(settings.hidden === true));
  drawButton.addEventListener('click', draw);

  const setReach = (reserved: boolean) => commit(setReachReserved(gameState, reserved), true);
  // The row's own wiring, including which activations hand focus to the reserve button (reachRow.ts).
  const refreshReachRow = bindReachRow(
    { reserve: reachButton, note: reachNote, cancel: reachCancel },
    { isReserved: () => gameState.reachReserved, setReserved: setReach },
  );

  /** Toggles the projection between the effect view and the board view. */
  const toggleDisplayMode = () => {
    const mode: DisplayMode = gameState.displayMode === 'board' ? 'effect' : 'board';
    commit(setDisplayMode(gameState, mode), false);
    send({ type: 'display-mode', payload: { mode } });
  };
  displayButton.addEventListener('click', toggleDisplayMode);

  // The page buttons step the pinned page (#64). The send goes to both displays, so the preview
  // and the projection window show the same page as this window.
  const stepBoardPage = (delta: number) => {
    if (boardPage.step(delta) !== null) {
      sendBoardPageEverywhere();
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
    refresh();
  });
  recapPauseButton.addEventListener('click', () => {
    recapPaused = !recapPaused;
    sendRecap({ action: recapPaused ? 'pause' : 'resume' });
    refresh();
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

  effectModeSelect.addEventListener('change', () => {
    changeSettings({ effectMode: effectModeSelect.value as GameSettings['effectMode'] });
  });
  fixedEffectSelect.addEventListener('change', () => {
    changeSettings({ fixedEffect: fixedEffectSelect.value });
  });
  milestoneCheckbox.addEventListener('change', () => {
    changeSettings({ milestoneInterval: milestoneCheckbox.checked ? lastMilestoneInterval : null });
  });
  milestoneIntervalSelect.addEventListener('change', () => {
    const interval = Number(milestoneIntervalSelect.value) as MilestoneInterval;
    lastMilestoneInterval = interval;
    changeSettings({ milestoneInterval: interval });
  });
  milestoneEffectSelect.addEventListener('change', () => {
    changeSettings({ milestoneEffect: milestoneEffectSelect.value });
  });
  reachEffectSelect.addEventListener('change', () => {
    changeSettings({ reachEffect: reachEffectSelect.value });
  });
  volumeInput.addEventListener('input', () => {
    changeSettings({ volume: Number(volumeInput.value) });
  });
  muteCheckbox.addEventListener('change', () => {
    changeSettings({ muted: muteCheckbox.checked });
  });
  minSpinInput.addEventListener('change', () => {
    const ms = parseMinSpinSeconds(minSpinInput.value);
    if (ms === null) {
      minSpinInput.value = String(minSpinSeconds(gameState.settings));
      return;
    }
    changeSettings({ minSpinMs: ms });
  });
  // The pool settings apply as one edit (#38): any of the three controls revalidates the whole
  // range, and it applies automatically once both endpoints are valid. A rejection keeps the
  // draft values and shows the reason with the range in effect (#38).
  poolMinInput.addEventListener('change', applyPoolEdit);
  poolMaxInput.addEventListener('change', applyPoolEdit);
  columnLabelsCheckbox.addEventListener('change', applyPoolEdit);
  boardTextSizeSelect.addEventListener('change', () => {
    changeSettings({ boardTextSize: boardTextSizeSelect.value as BoardTextSize });
  });

  const resetSettings = () => {
    lastMilestoneInterval = DEFAULT_MILESTONE_INTERVAL;
    // The reset replaces a pending pool draft with the defaults (#38).
    poolDraftPending = false;
    changeSettings(DEFAULT_SETTINGS);
    // Closing the dialog can give the focus back to this input, which `refresh` then leaves alone.
    minSpinInput.value = String(minSpinSeconds(gameState.settings));
    // Closing the dialog also gives the focus back to a focused pool input, which
    // `refreshSettings` then leaves alone: refill both inputs from the pool the game draws from,
    // so a draft such as a lowest number of 0 does not survive the reset and reject the next
    // draw (#125 review).
    const pool = gameState.pool;
    poolMinInput.value = String(pool.min);
    poolMaxInput.value = String(pool.max);
  };
  resetSettingsButton.addEventListener('click', () => resetSettingsDialog.showModal());

  const startNewGame = () => {
    // A new game keeps the settings, and with them the pool settings: it draws from the
    // configured range (#38). Its save replaces the old game in place: clearing first would
    // lose the only copy of the settings if that save then fails (#95).
    const next = createGameState({ settings: gameState.settings });
    // A new game replaces the pool, so a pending pool draft is dropped with it, and the
    // refresh hides its notices with it (#38 decision).
    poolDraftPending = false;
    controller.reset();
    // The recap has nothing left to show in a new game (#117).
    if (recapActive) {
      endRecap();
    }
    // The state sync alone cannot lift the board page pin here: a new game over an undrawn one
    // keeps the latest `null`, which the control reads as unchanged (#64 review). Lift it explicitly.
    boardPage.newGame();
    commit(next, true);
    // Closing the dialog can give the focus back to a focused pool input, which
    // `refreshSettings` then leaves alone: refill both inputs and the labels checkbox from the
    // new game's pool, as the settings reset does (#38 decision).
    const pool = next.pool;
    poolMinInput.value = String(pool.min);
    poolMaxInput.value = String(pool.max);
    columnLabelsCheckbox.checked = pool.labels !== null;
  };
  newGameButton.addEventListener('click', () => {
    // The click keeps the focus on a focused pool input, so its `change` event never runs: a
    // valid typed edit is committed here, like the draw does. A rejected draft does not block
    // the dialog: the new game drops it once confirmed, and cancelling keeps it (#38 decision).
    applyPoolEdit();
    newGameDialog.showModal();
  });

  const undoDraw = () => {
    if (!canUndo()) {
      return;
    }
    const next = undoLastDraw(gameState);
    // The recap has nothing left to show once the undo empties the history: the displays end it on
    // the empty state sync, so end the operator's recap with them and keep the controls in step
    // (#117 review). With draws still in the history the recap simply rebuilds its list.
    if (recapActive && next.history.length === 0) {
      endRecap();
    }
    // The draw engine still counts the number as drawn: the next draw creates one from the
    // shortened history. The state sync alone takes the number off the projection (#33).
    controller.reset();
    commit(next, true);
  };
  undoButton.addEventListener('click', () => {
    const last = gameState.history.at(-1);
    if (last === undefined || !canUndo()) {
      return;
    }
    undoQuestion.textContent = messages.undoConfirm(last.round, drawnNumberText(last));
    undoDialog.showModal();
  });

  // ---- Keyboard shortcuts (#10) ----
  // One handler set serves the keys of this window and the shortcut keys the projection window
  // forwards: the operator window stays the single source of truth and applies both the same way.
  const handleShortcut = createShortcutHandlers({
    draw,
    reach: () => setReach(!gameState.reachReserved),
    display: () => toggleDisplayMode(),
    mute: () => changeSettings({ muted: !gameState.settings.muted }),
    // No fullscreen handler: fullscreen needs a gesture in the window that becomes fullscreen,
    // and this window is not it (the projection window handles F itself, see projectionView.ts).
  });
  const onKeyDown = (event: KeyboardEvent) => {
    // A confirmation is modal: its buttons take the keys until it closes.
    if (dialogOpen()) {
      return;
    }
    const action = shortcutFromEvent(event);
    if (action === null) {
      return;
    }
    if (action === 'draw') {
      // Space would scroll the page; the draw shortcut draws instead.
      event.preventDefault();
    }
    handleShortcut(action);
  };
  window.addEventListener('keydown', onKeyDown);

  // The shortcut keys pressed in the projection window arrive as `shortcut` messages (#10). They
  // are held back while a confirmation is open, like the keys of this window. The link
  // drops the listener when it is disposed (switching to single-screen mode).
  link.onMessage((message) => {
    if (message.type !== 'shortcut' || dialogOpen()) {
      return;
    }
    handleShortcut(message.payload.action);
  });

  // A mouse click must not leave focus on a button: Space would press that button again instead
  // of drawing (#10). Focus from Tab is untouched, so a button focused with Tab still activates
  // with Space.
  const onMouseDown = (event: MouseEvent) => {
    if (event.target instanceof Element && event.target.closest('button')) {
      event.preventDefault();
    }
  };
  document.addEventListener('mousedown', onMouseDown);

  singleButton.addEventListener('click', () => {
    if (controller.phase !== 'waiting') {
      return;
    }
    // The click keeps the focus on a focused pool input, so its `change` event never runs: the
    // switch commits the inputs first, like the draw does. The switch disposes this window with
    // its notices and all, so a rejected draft holds the transition rather than discarding the
    // edit or letting it slip past the draw guard, and Settings reopens so the notice is not
    // hidden with the old view (#125 review).
    if (!applyPoolEdit()) {
      if (settings.hidden) {
        setSettingsOpen(true);
      }
      return;
    }
    // The projection window survives the switch and keeps showing what it was sent: end a running
    // recap before the links go, so it does not scroll on behind the single-screen toolbar, whose
    // Start recap button would then show a recap that is not running here.
    if (recapActive) {
      endRecap();
    }
    controller.dispose();
    link.dispose();
    previewLink.dispose();
    previewResize.disconnect();
    window.removeEventListener('keydown', onKeyDown);
    document.removeEventListener('mousedown', onMouseDown);
    root.classList.remove('operator');
    root.replaceChildren();
    // The page control carries over with the game, so a pinned page survives the switch (#64).
    mountSingleView(root, messages, services, gameState, { boardPage });
  });

  applySoundSettings(services.sound, gameState.settings);
  // The page control starts from this window's settled state (#64).
  syncBoardPage();
  previewLink.open();
  if (existingLink !== undefined) {
    // The projection window may already show another state (for example after single-screen mode).
    sendBoardPage(link);
    link.syncState();
  }
  if (openProjectionOnMount) {
    // #77: the startup screen promises the projection window opens next. Open it here, still
    // inside the start gesture; the window gets its state from its own `hello`.
    openProjectionWindow(link, blocked);
  }
  refresh();
}
