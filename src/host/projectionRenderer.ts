/**
 * What the projection window shows for each message from the operator window. It turns the
 * messages into a {@link ProjectionScreen}, a plain view model that the projection view writes to
 * the DOM, and plays the draw effects on an {@link EffectStage}. It keeps no game state of its own
 * beyond the last state it received, so it is tested without a DOM.
 *
 * A draw's number stays hidden until its effect has landed: `effect-stop-request` asks the effect
 * to land, and the round settles (and its number appears) only once it has. An effect that cannot
 * be played shows the number at once on the stop request instead, and an effect that fails to land
 * is removed so that the number shows in its place. The landed effect stays on the screen until the
 * next draw, a new game, or a restore of the page.
 */
import { type DisplayMode, type DrawRecord, type GameState, remainingCount } from '../core';
import type { Messages } from '../i18n';
import type { EffectStage } from './effectStage';
import {
  boardGridSize,
  buildBoardPages,
  buildNumberBoard,
  pageGridFor,
  type GridSize,
  type NumberBoard,
} from './numberBoard';
import type { EffectStartPayload, RecapOrder, ToProjectionMessage } from './protocol';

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

/** One number of the scrolling recap list (#117). */
export interface RecapItem {
  readonly number: number;
  /** The column label, or `null` for a pool without labels. */
  readonly label: string | null;
}

/**
 * Builds the recap list from the draw history (#117): every drawn number exactly once, in the draw
 * order or sorted ascending by number, each with its stored column label.
 */
export function buildRecapItems(
  history: readonly DrawRecord[],
  order: RecapOrder,
): readonly RecapItem[] {
  const items = history.map((draw) => ({ number: draw.number, label: draw.label }));
  if (order === 'ascending') {
    items.sort((a, b) => a.number - b.number);
  }
  return items;
}

/** The scrolling recap shown over the projection screen (#117), or `null` when it is not running. */
export interface RecapScreen {
  /** The drawn numbers to scroll, in the chosen order. */
  readonly items: readonly RecapItem[];
  /** Whether the list is scrolling. */
  readonly playing: boolean;
  /** The scroll speed multiplier. */
  readonly speed: number;
  /**
   * The latest step command, applied by the view when its `seq` advances (#117). A step moves the
   * centered number one place while the recap is paused; `null` when no step is pending.
   */
  readonly step: { readonly delta: number; readonly seq: number } | null;
}

/** Everything the projection screen shows. */
export interface ProjectionScreen {
  /** The current number, or `null` before the first draw. */
  readonly current: ProjectionNumber | null;
  /**
   * Shown in place of the current number when there is none, such as the waiting message, or while
   * a draw without an effect is running.
   */
  readonly message: string;
  /**
   * Whether the effect stage holds an effect, running or landed. The view then shows the stage in
   * place of the current number and the message.
   */
  readonly effect: boolean;
  /**
   * What a screen reader announces: the current number with its column, that a draw is running, or
   * the message when there is neither. It is the only announcement of the screen: it stays up to
   * date while the effect stage hides the current number, and the view hides the stage itself from
   * screen readers, so that each effect does not announce the number a second time.
   */
  readonly announcement: string;
  /** The round and remaining count, or an empty string before the first draw. */
  readonly status: string;
  /** The last drawn numbers, newest first, at most {@link RECENT_COUNT}. */
  readonly recent: readonly RecentNumber[];
  /** The display mode indicator, or an empty string before the first state arrives. */
  readonly displayMode: string;
  /** The number of digits of the largest number in the pool, for sizing the current number. */
  readonly digits: number;
  /**
   * The pool and which numbers are drawn, or `null` before the first state arrives: the whole pool
   * in the `effect` mode and for a pool that fits one page, the current page of a paged pool in the
   * `board` mode (#64). It shows the same draws as the rest of the screen: a running draw is marked
   * once it stops.
   */
  readonly board: NumberBoard | null;
  /**
   * The page indicator of a paged pool shown in the `board` mode, or `null` otherwise (#64). The
   * index is the last one the `board-page` message carried, clamped to the page range, or the page
   * of the latest drawn number before one arrives: the operator window owns the page, so the
   * preview and a reloaded projection window show it.
   */
  readonly boardPage: { readonly index: number; readonly count: number } | null;
  /**
   * The full-screen grid of the board, for the stylesheet's cell sizes (#64): the page's grid when
   * a paged pool is shown in the `board` mode, the whole board's full-screen grid otherwise.
   * `null` with the board.
   */
  readonly boardGrid: GridSize | null;
  /**
   * The scrolling recap of the drawn numbers, or `null` when it is not running (#117). While it is
   * shown, the view hides the rest of the screen and scrolls the list; a draw start ends it.
   */
  readonly recap: RecapScreen | null;
}

