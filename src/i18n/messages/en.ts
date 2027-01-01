import type { BoardTextSize, DisplayMode, DrawReason, EffectId, EffectMode } from '../../core';

/**
 * Every user-facing string in the UI. English is the reference dictionary: other locales are typed
 * as `Messages`, so a missing or extra key is a type error.
 * Strings that embed values are functions, so each language controls word order.
 */
export interface Messages {
  appName: string;
  numberRange: (min: number, max: number) => string;
  /** The operator window's button that opens (or focuses) the projection window. */
  openProjection: string;
  projectionConnected: string;
  projectionNotConnected: string;
  /** Shown in the operator window while the projection window is hidden: its throttled timers slow the effects down. */
  projectionHidden: string;
  /** Shown when the browser blocks the projection window from opening. */
  projectionBlocked: string;
  /** The projection window's title, to tell it apart from the operator window. */
  projectionWindowTitle: string;
  /** Shown in the projection window before the first number is drawn. */
  projectionWaiting: string;
  /** Shown in the projection window when it was not opened from the operator window. */
  projectionNoOperator: string;
  /** Shown in the projection window, to the audience too, after the operator window was closed. */
  projectionOperatorClosed: string;
  /** The projection window's indicator of the display mode the operator selected. */
  projectionDisplayMode: Record<DisplayMode, string>;
  /** The projection window's round and remaining count, such as "Round 23 · 52 left". */
  projectionStatus: (round: number, remaining: number) => string;
  /** The heading of the projection window's list of the last drawn numbers. */
  projectionRecentHeading: string;
  /** The accessible name of the column badge beside the current number, such as "Column G". */
  projectionColumnLabel: (label: string) => string;
  /** The accessible name of the number board, which lists every number of the pool. */
  boardHeading: string;
  /** Read after a number on the board that is drawn, or that is the latest draw. */
  boardCellState: Record<'drawn' | 'latest', string>;
  /** The page indicator on a paged full-screen board, such as "Page 2 of 7" (#64). */
  boardPageIndicator: (page: number, count: number) => string;
  /** The button, in the operator window and the single-screen toolbar, that steps to the previous board page (#64). */
  boardPrevPage: string;
  /** The button, in the operator window and the single-screen toolbar, that steps to the next board page (#64). */
  boardNextPage: string;
  /** The accessible name of the scrolling recap, which lists the drawn numbers (#117). */
  recapHeading: string;
  /** The button that starts the scrolling recap (#117). */
  recapStart: string;
  /** The button that ends the scrolling recap (#117). */
  recapStop: string;
  /** The button that pauses the scrolling recap (#117). */
  recapPause: string;
  /** The button that resumes the scrolling recap (#117). */
  recapResume: string;
  /** The button that steps the paused recap back one number (#117). */
  recapStepBack: string;
  /** The button that steps the paused recap forward one number (#117). */
  recapStepForward: string;
  /** The label of the recap scroll speed slider (#117). */
  recapSpeed: string;
  /** The label of the recap list order control (#117). */
  recapOrder: string;
  /** The recap order that lists the numbers in the order they were drawn (#117). */
  recapOrderDraw: string;
  /** The recap order that lists the numbers from smallest to largest (#117). */
  recapOrderAscending: string;
  /** The button, in the operator window and the single-screen toolbar, that switches the screen to the number board. */
  showBoard: string;
  /** The button, in the operator window and the single-screen toolbar, that switches the screen back to the draw effect. */
  showEffect: string;
  /** The single-screen mode's title, to tell it apart from the other views. */
  singleWindowTitle: string;
  /** The single-screen toolbar's button that draws the next number. */
  singleDraw: string;
  /** The single-screen toolbar's button that leaves single-screen mode for two windows. */
  singleBackToTwoScreens: string;
  /** The single-screen toolbar's badge, shown while the game is muted (#10). */
  singleMuted: string;
  /** The single-screen toolbar's badge, shown while the last game save failed (#97). */
  singleSaveFailed: string;
  /** The accessible name of a draw effect's waiting animation, while the number is not shown yet. */
  effectDrawing: string;
  /** The Countdown effect's waiting text, pulsing while the draw waits (#25). */
  effectCountdownReady: string;
  /** The startup screen's note that the app needs no network. */
  startupOffline: string;
  /**
   * The startup screen's line of the saved game's progress: rounds drawn, the last drawn number
   * (or none yet), and when the game was saved.
   */
  startupProgress: (rounds: number, lastNumber: number | null, savedAt: string) => string;
  /** The startup screen's button that continues the saved game. */
  startupResume: string;
  /** The startup screen's button that discards the saved game and starts a new one. */
  startupStartNew: string;
  /** The startup screen's button that starts a new game when none is saved. */
  startupStart: string;
  /** The startup screen's button that starts in single-screen mode. */
  startupStartSingle: string;
  /** The startup screen's note about the projection window that opens next. */
  startupProjectionHint: string;
  /**
   * Shown when the saved game could not be read and cannot be resumed. The store keeps the data in
   * place when the backup or the removal fails, so the wording must not claim it was discarded.
   */
  startupResetNotice: string;
  /** Shown beside the reset notice when a copy of the unreadable data was kept. */
  startupResetBackedUp: string;
  /** Shown when "Start new" could not discard the saved game; the choice can be retried. */
  startupClearFailed: string;
  /** Shown in the projection window in place of the number while a draw is running. */
  projectionDrawing: string;
  /** The accessible name of the operator screen's small mirror of the projection window. */
  operatorPreview: string;
  /** The operator screen's button that switches this window to single-screen mode. */
  operatorSingleScreen: string;
  /** The operator screen's button that shows or hides the settings. */
  operatorSettings: string;
  /** The operator screen footer's line listing the keyboard shortcuts. */
  shortcutsHelp: string;
  /** The draw button while waiting: starts the draw. */
  drawStart: string;
  /** The draw button while spinning: asks the effect to stop. */
  drawStop: string;
  /** The draw status: waiting for the operator, spinning, or revealing the number. */
  drawPhase: Record<'waiting' | 'spinning' | 'revealing', string>;
  /** Shown in place of the status when every number has been drawn. */
  drawFinished: string;
  /** The next round's effect, such as "Next (round 24): Random". */
  nextEffect: (round: number, effect: string) => string;
  /** The next effect when random mode will pick among several effects. */
  effectRandom: string;
  /** The display name of an effect. Unknown ids are shown as they are. */
  effectName: (id: EffectId) => string;
  /**
   * A short description of an effect, shown under the effect settings (#25). An empty string means
   * the effect has nothing to say and the UI hides the line.
   */
  effectDescription: (id: EffectId) => string;
  /** Why a draw used its effect, as shown in the history. */
  drawReason: Record<DrawReason, string>;
  /** The button that reserves the reach effect for the next round. */
  reachReserve: string;
  /** Shown while the reach effect is reserved. */
  reachReserved: string;
  /** The button that cancels the reach reservation. */
  reachCancel: string;
  /** The heading of the settings. */
  settingsHeading: string;
  /** The label of the lowest number of the pool (#38). */
  settingsPoolMin: string;
  /** The label of the highest number of the pool (#38). */
  settingsPoolMax: string;
  /** The checkbox that shows the `B I N G O` column labels (#38). */
  settingsColumnLabels: string;
  /** The note beside the locked pool settings: the range is fixed once a number is drawn (#38). */
  settingsPoolLocked: string;
  /** Shown when the pool inputs are not whole numbers, or the highest is not above the lowest (#38). */
  settingsPoolInvalid: string;
  /** Shown when the pool holds more than the engine's limit, with the limit (#38). */
  settingsPoolTooLarge: (limit: number) => string;
  /** Shown when a labeled pool does not split into equal columns (#38). */
  settingsPoolLabels: string;
  /** Shown when an endpoint is above the largest supported number (#38). */
  settingsPoolEndpointTooLarge: (limit: number) => string;
  /** Shown with a rejection reason: the range still in effect while the draft is not applied (#38). */
  settingsPoolEffective: (range: string) => string;
  /** The label of the effect mode choice. */
  settingsEffectMode: string;
  /** The effect modes. */
  effectMode: Record<EffectMode, string>;
  /** The label of the effect used in fixed mode. */
  settingsFixedEffect: string;
  /** The label of the group of effects random mode picks from. */
  settingsRandomEffects: string;
  /** The checkbox that turns the milestone effect on. */
  settingsMilestone: string;
  /** The label of the milestone interval choice. */
  settingsMilestoneInterval: string;
  /** A milestone interval, such as "Every 10 rounds". */
  milestoneEvery: (rounds: number) => string;
  /** The label of the milestone effect choice. */
  settingsMilestoneEffect: string;
  /** The label of the reach effect choice. */
  settingsReachEffect: string;
  /** The label of the volume slider. */
  settingsVolume: string;
  /** The mute checkbox. */
  settingsMute: string;
  /** The label of the minimum spin time, in seconds. */
  settingsMinSpin: string;
  /** The label of the board text size choice (#118). */
  settingsBoardTextSize: string;
  /** The named board text sizes (#118). */
  boardTextSize: Record<BoardTextSize, string>;
  /** The button that resets every setting to its default. */
  settingsReset: string;
  /** The confirmation question before the settings are reset. */
  settingsResetConfirm: string;
  /** The confirmation button that resets the settings. */
  settingsResetConfirmYes: string;
  /** The heading of the draw history. */
  historyHeading: string;
  /** The column headings of the draw history. */
  historyColumns: Record<'round' | 'number' | 'effect' | 'time', string>;
  /** Shown in the history before the first draw. */
  historyEmpty: string;
  /** The button that starts a new game, after a confirmation. */
  newGame: string;
  /** The confirmation question before a new game. */
  newGameConfirm: string;
  /** The confirmation button that starts the new game. */
  newGameConfirmYes: string;
  /** The button that closes a dialog without doing anything. */
  cancel: string;
  /** The button that takes back the last draw, after a confirmation. */
  undo: string;
  /** The confirmation question before an undo, with the round and number, such as "G 47". */
  undoConfirm: (round: number, number: string) => string;
  /** The confirmation button that takes back the last draw. */
  undoConfirmYes: string;
  /** Shown when the game could not be saved. */
  saveFailed: string;
}

