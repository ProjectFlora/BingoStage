/**
 * The startup screen's decisions, as pure functions over the game store's {@link LoadResult}:
 * what the screen shows about a saved game, and what a button choice means for the session that
 * starts. The DOM builder and the browser wiring live in `startupView.ts`.
 */
import {
  createGameState,
  type GameResetReason,
  type GameState,
  type LoadResult,
  type SettingsLoadResult,
} from '../core';

/** What the screen shows about a saved game that can be resumed. */
export interface SavedGameProgress {
  /** How many rounds the saved game has drawn. */
  readonly rounds: number;
  /** The last drawn number, or `null` when the game has no draws yet. */
  readonly lastNumber: number | null;
  /** When the game was saved, in milliseconds since the Unix epoch. */
  readonly savedAt: number;
}

/** What the screen shows about saved data that could not be read and was discarded. */
export interface ResetReport {
  readonly reason: GameResetReason;
  /** Whether a copy of the unreadable data was kept under the backup key. */
  readonly backedUp: boolean;
}

/** What the startup screen shows: at most one of the two, and both may be absent. */
export interface StartupContent {
  readonly saved: SavedGameProgress | null;
  readonly reset: ResetReport | null;
}

/** A startup screen button, and what starting with it means. */
export type StartupChoice =
  /** Continue the saved game in two-window mode. Only shown when a game is saved. */
  | 'resume'
  /** Discard the saved game and start a new one in two-window mode. Only shown when saved. */
  | 'new'
  /** Start in two-window mode: the saved game when there is one, a new game otherwise. */
  | 'two-window'
  /** Start in single-screen mode: the saved game when there is one, a new game otherwise. */
  | 'single';

/** The session a startup choice leads to. */
export interface StartupDecision {
  readonly mode: 'two-window' | 'single';
  /** The state to continue with, or `null` to start a new game. */
  readonly state: GameState | null;
  /** Whether the saved game must be removed from storage before the session starts. */
  readonly cleared: boolean;
}

/**
 * Reads a load result into what the startup screen shows. `empty` and `unavailable` show nothing:
 * with no saved game to offer, the screen is just the start buttons. A `reset` shows the notice
 * about the discarded data, with or without the backup note.
 */
export function startupContent(load: LoadResult): StartupContent {
  switch (load.status) {
    case 'loaded': {
      const { history } = load.state;
      const last = history[history.length - 1];
      return {
        saved: {
          rounds: history.length,
          lastNumber: last ? last.number : null,
          savedAt: load.savedAt,
        },
        reset: null,
      };
    }
    case 'reset':
      return { saved: null, reset: { reason: load.reason, backedUp: load.backedUp } };
    case 'empty':
    case 'unavailable':
      return { saved: null, reset: null };
  }
}

/** What the start button's handler accomplished before the session could start. */
export type StartOutcome =
  /**
   * The session starts: storage no longer holds a save the decision discards, unless that save is
   * the only copy of the operator's settings and the storage rejects every write (#95).
   */
  | 'started'
  /** The saved game could not be discarded; the screen stays so the choice can be retried. */
  | 'clear-failed';

/**
 * Brings storage into the state the decision requires before the session starts. A choice that
 * discards the saved game only starts when the discard succeeded: starting anyway would leave the
 * old save resumable after a reload, against the operator's choice. `clear` decides what counts as
 * discarded (see `discardSavedGame` in `session.ts`).
 */
export function applyStartupDecision(
  decision: StartupDecision,
  clear: () => boolean,
): StartOutcome {
  if (decision.cleared && !clear()) {
    return 'clear-failed';
  }
  return 'started';
}

/**
 * Turns a button choice into the session to start. `resume` continues the loaded game; `new`
 * discards it; `two-window` and `single` continue the loaded game when there is one and start a
 * new game otherwise, so both are well defined whichever button was shown.
 */
export function resolveStartupChoice(choice: StartupChoice, load: LoadResult): StartupDecision {
  const saved: GameState | null = load.status === 'loaded' ? load.state : null;
  switch (choice) {
    case 'resume':
      // The Resume button only exists for a loaded game; a load that changed underneath is
      // treated as a new start rather than an error.
      return { mode: 'two-window', state: saved, cleared: false };
    case 'new':
      return { mode: 'two-window', state: null, cleared: true };
    case 'single':
      return { mode: 'single', state: saved, cleared: false };
    case 'two-window':
      return { mode: 'two-window', state: saved, cleared: false };
  }
}

/**
 * The state the session starts with: the game the decision continues, or a new game that keeps the
 * operator's settings (#95). The saved settings come first, then those of the loaded game (it may
 * have been saved before the settings had their own store), then the defaults.
 */
export function resolveStartupState(
  decision: StartupDecision,
  load: LoadResult,
  settingsLoad: SettingsLoadResult,
): GameState {
  if (decision.state !== null) {
    return decision.state;
  }
  if (settingsLoad.status === 'loaded') {
    return createGameState({ settings: settingsLoad.settings });
  }
  if (load.status === 'loaded') {
    return createGameState({ settings: load.state.settings });
  }
  return createGameState();
}