export interface ProjectionRendererDeps {
  readonly messages: Messages;
  /** Writes the screen to the page. Called after every change. */
  readonly show: (screen: ProjectionScreen) => void;
  /** Called whenever the display mode changes, for example to set a data attribute. */
  readonly onDisplayMode?: (mode: DisplayMode) => void;
  /**
   * Tells the operator window that this window has asked the effect of a round to land, so that it
   * times the `stop` sounds from here. Comes before the round's `settle`.
   */
  readonly stopping?: (round: number) => void;
  /** Tells the operator window that the effect of a round has settled. */
  readonly settle: (round: number) => void;
  /** Plays the draw effects. Without it, every draw shows its number at once on the stop request. */
  readonly stage?: EffectStage;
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
  /** Removes the effect on the stage, when the view goes away. */
  dispose(): void;
}

/** The digit count used before the pool is known: the standard 75-ball pool. */
const DEFAULT_DIGITS = 2;

export function createProjectionRenderer(deps: ProjectionRendererDeps): ProjectionRenderer {
  const { messages } = deps;

  // The last state from the operator window, and the draw that is running until it settles.
  let state: GameState | null = null;
  let active: EffectStartPayload | null = null;
  let displayMode: DisplayMode | null = null;
  // The draw whose effect is on the stage, running or landed, and the round asked to land.
  let mounted: EffectStartPayload | null = null;
  let stopping: number | null = null;
  // The board page the operator window last selected (#64), an absolute 0-based index. The
  // operator owns the page, so this window shows exactly it, clamped to the page range; without
  // one, the page of the latest drawn number shows.
  let boardPageIndex: number | null = null;
  // The running recap (#117): the order and speed the operator window started it with, and whether
  // it is scrolling. The view owns the scroll position. A draw start or an empty history ends it.
  let recap: { order: RecapOrder; playing: boolean; speed: number } | null = null;
  // A recap start that arrived while the stage still held an effect (#117 review): the operator
  // window ends a round by itself when the settle is late (#105), so it can offer the recap while
  // this window still holds the timed-out effect. The request waits for the effect to clear, and
  // keeps the playback changes (pause, resume, speed) that arrive while it waits (#117 review), and
  // a queue of the steps that arrive while it is paused (#117 review): every step is kept, not
  // only the last, and they apply in order as the recap starts.
  let pendingRecap: {
    order: RecapOrder;
    playing: boolean;
    speed: number;
    steps: { readonly delta: number; readonly seq: number }[];
  } | null = null;
  // The latest step command and a counter that tells the view each one apart (#117).
  let recapStep: { readonly delta: number; readonly seq: number } | null = null;
  let recapStepSeq = 0;
  // The recap list, kept by reference while its numbers and order are unchanged, so an unrelated
  // state sync does not reset the view's scroll position (#117).
  let recapItemsKey: string | null = null;
  let recapItems: readonly RecapItem[] = [];

  const endRecap = () => {
    recap = null;
    pendingRecap = null;
    recapStep = null;
    recapItemsKey = null;
    recapItems = [];
  };

  /**
   * Starts the held recap request once the stage no longer holds an effect (#117 review): the
   * operator window ended its round by itself while this window's effect was still landing, and
   * the operator asked for the recap in that window. Playback changes that arrived while the
   * request waited (pause, resume, speed) apply to it as it starts, and every step that arrived
   * while it was paused applies in order, one screen at a time, so the view moves the centered
   * number for each one with its own clamping (#117 review).
   */
  const applyPendingRecap = () => {
    if (pendingRecap === null) {
      return;
    }
    const { order, playing, speed, steps } = pendingRecap;
    pendingRecap = null;
    if (active === null && (state?.history.length ?? 0) > 0) {
      recap = { order, playing, speed };
      recapStep = null;
      // Restart from the first number, even when the list is the same as before.
      recapItemsKey = null;
      for (const step of steps) {
        recapStep = step;
        update();
      }
    }
  };

  const clearStage = () => {
    mounted = null;
    stopping = null;
    deps.stage?.clear();
  };

  const inHistory = (round: number) => state?.history.some((draw) => draw.round === round) ?? false;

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

    const message =
      active !== null
        ? mounted !== null
          ? ''
          : messages.projectionDrawing
        : current === null
          ? messages.projectionWaiting
          : '';

    // The board (#12, #64): the whole pool in the `effect` mode and for a pool that fits one
    // page; the page the operator window selected for a paged pool in the `board` mode. A running
    // draw's number stays out of it until the effect lands, like the rest of the screen.
    let board: NumberBoard | null = null;
    let boardPage: { readonly index: number; readonly count: number } | null = null;
    let boardGrid: GridSize | null = null;
    if (state !== null) {
      const drawnNumbers = draws.map((draw) => draw.number);
      const latestNumber = last?.number ?? null;
      if (displayMode === 'board') {
        // The pages follow the board text size the operator window set (#118): the state carries
        // the settings, so a size change re-pages the board on the next sync.
        const size = state.settings.boardTextSize;
        const pages = buildBoardPages(
          state.pool,
          drawnNumbers,
          latestNumber,
          pageGridFor(state.pool, size),
          size,
        );
        if (pages.pages.length > 1) {
          const index = Math.min(
            Math.max(boardPageIndex ?? pages.latestPage, 0),
            pages.pages.length - 1,
          );
          const page = pages.pages[index]!;
          board = page.board;
          boardGrid = page.grid;
          boardPage = { index, count: pages.pages.length };
        } else {
          board = pages.pages[0]!.board;
          boardGrid = pages.pages[0]!.grid;
        }
      } else {
        board = buildNumberBoard(state.pool, drawnNumbers, latestNumber);
        boardGrid = boardGridSize(board).full;
      }
    }

    // The scrolling recap (#117): the drawn numbers in the chosen order, shown over the rest of the
    // screen while it runs. The list is kept by reference while its numbers and order are unchanged,
    // so a state sync for another reason does not reset the view's scroll position.
    let recapScreen: RecapScreen | null = null;
    if (recap !== null && state !== null && state.history.length > 0) {
      const key = `${recap.order}:${state.history.map((draw) => draw.number).join(',')}`;
      if (key !== recapItemsKey) {
        recapItemsKey = key;
        recapItems = buildRecapItems(state.history, recap.order);
      }
      recapScreen = {
        items: recapItems,
        playing: recap.playing,
        speed: recap.speed,
        step: recapStep,
      };
    }

    return {
      current,
      message,
      effect: mounted !== null,
      announcement:
        current === null
          ? active !== null
            ? messages.projectionDrawing
            : message
          : current.label === null
            ? `${current.number}`
            : `${messages.projectionColumnLabel(current.label)} ${current.number}`,
      status,
      recent: draws
        .slice(-RECENT_COUNT)
        .reverse()
        .map((draw, index) => ({ number: draw.number, label: draw.label, latest: index === 0 })),
      displayMode: displayMode === null ? '' : messages.projectionDisplayMode[displayMode],
      digits: state === null ? DEFAULT_DIGITS : String(state.pool.max).length,
      board,
      boardPage,
      boardGrid,
      recap: recapScreen,
    };
  };

  const update = () => deps.show(screen());

  return {
    render(message) {
      switch (message.type) {
        case 'state-sync': {
          const previous = state;
          state = message.payload.state;
          setDisplayMode(state.displayMode);
          // A game whose history shrank was replaced (a new game): a draw it no longer has ends
          // here, since no stop request will come for it. A draw that is merely not recorded yet
          // is kept: its `effect-start` comes before the state that records it.
          if (previous !== null && state.history.length < previous.history.length) {
            if (active !== null && !inHistory(active.round)) {
              active = null;
            }
            if (mounted !== null && !inHistory(mounted.round)) {
              clearStage();
            }
            if (state.history.length === 0) {
              // A new game empties the history: the recap has nothing left to show (#117), and a
              // held request was made for the draws it no longer has.
              pendingRecap = null;
              if (recap !== null) {
                endRecap();
              }
            } else if (pendingRecap !== null) {
              // An undo shrank the history, but draws remain: the held request survives it, and
              // starts now that the undone draw's effect has been cleared (#117 review).
              applyPendingRecap();
            }
          }
          break;
        }
        case 'effect-start':
          active = message.payload;
          stopping = null;
          // A draw start ends the recap and returns to the previous display (#117); a held recap
          // request goes with it.
          pendingRecap = null;
          if (recap !== null) {
            endRecap();
          }
          // Playing replaces the previous effect; without an effect, the screen says a draw is
          // running until the stop request.
          mounted = deps.stage?.play(message.payload) === true ? message.payload : null;
          break;
        case 'effect-stop-request': {
          const { round } = message.payload;
          if (round !== active?.round) {
            return;
          }
          if (mounted?.round !== round) {
            active = null;
            deps.stopping?.(round);
            deps.settle(round);
            applyPendingRecap();
            break;
          }
          if (stopping === round || deps.stage === undefined) {
            return;
          }
          stopping = round;
          // The effect starts landing within `stop()`, so the report comes right after it.
          const landing = deps.stage.stop();
          deps.stopping?.(round);
          void landing.then((outcome) => {
            // A removed effect, or a newer draw, has moved on without this round.
            if (outcome === 'disposed' || active?.round !== round || stopping !== round) {
              return;
            }
            if (outcome === 'failed') {
              // The effect may not show the number: remove it, so the number shows in its place.
              clearStage();
            }
            active = null;
            stopping = null;
            deps.settle(round);
            applyPendingRecap();
            update();
          });
          return;
        }
        case 'display-mode':
          setDisplayMode(message.payload.mode);
          break;
        case 'board-page':
          // The operator window owns the page (#64): show exactly the index it sends, and keep
          // showing it across state syncs until it sends another.
          boardPageIndex = message.payload.page;
          break;
        case 'recap': {
          // The operator window owns whether the recap runs (#117); this window owns the scroll
          // position. `start` waits while the stage still holds an effect (#117 review), is
          // ignored before the first number is drawn, and a step only moves the paused list.
          const { action } = message.payload;
          if (action === 'start') {
            if ((state?.history.length ?? 0) > 0) {
              const order = message.payload.order ?? 'draw';
              const speed = message.payload.speed ?? 1;
              if (active === null) {
                recap = { order, playing: true, speed };
                recapStep = null;
                // Restart from the first number, even when the list is the same as before.
                recapItemsKey = null;
              } else {
                // The stage still holds an effect whose settle is late (#105): keep the request
                // and start the recap once the effect clears.
                pendingRecap = { order, playing: true, speed, steps: [] };
              }
            }
          } else if (action === 'stop') {
            endRecap();
          } else if (recap !== null) {
            if (action === 'pause') {
              recap.playing = false;
            } else if (action === 'resume') {
              recap.playing = true;
            } else if (action === 'speed') {
              recap.speed = message.payload.speed ?? recap.speed;
            } else if (action === 'step' && !recap.playing) {
              recapStep = { delta: message.payload.delta ?? 0, seq: ++recapStepSeq };
            }
          } else if (pendingRecap !== null) {
            // Playback changes that arrive while the start waits for the stage to clear are kept
            // on the request and apply when it starts (#117 review). Every step while it is paused
            // joins the queue and keeps its own sequence number, so none is lost (#117 review).
            if (action === 'pause') {
              pendingRecap.playing = false;
            } else if (action === 'resume') {
              pendingRecap.playing = true;
            } else if (action === 'speed') {
              pendingRecap.speed = message.payload.speed ?? pendingRecap.speed;
            } else if (action === 'step' && !pendingRecap.playing) {
              pendingRecap.steps.push({ delta: message.payload.delta ?? 0, seq: ++recapStepSeq });
            }
          }
          break;
        }
      }
      update();
    },
    showWaiting() {
      update();
    },
    reconnect() {
      active = null;
      clearStage();
      // The operator may have ended the recap while this window was away: the hello answer's state
      // sync carries no recap state, so drop the stale one. A recap still running is re-sent by
      // the operator (#117 review).
      endRecap();
    },
    dispose() {
      clearStage();
    },
  };
}