/** Display names of the known effects, by id. */
const EFFECT_NAMES_EN: Readonly<Record<string, string>> = {
  simple: 'Simple',
  slot: 'Slot',
  'lottery-drum': 'Lottery drum',
  card: 'Card flip',
  roulette: 'Roulette',
  shuffle: 'Number shuffle',
  'split-flap': 'Split-flap display',
  kusudama: 'Kusudama',
  countdown: 'Countdown',
  fireworks: 'Fireworks',
};

/** Short descriptions of the known effects, by id, for the settings. Unlisted effects have none. */
const EFFECT_DESCRIPTIONS_EN: Readonly<Record<string, string>> = {
  countdown: 'The result appears about 3 seconds after you stop the draw.',
};

export const en: Messages = {
  appName: 'BingoStage',
  numberRange: (min, max) => `Numbers ${min}–${max}`,
  openProjection: 'Open projection window',
  projectionConnected: 'Projection connected',
  projectionNotConnected: 'Not connected',
  projectionHidden: 'Projection window hidden',
  projectionBlocked:
    'The browser blocked the projection window. Allow pop-ups for this site, then try again.',
  projectionWindowTitle: 'BingoStage – Projection',
  projectionWaiting: 'Waiting for the first draw',
  projectionNoOperator: 'Open this window from the operator window.',
  projectionOperatorClosed: 'Not connected. Close this window and use the new projection window.',
  projectionDisplayMode: { effect: 'Display: Draw effect', board: 'Display: Number board' },
  projectionStatus: (round, remaining) => `Round ${round} · ${remaining} left`,
  projectionRecentHeading: 'Recent numbers',
  projectionColumnLabel: (label) => `Column ${label}`,
  boardHeading: 'Number board',
  boardCellState: { drawn: 'drawn', latest: 'latest' },
  boardPageIndicator: (page, count) => `Page ${page} of ${count}`,
  boardPrevPage: 'Previous page',
  boardNextPage: 'Next page',
  recapHeading: 'Recap of drawn numbers',
  recapStart: 'Start recap',
  recapStop: 'End recap',
  recapPause: 'Pause recap',
  recapResume: 'Resume recap',
  recapStepBack: 'Step back',
  recapStepForward: 'Step forward',
  recapSpeed: 'Speed',
  recapOrder: 'Order',
  recapOrderDraw: 'Draw order',
  recapOrderAscending: 'Ascending',
  showBoard: 'Show number board',
  showEffect: 'Show draw effect',
  singleWindowTitle: 'BingoStage – Single screen',
  singleDraw: 'Draw',
  singleBackToTwoScreens: 'Back to two screens',
  singleMuted: 'Muted',
  singleSaveFailed: 'Save failed',
  effectDrawing: 'Drawing…',
  effectCountdownReady: 'READY?',
  startupOffline: 'Works offline',
  startupProgress: (rounds, lastNumber, savedAt) =>
    rounds === 0
      ? `No numbers drawn yet · saved ${savedAt}`
      : `Round ${rounds} · last number ${lastNumber} · saved ${savedAt}`,
  startupResume: 'Resume',
  startupStartNew: 'Start new',
  startupStart: 'Start',
  startupStartSingle: 'Start in single-screen mode',
  startupProjectionHint:
    'The projection window opens next. Move it to the projector and press F to make it fullscreen.',
  startupResetNotice: 'The saved game could not be read. You can start a new game.',
  startupResetBackedUp: 'A copy of the data was kept.',
  startupClearFailed: 'The saved game could not be removed. Please try again.',
  projectionDrawing: 'Drawing…',
  operatorPreview: 'Projection preview',
  operatorSingleScreen: 'Single-screen mode',
  operatorSettings: 'Settings',
  shortcutsHelp:
    'Shortcuts: Space draw or stop · R reserve reach · B number board · M mute · F fullscreen (projection window)',
  drawStart: 'Draw',
  drawStop: 'Stop',
  drawPhase: { waiting: 'Waiting', spinning: 'Spinning', revealing: 'Revealing' },
  drawFinished: 'Every number has been drawn',
  nextEffect: (round, effect) => `Next (round ${round}): ${effect}`,
  effectRandom: 'Random',
  effectName: (id) => EFFECT_NAMES_EN[id] ?? id,
  effectDescription: (id) => EFFECT_DESCRIPTIONS_EN[id] ?? '',
  drawReason: { normal: 'Normal', milestone: 'Milestone', reach: 'Reach' },
  reachReserve: 'Reserve reach effect',
  reachReserved: 'Reach effect reserved for the next round',
  reachCancel: 'Cancel reach effect',
  settingsHeading: 'Settings',
  settingsPoolMin: 'Lowest number',
  settingsPoolMax: 'Highest number',
  settingsColumnLabels: 'Show B I N G O column labels',
  settingsPoolLocked:
    'The number range is fixed once a number has been drawn. Start a new game to change it.',
  settingsPoolInvalid: 'Enter whole numbers of 1 or more, with the highest above the lowest.',
  settingsPoolTooLarge: (limit) => `The pool can hold at most ${limit} numbers.`,
  settingsPoolLabels: 'With column labels on, the numbers must split into five equal columns.',
  settingsPoolEndpointTooLarge: (limit) =>
    `The lowest and highest numbers must be at most ${limit}.`,
  settingsPoolEffective: (range) => `The range in effect is ${range}.`,
  settingsEffectMode: 'Effect mode',
  effectMode: { fixed: 'Fixed', random: 'Random' },
  settingsFixedEffect: 'Effect',
  settingsRandomEffects: 'Effects to pick at random',
  settingsMilestone: 'Use a milestone effect',
  settingsMilestoneInterval: 'Milestone interval',
  milestoneEvery: (rounds) => `Every ${rounds} rounds`,
  settingsMilestoneEffect: 'Milestone effect',
  settingsReachEffect: 'Reach effect',
  settingsVolume: 'Volume',
  settingsMute: 'Mute',
  settingsMinSpin: 'Minimum spin time (seconds)',
  settingsBoardTextSize: 'Board text size',
  boardTextSize: { standard: 'Standard', large: 'Large' },
  settingsReset: 'Reset settings to defaults',
  settingsResetConfirm: 'Reset every setting to its default? The numbers drawn so far are kept.',
  settingsResetConfirmYes: 'Reset settings',
  historyHeading: 'History',
  historyColumns: { round: 'Round', number: 'Number', effect: 'Effect', time: 'Time' },
  historyEmpty: 'No numbers drawn yet',
  newGame: 'Start new game',
  newGameConfirm: 'Start a new game? The numbers drawn in this game will be cleared.',
  newGameConfirmYes: 'Start new game',
  cancel: 'Cancel',
  undo: 'Undo',
  undoConfirm: (round, number) =>
    `Undo the last draw (round ${round}: ${number})? The number can then be drawn again.`,
  undoConfirmYes: 'Undo the draw',
  saveFailed: 'The game could not be saved. You can go on, but it cannot be resumed after closing.',
};
