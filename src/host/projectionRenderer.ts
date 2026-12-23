/**
 * What the projection window shows for each message from the operator window. It turns the
 * messages into a {@link ProjectionScreen}, a plain view model that the projection view writes to
 * the DOM. It keeps no game state of its own beyond the last state it received, so it is tested
 * without a DOM.
 */
import { type DisplayMode, type GameState, remainingCount } from '../core';
import type { Messages } from '../i18n';
import { buildNumberBoard, type NumberBoard } from './numberBoard';
import type { EffectStartPayload, ToProjectionMessage } from './protocol';

/** How many of the last drawn numbers the projection screen lists. */
export const RECENT_COUNT = 5;

/** A drawn number as the projection screen shows it. */
export interface ProjectionNumber {
  readonly number: number;
  /** The column label, or `null` for a pool without labels. */
  readonly label: string | null;
}

/** One entry of the list of the last drawn numbers. */
export interface RecentNumber extends ProjectionNumber {
  /** Whether this is the newest number (shown highlighted). */
  readonly latest: boolean;
}

/** Everything the projection screen shows. */
export interface ProjectionScreen {
  /** The current number, or `null` before the first draw. */
  readonly current: ProjectionNumber | null;
  /**
   * Shown in place of the current number when there is none, such as the waiting message, or while
   * a draw is running.
   */
  readonly message: string;
  /** The round and remaining count, or an empty string before the first draw. */
  readonly status: string;
  /** The last drawn numbers, newest first, at most {@link RECENT_COUNT}. */
  readonly recent: readonly RecentNumber[];
  /** The display mode indicator, or an empty string before the first state arrives. */
  readonly displayMode: string;
  /** The number of digits of the largest number in the pool, for sizing the current number. */
  readonly digits: number;
  /**
   * The whole pool and which numbers are drawn, or `null` before the first state arrives. It shows
   * the same draws as the rest of the screen: a running draw is marked once it stops.
   */
  readonly board: NumberBoard | null;
}

export interface ProjectionRendererDeps {
  readonly messages: Messages;
  /** Writes the screen to the page. Called after every change. */
  readonly show: (screen: ProjectionScreen) => void;
  /** Called whenever the display mode changes, for example to set a data attribute. */
  readonly onDisplayMode?: (mode: DisplayMode) => void;
  /** Tells the operator window that the effect of a round has settled. */
  readonly settle: (round: number) => void;
}

export interface ProjectionRenderer {
  render(message: ToProjectionMessage): void;
  /** Shows the waiting message until the first state arrives. */
  showWaiting(): void;
  /**
   * Forgets the running effect before the window says hello again, for example after a restore
   * from the back/forward cache. The operator window settled that effect when this window went
   * away, so the next state sync must show its latest number.
   */
  reconnect(): void;
}

/** The digit count used before the pool is known: the standard 75-ball pool. */
const DEFAULT_DIGITS = 2;

export function createProjectionRenderer(deps: ProjectionRendererDeps): ProjectionRenderer {
  const { messages } = deps;

  // The last state from the operator window, and the effect that is running until it settles.
  let state: GameState | null = null;
  let active: EffectStartPayload | null = null;
  let displayMode: DisplayMode | null = null;

  const setDisplayMode = (mode: DisplayMode) => {
    displayMode = mode;
    deps.onDisplayMode?.(mode);
  };

  const screen = (): ProjectionScreen => {
    // A running effect keeps its number hidden until it is asked to stop, whether or not the state
    // already records the draw: only the draws before it are shown.
    const draws: (ProjectionNumber & { readonly round: number })[] = (state?.history ?? []).filter(
      (draw) => active === null || draw.round < active.round,
    );
    const last = draws.at(-1);
    const current =
      last === undefined || active !== null ? null : { number: last.number, label: last.label };

    let status = '';
    if (last !== undefined && state !== null) {
      // The pool size minus the draws up to the current round.
      const remaining = remainingCount(state) + state.history.length - last.round;
      status = messages.projectionStatus(last.round, Math.max(remaining, 0));
    }

    return {
      current,
      message:
        active !== null
          ? messages.projectionDrawing
          : current === null
            ? messages.projectionWaiting
            : '',
      status,
      recent: draws
        .slice(-RECENT_COUNT)
        .reverse()
        .map((draw, index) => ({ number: draw.number, label: draw.label, latest: index === 0 })),
      displayMode: displayMode === null ? '' : messages.projectionDisplayMode[displayMode],
      digits: state === null ? DEFAULT_DIGITS : String(state.pool.max).length,
      board:
        state === null
          ? null
          : buildNumberBoard(
              state.pool,
              draws.map((draw) => draw.number),
              last?.number ?? null,
            ),
    };
  };

  const update = () => deps.show(screen());

  return {
    render(message) {
      switch (message.type) {
        case 'state-sync':
          state = message.payload.state;
          setDisplayMode(state.displayMode);
          break;
        case 'effect-start':
          // No effect animations yet: show that a draw is running until the stop request.
          active = message.payload;
          break;
        case 'effect-stop-request':
          if (message.payload.round !== active?.round) {
            return;
          }
          active = null;
          deps.settle(message.payload.round);
          break;
        case 'display-mode':
          setDisplayMode(message.payload.mode);
          break;
      }
      update();
    },
    showWaiting() {
      update();
    },
    reconnect() {
      active = null;
    },
  };
}
