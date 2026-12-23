import type { DisplayMode } from '../../core';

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
  /** Shown when the browser blocks the projection window from opening. */
  projectionBlocked: string;
  /** The projection window's title, to tell it apart from the operator window. */
  projectionWindowTitle: string;
  /** Shown in the projection window before the first number is drawn. */
  projectionWaiting: string;
  /** Shown in the projection window when it was not opened from the operator window. */
  projectionNoOperator: string;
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
  /** The operator window's button that switches the projection window to the number board. */
  showBoard: string;
  /** The operator window's button that switches the projection window back to the draw effect. */
  showEffect: string;
  /** The single-screen mode's title, to tell it apart from the other views. */
  singleWindowTitle: string;
  /** The single-screen toolbar's button that draws the next number. */
  singleDraw: string;
  /** The single-screen toolbar's button that leaves single-screen mode for two windows. */
  singleBackToTwoScreens: string;
  /** The accessible name of a draw effect's waiting animation, while the number is not shown yet. */
  effectDrawing: string;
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
}

export const en: Messages = {
  appName: 'BingoStage',
  numberRange: (min, max) => `Numbers ${min}–${max}`,
  openProjection: 'Open projection window',
  projectionConnected: 'Projection connected',
  projectionNotConnected: 'Not connected',
  projectionBlocked:
    'The browser blocked the projection window. Allow pop-ups for this site, then try again.',
  projectionWindowTitle: 'BingoStage – Projection',
  projectionWaiting: 'Waiting for the first draw',
  projectionNoOperator: 'Open this window from the operator window.',
  projectionDisplayMode: { effect: 'Display: Draw effect', board: 'Display: Number board' },
  projectionStatus: (round, remaining) => `Round ${round} · ${remaining} left`,
  projectionRecentHeading: 'Recent numbers',
  projectionColumnLabel: (label) => `Column ${label}`,
  boardHeading: 'Number board',
  boardCellState: { drawn: 'drawn', latest: 'latest' },
  showBoard: 'Show number board',
  showEffect: 'Show draw effect',
  singleWindowTitle: 'BingoStage – Single screen',
  singleDraw: 'Draw',
  singleBackToTwoScreens: 'Back to two screens',
  effectDrawing: 'Drawing…',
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
};
