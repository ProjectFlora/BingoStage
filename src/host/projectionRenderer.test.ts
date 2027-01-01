import { describe, expect, it, vi } from 'vitest';
import {
  createGameState,
  type GameState,
  recordDraw,
  setDisplayMode,
  updateSettings,
} from '../core';
import { en } from '../i18n/messages/en';
import { ja } from '../i18n/messages/ja';
import type { Messages } from '../i18n';
import type { StopOutcome } from './effectRunner';
import type { EffectStage } from './effectStage';
import { createProjectionRenderer, type ProjectionScreen } from './projectionRenderer';
import type { EffectStartPayload, RecapPayload } from './protocol';

/** A stage that records what it plays and lands when the test says so. */
function createFakeStage({ playable = true }: { playable?: boolean } = {}) {
  const played: EffectStartPayload[] = [];
  let pending: ((outcome: StopOutcome) => void) | null = null;
  let clears = 0;
  let stops = 0;
  const end = (outcome: StopOutcome) => {
    const resolve = pending;
    pending = null;
    resolve?.(outcome);
  };
  const stage: EffectStage = {
    play(draw) {
      end('disposed');
      played.push(draw);
      return playable;
    },
    stop() {
      stops++;
      return new Promise<StopOutcome>((resolve) => {
        pending = resolve;
      });
    },
    clear() {
      clears++;
      end('disposed');
    },
  };
  return {
    stage,
    played,
    get clears() {
      return clears;
    },
    get stops() {
      return stops;
    },
    /** The effect has landed on its number. */
    land: () => end('settled'),
    /** The effect has failed to land on its number. */
    fail: () => end('failed'),
  };
}

/** Lets promise callbacks run. */
const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function setup(messages: Messages = en, stage?: EffectStage) {
  const screens: ProjectionScreen[] = [];
  const onDisplayMode = vi.fn();
  const settle = vi.fn();
  // Records the stop and settle reports in order, with the number of stage stops at each.
  const reports: string[] = [];
  const stopping = vi.fn((round: number) => reports.push(`stopping:${round}`));
  settle.mockImplementation((round: number) => reports.push(`settle:${round}`));
  const renderer = createProjectionRenderer({
    messages,
    show: (screen) => screens.push(screen),
    onDisplayMode,
    stopping,
    settle,
    ...(stage === undefined ? {} : { stage }),
  });
  const last = (): ProjectionScreen => {
    const screen = screens.at(-1);
    if (screen === undefined) {
      throw new Error('nothing shown yet');
    }
    return screen;
  };
  return { renderer, screens, last, onDisplayMode, settle, stopping, reports };
}

/** A default 75-ball game with the given draws recorded, in order. */
function gameWith(draws: readonly (readonly [number, string | null])[], state = createGameState()) {
  return draws.reduce<GameState>(
    (s, [number, label]) =>
      recordDraw(s, { number, label, timestamp: 1, effect: 'simple', reason: 'normal' }),
    state,
  );
}

const sync = (state: GameState) => ({ type: 'state-sync', payload: { state } }) as const;

const effectStart = (round: number, number: number, label: string | null) =>
  ({
    type: 'effect-start',
    payload: { round, number, label, effect: 'simple', reason: 'normal' },
  }) as const;

describe('createProjectionRenderer', () => {
  it('shows the waiting message before any state arrives', () => {
    const t = setup();
    t.renderer.showWaiting();
    expect(t.last()).toEqual({
      current: null,
      message: en.projectionWaiting,
      status: '',
      recent: [],
      displayMode: '',
      effect: false,
      announcement: en.projectionWaiting,
      digits: 2,
      board: null,
      boardPage: null,
      boardGrid: null,
      recap: null,
    });
  });

  it('shows the waiting message and no status for a state with no draws', () => {
    const t = setup();
    t.renderer.render(sync(createGameState()));
    expect(t.last().current).toBeNull();
    expect(t.last().message).toBe(en.projectionWaiting);
    expect(t.last().status).toBe('');
    expect(t.last().recent).toEqual([]);
  });

  it('shows the display mode from a state sync, then from a display-mode message', () => {
    const t = setup();
    t.renderer.render(sync(createGameState()));
    expect(t.last().displayMode).toBe(en.projectionDisplayMode.effect);

    t.renderer.render({ type: 'display-mode', payload: { mode: 'board' } });
    expect(t.last().displayMode).toBe(en.projectionDisplayMode.board);
    expect(t.onDisplayMode.mock.calls).toEqual([['effect'], ['board']]);
  });

  it('shows the display mode of a synced board state', () => {
    const t = setup();
    t.renderer.render(sync(setDisplayMode(createGameState(), 'board')));
    expect(t.last().displayMode).toBe(en.projectionDisplayMode.board);
  });

  it('shows the latest drawn number, the round, and the remaining count from a state sync', () => {
    const t = setup();
    t.renderer.render(
      sync(
        gameWith([
          [5, 'B'],
          [42, 'N'],
        ]),
      ),
    );
    expect(t.last().current).toEqual({ number: 42, label: 'N' });
    expect(t.last().message).toBe('');
    expect(t.last().status).toBe('Round 2 · 73 left');
  });

  it('shows the settled number of a game in progress in a reopened window, without an effect', () => {
    // The operator recorded draw 2 and started its effect; then the projection window reloaded.
    const state = setDisplayMode(
      gameWith([
        [5, 'B'],
        [42, 'N'],
      ]),
      'board',
    );
    const t = setup();
    t.renderer.showWaiting();
    t.renderer.render(sync(state));
    expect(t.last().current).toEqual({ number: 42, label: 'N' });
    expect(t.last().displayMode).toBe(en.projectionDisplayMode.board);
    expect(t.settle).not.toHaveBeenCalled();
  });

  it('lists the last five numbers, newest first, with only the newest marked latest', () => {
    const t = setup();
    t.renderer.render(
      sync(
        gameWith([
          [1, 'B'],
          [16, 'I'],
          [31, 'N'],
          [46, 'G'],
          [61, 'O'],
          [2, 'B'],
        ]),
      ),
    );
    expect(t.last().recent).toEqual([
      { number: 2, label: 'B', latest: true },
      { number: 61, label: 'O', latest: false },
      { number: 46, label: 'G', latest: false },
      { number: 31, label: 'N', latest: false },
      { number: 16, label: 'I', latest: false },
    ]);
  });

  it('lists fewer than five numbers early in the game', () => {
    const t = setup();
    t.renderer.render(sync(gameWith([[9, 'B']])));
    expect(t.last().recent).toEqual([{ number: 9, label: 'B', latest: true }]);
  });

  it('hides the effect draw until the stop request, whether or not the state records it', () => {
    const before = gameWith([[5, 'B']]);
    const after = gameWith([[47, 'G']], before);

    for (const order of ['effect first', 'state first'] as const) {
      const t = setup();
      t.renderer.render(sync(before));
      if (order === 'effect first') {
        t.renderer.render(effectStart(2, 47, 'G'));
        t.renderer.render(sync(after));
      } else {
        t.renderer.render(sync(after));
        t.renderer.render(effectStart(2, 47, 'G'));
      }
      expect(t.last().current).toBeNull();
      expect(t.last().message).toBe(en.projectionDrawing);
      expect(t.last().status).toBe('Round 1 · 74 left');
      expect(t.last().recent).toEqual([{ number: 5, label: 'B', latest: true }]);

      t.renderer.render({ type: 'effect-stop-request', payload: { round: 2 } });
      expect(t.last().current).toEqual({ number: 47, label: 'G' });
      expect(t.last().message).toBe('');
      expect(t.last().status).toBe('Round 2 · 73 left');
      expect(t.last().recent).toEqual([
        { number: 47, label: 'G', latest: true },
        { number: 5, label: 'B', latest: false },
      ]);
    }
  });

  it('shows a running draw through a state sync until it settles', () => {
    const t = setup();
    t.renderer.render(effectStart(1, 7, 'B'));
    expect(t.last().current).toBeNull();
    expect(t.last().message).toBe(en.projectionDrawing);

    t.renderer.render(sync(createGameState()));
    expect(t.last().message).toBe(en.projectionDrawing);

    const shown = t.screens.length;
    t.renderer.render({ type: 'effect-stop-request', payload: { round: 2 } });
    expect(t.settle).not.toHaveBeenCalled();
    expect(t.screens).toHaveLength(shown);

    t.renderer.render({ type: 'effect-stop-request', payload: { round: 1 } });
    expect(t.settle).toHaveBeenCalledWith(1);

    // The state never recorded the draw, so once the effect settles nothing is drawn.
    expect(t.last().current).toBeNull();
    expect(t.last().message).toBe(en.projectionWaiting);
  });

  it('shows the newer number from a state sync after reconnecting mid-effect', () => {
    // The page left during the effect of round 1 (back/forward cache) and the operator drew again.
    const t = setup();
    t.renderer.render(effectStart(1, 7, 'B'));
    t.renderer.reconnect();
    t.renderer.render(
      sync(
        gameWith([
          [7, 'B'],
          [42, 'N'],
        ]),
      ),
    );
    expect(t.last().current).toEqual({ number: 42, label: 'N' });
    expect(t.last().status).toBe('Round 2 · 73 left');

    // A late stop request for the abandoned round settles nothing: the operator already did.
    t.renderer.render({ type: 'effect-stop-request', payload: { round: 1 } });
    expect(t.settle).not.toHaveBeenCalled();
  });

  it('shows an effect that arrives before any state, without a status', () => {
    const t = setup();
    t.renderer.render(effectStart(1, 12, 'B'));
    expect(t.last().current).toBeNull();
    expect(t.last().message).toBe(en.projectionDrawing);
    expect(t.last().status).toBe('');
  });

  it('shows the settled number of a game in progress in a reopened window, without an effect', () => {
    const t = setup();
    t.renderer.showWaiting();
    t.renderer.render(
      sync(
        setDisplayMode(
          gameWith([
            [5, 'B'],
            [42, 'N'],
          ]),
          'board',
        ),
      ),
    );
    expect(t.last().current).toEqual({ number: 42, label: 'N' });
    expect(t.last().displayMode).toBe(en.projectionDisplayMode.board);
    expect(t.settle).not.toHaveBeenCalled();
  });

  it('announces a number without a label as the number alone', () => {
    const t = setup();
    t.renderer.render(
      sync(gameWith([[120, null]], createGameState({ pool: { min: 1, max: 150 } }))),
    );
    expect(t.last().announcement).toBe('120');
  });

  it('shows numbers without labels and sizes for the pool', () => {
    const t = setup();
    const state = gameWith([[120, null]], createGameState({ pool: { min: 1, max: 150 } }));
    t.renderer.render(sync(state));
    expect(t.last().current).toEqual({ number: 120, label: null });
    expect(t.last().recent).toEqual([{ number: 120, label: null, latest: true }]);
    expect(t.last().status).toBe('Round 1 · 149 left');
    expect(t.last().digits).toBe(3);
  });

  it('shows zero left once every number is drawn', () => {
    const t = setup();
    const pool = { min: 1, max: 2 };
    t.renderer.render(
      sync(
        gameWith(
          [
            [2, null],
            [1, null],
          ],
          createGameState({ pool }),
        ),
      ),
    );
    expect(t.last().status).toBe('Round 2 · 0 left');
  });

  it('shows the text in the selected language', () => {
    const t = setup(ja);
    t.renderer.showWaiting();
    expect(t.last().message).toBe(ja.projectionWaiting);

    t.renderer.render(sync(setDisplayMode(gameWith([[47, 'G']]), 'board')));
    expect(t.last().status).toBe(ja.projectionStatus(1, 74));
    expect(t.last().announcement).toBe(`${ja.projectionColumnLabel('G')} 47`);
    expect(t.last().displayMode).toBe(ja.projectionDisplayMode.board);
  });
  describe('board', () => {
    const states = (screen: ProjectionScreen) =>
      Object.fromEntries(
        (screen.board?.columns ?? [])
          .flatMap((column) => column.cells)
          .filter((cell) => cell.state !== 'not-drawn')
          .map((cell) => [cell.number, cell.state]),
      );

    it('shows the whole pool with nothing drawn for a new game', () => {
      const t = setup();
      t.renderer.render(sync(createGameState()));
      expect(t.last().board?.columns.map((c) => c.label)).toEqual(['B', 'I', 'N', 'G', 'O']);
      expect(states(t.last())).toEqual({});
    });

    it('marks the drawn numbers and the newest as latest', () => {
      const t = setup();
      t.renderer.render(
        sync(
          gameWith([
            [7, 'B'],
            [42, 'N'],
          ]),
        ),
      );
      expect(states(t.last())).toEqual({ 7: 'drawn', 42: 'latest' });
    });

    it('marks a running draw only once it stops', () => {
      const t = setup();
      t.renderer.render(sync(gameWith([[7, 'B']])));
      t.renderer.render(effectStart(2, 42, 'N'));
      expect(states(t.last())).toEqual({ 7: 'latest' });

      // The state recording the draw can arrive before the effect stops.
      t.renderer.render(
        sync(
          gameWith([
            [7, 'B'],
            [42, 'N'],
          ]),
        ),
      );
      expect(states(t.last())).toEqual({ 7: 'latest' });

      t.renderer.render({ type: 'effect-stop-request', payload: { round: 2 } });
      expect(states(t.last())).toEqual({ 7: 'drawn', 42: 'latest' });
    });

    it('uses a plain grid for a pool without labels', () => {
      const t = setup();
      t.renderer.render(
        sync(gameWith([[9, null]], createGameState({ pool: { min: 1, max: 20 } }))),
      );
      expect(t.last().board?.labeled).toBe(false);
      expect(states(t.last())).toEqual({ 9: 'latest' });
    });
  });

  describe('board paging (#64)', () => {
    const bigPool = createGameState({ pool: { min: 1, max: 2_000 } });
    const boardMode = setDisplayMode(bigPool, 'board');
    const boardPage = (page: number) => ({ type: 'board-page', payload: { page } }) as const;
    const pageNumbers = (screen: ProjectionScreen) =>
      screen.board?.columns.flatMap((column) => column.cells.map((cell) => cell.number)) ?? [];

    it('shows the page of the latest draw when no index arrived', () => {
      const t = setup();
      t.renderer.render(sync(gameWith([[160, null]], boardMode)));
      // Pages hold 150 numbers: 151-300 is page 1, and 160 lands there.
      expect(t.last().boardPage).toEqual({ index: 1, count: 14 });
      expect(t.last().boardGrid).toEqual({ columns: 10, rows: 15 });
      expect(pageNumbers(t.last())).toContain(160);
      expect(pageNumbers(t.last())).not.toContain(150);
    });

    it('applies an index sent before the state sync', () => {
      const t = setup();
      t.renderer.render(boardPage(5));
      t.renderer.render(sync(boardMode));
      expect(t.last().boardPage).toEqual({ index: 5, count: 14 });
      expect(pageNumbers(t.last())).toContain(751);
      expect(pageNumbers(t.last())).not.toContain(1);
    });

    it('clamps an index past the last page', () => {
      const t = setup();
      t.renderer.render(boardPage(99));
      t.renderer.render(sync(boardMode));
      expect(t.last().boardPage).toEqual({ index: 13, count: 14 });
      expect(pageNumbers(t.last())).toContain(2_000);
    });

    it('keeps showing the selected page across state syncs', () => {
      const t = setup();
      t.renderer.render(sync(boardMode));
      expect(t.last().boardPage).toEqual({ index: 0, count: 14 });
      t.renderer.render(boardPage(3));
      expect(t.last().boardPage).toEqual({ index: 3, count: 14 });
      // A state sync without a new index keeps the page: the operator window sends it with.
      t.renderer.render(sync(gameWith([[5, null]], boardMode)));
      expect(t.last().boardPage).toEqual({ index: 3, count: 14 });
    });

    it('shows the whole board without a page indicator in the effect mode', () => {
      const t = setup();
      t.renderer.render(sync(gameWith([[160, null]], bigPool)));
      expect(t.last().boardPage).toBeNull();
      expect(t.last().boardGrid).toEqual({ columns: 50, rows: 40 });
      expect(pageNumbers(t.last())).toHaveLength(2_000);
    });

    it('never sets a page for a pool that fits one page', () => {
      const t = setup();
      const small = setDisplayMode(createGameState({ pool: { min: 1, max: 150 } }), 'board');
      t.renderer.render(sync(small));
      expect(t.last().boardPage).toBeNull();
      expect(t.last().boardGrid).toEqual({ columns: 10, rows: 15 });
      expect(pageNumbers(t.last())).toHaveLength(150);
    });
  });

  describe('board text size (#118)', () => {
    const bigPool = createGameState({ pool: { min: 1, max: 2_000 } });
    const boardMode = setDisplayMode(bigPool, 'board');
    const largeMode = updateSettings(boardMode, { boardTextSize: 'large' });
    const pageNumbers = (screen: ProjectionScreen) =>
      screen.board?.columns.flatMap((column) => column.cells.map((cell) => cell.number)) ?? [];

    it('pages the board at the size the state carries', () => {
      const t = setup();
      t.renderer.render(sync(gameWith([[160, null]], boardMode)));
      expect(t.last().boardPage).toEqual({ index: 1, count: 14 });
      expect(t.last().boardGrid).toEqual({ columns: 10, rows: 15 });
      t.renderer.render(sync(gameWith([[160, null]], largeMode)));
      // The large size holds 100 numbers per page: 160 lands on page 1 of 20.
      expect(t.last().boardPage).toEqual({ index: 1, count: 20 });
      expect(t.last().boardGrid).toEqual({ columns: 10, rows: 10 });
      expect(pageNumbers(t.last())).toContain(160);
      expect(pageNumbers(t.last())).not.toContain(100);
    });

    it('pages the standard 75-ball board only at the large size', () => {
      const t = setup();
      const board75 = setDisplayMode(createGameState(), 'board');
      t.renderer.render(sync(board75));
      expect(t.last().boardPage).toBeNull();
      expect(t.last().boardGrid).toEqual({ columns: 16, rows: 5 });
      const large75 = updateSettings(board75, { boardTextSize: 'large' });
      t.renderer.render(sync(large75));
      expect(t.last().boardPage).toEqual({ index: 0, count: 3 });
      expect(t.last().boardGrid).toEqual({ columns: 7, rows: 5 });
      expect(pageNumbers(t.last())).toHaveLength(30);
    });

    it('keeps the operator page across a size change, clamped to the new range', () => {
      const t = setup();
      t.renderer.render({ type: 'board-page', payload: { page: 12 } });
      t.renderer.render(sync(boardMode));
      expect(t.last().boardPage).toEqual({ index: 12, count: 14 });
      // The large size has more pages, so the index stays valid and the operator keeps its page.
      t.renderer.render(sync(largeMode));
      expect(t.last().boardPage).toEqual({ index: 12, count: 20 });
      // Back to the standard size: 12 of 14 pages is still in range.
      t.renderer.render(sync(boardMode));
      expect(t.last().boardPage).toEqual({ index: 12, count: 14 });
      // An index past the standard size's last page clamps to it.
      t.renderer.render({ type: 'board-page', payload: { page: 19 } });
      t.renderer.render(sync(boardMode));
      expect(t.last().boardPage).toEqual({ index: 13, count: 14 });
    });
  });

  describe('effects', () => {
    const cellState = (screen: ProjectionScreen, number: number) =>
      screen.board?.columns.flatMap((column) => column.cells).find((cell) => cell.number === number)
        ?.state;

    it('plays the effect and hides its number until it has landed', async () => {
      const fake = createFakeStage();
      const t = setup(en, fake.stage);
      t.renderer.render(sync(gameWith([[7, 'B']])));
      t.renderer.render(effectStart(2, 42, 'N'));
      t.renderer.render(
        sync(
          gameWith([
            [7, 'B'],
            [42, 'N'],
          ]),
        ),
      );
      expect(fake.played).toEqual([effectStart(2, 42, 'N').payload]);
      expect(t.last().effect).toBe(true);
      expect(t.last().message).toBe('');
      expect(t.last().current).toBeNull();

      t.renderer.render({ type: 'effect-stop-request', payload: { round: 2 } });
      t.renderer.render({ type: 'effect-stop-request', payload: { round: 2 } });
      await flush();
      expect(fake.stops).toBe(1);
      expect(t.settle).not.toHaveBeenCalled();
      expect(t.last().current).toBeNull();
      expect(t.last().recent.map((item) => item.number)).toEqual([7]);
      expect(cellState(t.last(), 42)).toBe('not-drawn');

      fake.land();
      await flush();
      expect(t.settle.mock.calls).toEqual([[2]]);
      expect(t.last().current).toEqual({ number: 42, label: 'N' });
      expect(t.last().recent.map((item) => item.number)).toEqual([42, 7]);
      expect(cellState(t.last(), 42)).toBe('latest');
      // The landed effect stays on the screen until the next draw.
      expect(t.last().effect).toBe(true);
      expect(fake.clears).toBe(0);
    });

    it('reports that it starts landing right after it asks the stage, before it settles', async () => {
      const fake = createFakeStage();
      const t = setup(en, fake.stage);
      t.stopping.mockImplementation((round: number) =>
        t.reports.push(`stopping:${round} after ${fake.stops} stop`),
      );
      t.renderer.render(effectStart(1, 7, 'B'));
      t.renderer.render({ type: 'effect-stop-request', payload: { round: 1 } });
      // A repeated stop request does not report again.
      t.renderer.render({ type: 'effect-stop-request', payload: { round: 1 } });
      expect(t.reports).toEqual(['stopping:1 after 1 stop']);

      fake.land();
      await flush();
      expect(t.reports).toEqual(['stopping:1 after 1 stop', 'settle:1']);
    });

    it('does not report a stop request for another round', () => {
      const fake = createFakeStage();
      const t = setup(en, fake.stage);
      t.renderer.render(effectStart(2, 42, 'N'));
      t.renderer.render({ type: 'effect-stop-request', payload: { round: 1 } });
      expect(t.stopping).not.toHaveBeenCalled();
      expect(fake.stops).toBe(0);
    });

    it('announces the number once its effect has landed, while the effect stays shown', async () => {
      const fake = createFakeStage();
      const t = setup(en, fake.stage);
      t.renderer.render(sync(gameWith([[7, 'B']])));
      expect(t.last().announcement).toBe(`${en.projectionColumnLabel('B')} 7`);

      t.renderer.render(effectStart(2, 42, 'N'));
      t.renderer.render(
        sync(
          gameWith([
            [7, 'B'],
            [42, 'N'],
          ]),
        ),
      );
      expect(t.last().announcement).toBe(en.projectionDrawing);
      t.renderer.render({ type: 'effect-stop-request', payload: { round: 2 } });
      fake.land();
      await flush();
      expect(t.last().effect).toBe(true);
      expect(t.last().announcement).toBe(`${en.projectionColumnLabel('N')} 42`);
    });

    it('removes an effect that fails to land, shows its number, and settles once', async () => {
      const fake = createFakeStage();
      const t = setup(en, fake.stage);
      t.renderer.render(sync(gameWith([[7, 'B']])));
      t.renderer.render(effectStart(2, 42, 'N'));
      t.renderer.render(
        sync(
          gameWith([
            [7, 'B'],
            [42, 'N'],
          ]),
        ),
      );
      t.renderer.render({ type: 'effect-stop-request', payload: { round: 2 } });
      fake.fail();
      await flush();
      expect(fake.clears).toBe(1);
      expect(t.settle.mock.calls).toEqual([[2]]);
      expect(t.last().effect).toBe(false);
      expect(t.last().current).toEqual({ number: 42, label: 'N' });
      expect(t.last().message).toBe('');
      expect(t.last().announcement).toBe(`${en.projectionColumnLabel('N')} 42`);

      t.renderer.render({ type: 'effect-stop-request', payload: { round: 2 } });
      await flush();
      expect(fake.stops).toBe(1);
      expect(t.settle).toHaveBeenCalledOnce();
    });

    it('shows the number at once for an effect that cannot be played', () => {
      const fake = createFakeStage({ playable: false });
      const t = setup(en, fake.stage);
      t.renderer.render(effectStart(1, 7, 'B'));
      t.renderer.render(sync(gameWith([[7, 'B']])));
      expect(t.last().effect).toBe(false);
      expect(t.last().message).toBe(en.projectionDrawing);

      t.renderer.render({ type: 'effect-stop-request', payload: { round: 1 } });
      expect(fake.stops).toBe(0);
      expect(t.settle.mock.calls).toEqual([[1]]);
      // The stop still reports that it starts, so the stop cue plays with the number.
      expect(t.reports).toEqual(['stopping:1', 'settle:1']);
      expect(t.last().current).toEqual({ number: 7, label: 'B' });
    });

    it('replaces the previous effect with the next draw, and ignores its late landing', async () => {
      const fake = createFakeStage();
      const t = setup(en, fake.stage);
      t.renderer.render(effectStart(1, 7, 'B'));
      t.renderer.render({ type: 'effect-stop-request', payload: { round: 1 } });
      t.renderer.render(effectStart(2, 42, 'N'));
      await flush();
      expect(fake.played.map((draw) => draw.round)).toEqual([1, 2]);
      expect(t.settle).not.toHaveBeenCalled();
      expect(t.last().effect).toBe(true);
    });

    it('removes the effect when a new game replaces the state', () => {
      const fake = createFakeStage();
      const t = setup(en, fake.stage);
      t.renderer.render(effectStart(1, 7, 'B'));
      t.renderer.render(sync(gameWith([[7, 'B']])));
      t.renderer.render(sync(createGameState()));
      expect(fake.clears).toBe(1);
      expect(t.last().effect).toBe(false);
      expect(t.last().message).toBe(en.projectionWaiting);
    });

    it('goes back to the previous number when the last draw is undone (#33)', async () => {
      const fake = createFakeStage();
      const t = setup(en, fake.stage);
      const before = gameWith([[7, 'B']]);
      t.renderer.render(sync(before));
      const previous = t.last();
      t.renderer.render(effectStart(2, 42, 'N'));
      t.renderer.render(
        sync(
          gameWith([
            [7, 'B'],
            [42, 'N'],
          ]),
        ),
      );
      t.renderer.render({ type: 'effect-stop-request', payload: { round: 2 } });
      fake.land();
      await flush();
      expect(t.last().effect).toBe(true);

      t.renderer.render(sync(before));
      expect(fake.clears).toBe(1);
      // Exactly the screen from before the draw: nothing on it tells that a draw was undone.
      expect(t.last()).toEqual(previous);
    });

    it('drops a draw that is undone while its effect is still landing (#33, #105)', async () => {
      // The operator window ends a round by itself when a hidden projection window lands late, so
      // the undo can arrive before the landing.
      const fake = createFakeStage();
      const t = setup(en, fake.stage);
      t.renderer.render(effectStart(1, 7, 'B'));
      t.renderer.render(sync(gameWith([[7, 'B']])));
      t.renderer.render({ type: 'effect-stop-request', payload: { round: 1 } });
      t.renderer.render(sync(createGameState()));
      await flush();
      expect(t.settle).not.toHaveBeenCalled();
      expect(t.last().effect).toBe(false);
      expect(t.last().message).toBe(en.projectionWaiting);

      // The next draw reuses the round number and plays as usual.
      t.renderer.render(effectStart(1, 42, 'N'));
      t.renderer.render({ type: 'effect-stop-request', payload: { round: 1 } });
      fake.land();
      await flush();
      expect(t.settle.mock.calls).toEqual([[1]]);
    });

    it('keeps a landed effect through state syncs of the same game', async () => {
      const fake = createFakeStage();
      const t = setup(en, fake.stage);
      t.renderer.render(effectStart(1, 7, 'B'));
      t.renderer.render(sync(gameWith([[7, 'B']])));
      t.renderer.render({ type: 'effect-stop-request', payload: { round: 1 } });
      fake.land();
      await flush();
      t.renderer.render(sync(setDisplayMode(gameWith([[7, 'B']]), 'board')));
      expect(fake.clears).toBe(0);
      expect(t.last().effect).toBe(true);
    });

    it('removes the effect on reconnect, and its stop then settles nothing', async () => {
      const fake = createFakeStage();
      const t = setup(en, fake.stage);
      t.renderer.render(effectStart(1, 7, 'B'));
      t.renderer.render({ type: 'effect-stop-request', payload: { round: 1 } });
      t.renderer.reconnect();
      await flush();
      expect(fake.clears).toBe(1);
      expect(t.settle).not.toHaveBeenCalled();

      t.renderer.render(sync(gameWith([[7, 'B']])));
      expect(t.last().effect).toBe(false);
      expect(t.last().current).toEqual({ number: 7, label: 'B' });
    });

    it('removes the effect on dispose', () => {
      const fake = createFakeStage();
      const t = setup(en, fake.stage);
      t.renderer.render(effectStart(1, 7, 'B'));
      t.renderer.dispose();
      expect(fake.clears).toBe(1);
    });
  });

  describe('the scrolling recap (#117)', () => {
    /** A 75-ball game with three draws, out of ascending order, with labels. */
    const drawn = () =>
      gameWith([
        [42, 'N'],
        [7, 'B'],
        [63, 'O'],
      ]);
    const recapCmd = (payload: RecapPayload) => ({ type: 'recap', payload }) as const;

    it('shows no recap before it starts', () => {
      const t = setup();
      t.renderer.render(sync(drawn()));
      expect(t.last().recap).toBeNull();
    });

    it('starts a recap in draw order, playing, at the given speed', () => {
      const t = setup();
      t.renderer.render(sync(drawn()));
      t.renderer.render(recapCmd({ action: 'start', order: 'draw', speed: 1.5 }));
      const recap = t.last().recap;
      expect(recap?.items).toEqual([
        { number: 42, label: 'N' },
        { number: 7, label: 'B' },
        { number: 63, label: 'O' },
      ]);
      expect(recap?.playing).toBe(true);
      expect(recap?.speed).toBe(1.5);
      expect(recap?.step).toBeNull();
    });

    it('sorts the list ascending when started in ascending order', () => {
      const t = setup();
      t.renderer.render(sync(drawn()));
      t.renderer.render(recapCmd({ action: 'start', order: 'ascending', speed: 1 }));
      expect(t.last().recap?.items).toEqual([
        { number: 7, label: 'B' },
        { number: 42, label: 'N' },
        { number: 63, label: 'O' },
      ]);
    });

    it('lists numbers of a pool without labels', () => {
      const t = setup();
      const plain = createGameState({ pool: { min: 1, max: 90 } });
      t.renderer.render(
        sync(
          gameWith(
            [
              [5, null],
              [3, null],
            ],
            plain,
          ),
        ),
      );
      t.renderer.render(recapCmd({ action: 'start', order: 'ascending', speed: 1 }));
      expect(t.last().recap?.items).toEqual([
        { number: 3, label: null },
        { number: 5, label: null },
      ]);
    });

    it('does not start during a draw', () => {
      const t = setup();
      t.renderer.render(sync(drawn()));
      t.renderer.render(effectStart(4, 10, 'B'));
      t.renderer.render(recapCmd({ action: 'start', order: 'draw', speed: 1 }));
      expect(t.last().recap).toBeNull();
    });

    it('does not start before the first number is drawn', () => {
      const t = setup();
      t.renderer.render(sync(createGameState()));
      t.renderer.render(recapCmd({ action: 'start', order: 'draw', speed: 1 }));
      expect(t.last().recap).toBeNull();
    });

    it('pauses and resumes', () => {
      const t = setup();
      t.renderer.render(sync(drawn()));
      t.renderer.render(recapCmd({ action: 'start', order: 'draw', speed: 1 }));
      t.renderer.render(recapCmd({ action: 'pause' }));
      expect(t.last().recap?.playing).toBe(false);
      t.renderer.render(recapCmd({ action: 'resume' }));
      expect(t.last().recap?.playing).toBe(true);
    });

    it('changes the speed while running', () => {
      const t = setup();
      t.renderer.render(sync(drawn()));
      t.renderer.render(recapCmd({ action: 'start', order: 'draw', speed: 1 }));
      t.renderer.render(recapCmd({ action: 'speed', speed: 3 }));
      expect(t.last().recap?.speed).toBe(3);
    });

    it('steps only while paused, with an advancing sequence number', () => {
      const t = setup();
      t.renderer.render(sync(drawn()));
      t.renderer.render(recapCmd({ action: 'start', order: 'draw', speed: 1 }));
      t.renderer.render(recapCmd({ action: 'step', delta: 1 }));
      expect(t.last().recap?.step).toBeNull();
      t.renderer.render(recapCmd({ action: 'pause' }));
      t.renderer.render(recapCmd({ action: 'step', delta: -1 }));
      const first = t.last().recap?.step;
      expect(first).toEqual({ delta: -1, seq: 1 });
      t.renderer.render(recapCmd({ action: 'step', delta: 1 }));
      const second = t.last().recap?.step;
      expect(second).toEqual({ delta: 1, seq: 2 });
    });

    it('stops the recap', () => {
      const t = setup();
      t.renderer.render(sync(drawn()));
      t.renderer.render(recapCmd({ action: 'start', order: 'draw', speed: 1 }));
      t.renderer.render(recapCmd({ action: 'stop' }));
      expect(t.last().recap).toBeNull();
    });

    it('ends the recap when a draw starts', () => {
      const t = setup();
      t.renderer.render(sync(drawn()));
      t.renderer.render(recapCmd({ action: 'start', order: 'draw', speed: 1 }));
      expect(t.last().recap).not.toBeNull();
      t.renderer.render(effectStart(4, 10, 'B'));
      expect(t.last().recap).toBeNull();
    });

    it('ends the recap on a new game', () => {
      const t = setup();
      t.renderer.render(sync(drawn()));
      t.renderer.render(recapCmd({ action: 'start', order: 'draw', speed: 1 }));
      t.renderer.render(sync(createGameState()));
      expect(t.last().recap).toBeNull();
    });

    it('keeps the list by reference across a state sync that leaves the draws unchanged', () => {
      const t = setup();
      t.renderer.render(sync(drawn()));
      t.renderer.render(recapCmd({ action: 'start', order: 'draw', speed: 1 }));
      const before = t.last().recap?.items;
      t.renderer.render(sync(drawn()));
      expect(t.last().recap?.items).toBe(before);
    });

    it('rebuilds the list when an undo shrinks the history', () => {
      const t = setup();
      t.renderer.render(
        sync(
          gameWith([
            [42, 'N'],
            [7, 'B'],
          ]),
        ),
      );
      t.renderer.render(recapCmd({ action: 'start', order: 'draw', speed: 1 }));
      const before = t.last().recap?.items;
      t.renderer.render(sync(gameWith([[42, 'N']])));
      const after = t.last().recap?.items;
      expect(after).not.toBe(before);
      expect(after).toEqual([{ number: 42, label: 'N' }]);
    });

    it('restarts from the first number when started again', () => {
      const t = setup();
      t.renderer.render(sync(drawn()));
      t.renderer.render(recapCmd({ action: 'start', order: 'draw', speed: 1 }));
      const before = t.last().recap?.items;
      t.renderer.render(recapCmd({ action: 'start', order: 'draw', speed: 1 }));
      expect(t.last().recap?.items).not.toBe(before);
    });

    it('ends the recap on reconnect, so a restored window follows the operator', () => {
      const t = setup();
      t.renderer.render(sync(drawn()));
      t.renderer.render(recapCmd({ action: 'start', order: 'draw', speed: 1 }));
      expect(t.last().recap).not.toBeNull();
      t.renderer.reconnect();
      // The state sync that answers the hello carries no recap state: the recap stays ended until
      // the operator re-sends a running one.
      t.renderer.render(sync(drawn()));
      expect(t.last().recap).toBeNull();
    });

    it('starts a held recap once the late effect has landed', async () => {
      const fake = createFakeStage();
      const t = setup(en, fake.stage);
      t.renderer.render(sync(drawn()));
      // A draw whose settle is late: the operator window ended its round by itself (#105) and
      // offered the recap while this window still holds the effect.
      t.renderer.render(effectStart(4, 10, 'B'));
      t.renderer.render({ type: 'effect-stop-request', payload: { round: 4 } });
      t.renderer.render(recapCmd({ action: 'start', order: 'ascending', speed: 2 }));
      expect(t.last().recap).toBeNull();

      fake.land();
      await flush();
      const recap = t.last().recap;
      expect(recap?.items).toEqual([
        { number: 7, label: 'B' },
        { number: 42, label: 'N' },
        { number: 63, label: 'O' },
      ]);
      expect(recap?.playing).toBe(true);
      expect(recap?.speed).toBe(2);
      expect(recap?.step).toBeNull();
    });

    it('drops a held recap start when a new draw starts', async () => {
      const fake = createFakeStage();
      const t = setup(en, fake.stage);
      t.renderer.render(sync(drawn()));
      t.renderer.render(effectStart(4, 10, 'B'));
      t.renderer.render({ type: 'effect-stop-request', payload: { round: 4 } });
      t.renderer.render(recapCmd({ action: 'start', order: 'draw', speed: 1 }));
      // A new draw takes precedence over the held request, and its play disposes the first
      // draw's landing: nothing starts the recap.
      t.renderer.render(effectStart(5, 11, 'I'));
      await flush();
      expect(t.last().recap).toBeNull();
    });

    it('drops a held recap start when the operator stops the recap', async () => {
      const fake = createFakeStage();
      const t = setup(en, fake.stage);
      t.renderer.render(sync(drawn()));
      t.renderer.render(effectStart(4, 10, 'B'));
      t.renderer.render({ type: 'effect-stop-request', payload: { round: 4 } });
      t.renderer.render(recapCmd({ action: 'start', order: 'draw', speed: 1 }));
      t.renderer.render(recapCmd({ action: 'stop' }));
      fake.land();
      await flush();
      expect(t.last().recap).toBeNull();
    });

    it('drops a held recap start on reconnect', async () => {
      const fake = createFakeStage();
      const t = setup(en, fake.stage);
      t.renderer.render(sync(drawn()));
      t.renderer.render(effectStart(4, 10, 'B'));
      t.renderer.render({ type: 'effect-stop-request', payload: { round: 4 } });
      t.renderer.render(recapCmd({ action: 'start', order: 'draw', speed: 1 }));
      // The operator re-sends a recap that is still running when the window comes back.
      t.renderer.reconnect();
      fake.land();
      await flush();
      expect(t.last().recap).toBeNull();
    });

    it('applies pause and speed changes to a held recap when it starts', async () => {
      const fake = createFakeStage();
      const t = setup(en, fake.stage);
      t.renderer.render(sync(drawn()));
      t.renderer.render(effectStart(4, 10, 'B'));
      t.renderer.render({ type: 'effect-stop-request', payload: { round: 4 } });
      t.renderer.render(recapCmd({ action: 'start', order: 'draw', speed: 1 }));
      // The operator pauses and slows the recap while the effect is still landing (#117 review).
      t.renderer.render(recapCmd({ action: 'pause' }));
      t.renderer.render(recapCmd({ action: 'speed', speed: 3 }));
      expect(t.last().recap).toBeNull();

      fake.land();
      await flush();
      const recap = t.last().recap;
      expect(recap?.playing).toBe(false);
      expect(recap?.speed).toBe(3);
    });

    it('starts a held recap playing again after a pause and resume', async () => {
      const fake = createFakeStage();
      const t = setup(en, fake.stage);
      t.renderer.render(sync(drawn()));
      t.renderer.render(effectStart(4, 10, 'B'));
      t.renderer.render({ type: 'effect-stop-request', payload: { round: 4 } });
      t.renderer.render(recapCmd({ action: 'start', order: 'draw', speed: 1 }));
      t.renderer.render(recapCmd({ action: 'pause' }));
      t.renderer.render(recapCmd({ action: 'resume' }));

      fake.land();
      await flush();
      expect(t.last().recap?.playing).toBe(true);
    });

    it('applies a step made while the held recap is paused, and starts paused', async () => {
      const fake = createFakeStage();
      const t = setup(en, fake.stage);
      t.renderer.render(sync(drawn()));
      t.renderer.render(effectStart(4, 10, 'B'));
      t.renderer.render({ type: 'effect-stop-request', payload: { round: 4 } });
      t.renderer.render(recapCmd({ action: 'start', order: 'draw', speed: 1 }));
      // A step while the held recap plays is ignored, as with a running recap; while paused it
      // waits on the request (#117 review).
      t.renderer.render(recapCmd({ action: 'step', delta: 1 }));
      t.renderer.render(recapCmd({ action: 'pause' }));
      t.renderer.render(recapCmd({ action: 'step', delta: -1 }));
      expect(t.last().recap).toBeNull();

      fake.land();
      await flush();
      const recap = t.last().recap;
      expect(recap?.playing).toBe(false);
      expect(recap?.step).toEqual({ delta: -1, seq: 1 });
    });

    it('keeps every step made while the held recap waits and applies them in order', async () => {
      const fake = createFakeStage();
      const t = setup(en, fake.stage);
      t.renderer.render(sync(drawn()));
      t.renderer.render(effectStart(4, 10, 'B'));
      t.renderer.render({ type: 'effect-stop-request', payload: { round: 4 } });
      t.renderer.render(recapCmd({ action: 'start', order: 'draw', speed: 1 }));
      t.renderer.render(recapCmd({ action: 'pause' }));
      // The operator steps forward twice while the effect is still landing: both steps are kept,
      // not only the last one (#117 review).
      t.renderer.render(recapCmd({ action: 'step', delta: 1 }));
      t.renderer.render(recapCmd({ action: 'step', delta: 1 }));
      expect(t.last().recap).toBeNull();

      fake.land();
      await flush();
      expect(t.last().recap?.playing).toBe(false);
      // Each step reaches the view as its own screen with its own sequence number, in the order
      // they arrived, so the view moves the centered number once per step with its own clamping
      // (#117 review). The final screen repeats the last step, which the view applies only once.
      expect(
        t.screens.filter((screen) => screen.recap !== null).map((screen) => screen.recap?.step),
      ).toEqual([
        { delta: 1, seq: 1 },
        { delta: 1, seq: 2 },
        { delta: 1, seq: 2 },
      ]);
      expect(t.last().recap?.step).toEqual({ delta: 1, seq: 2 });
    });

    it('keeps the steps of a held recap in their arrival order, whatever their deltas', async () => {
      const fake = createFakeStage();
      const t = setup(en, fake.stage);
      t.renderer.render(sync(drawn()));
      t.renderer.render(effectStart(4, 10, 'B'));
      t.renderer.render({ type: 'effect-stop-request', payload: { round: 4 } });
      t.renderer.render(recapCmd({ action: 'start', order: 'draw', speed: 1 }));
      t.renderer.render(recapCmd({ action: 'pause' }));
      // Forward, back, forward while the recap waits: none is collapsed into the last delta
      // (#117 review).
      t.renderer.render(recapCmd({ action: 'step', delta: 1 }));
      t.renderer.render(recapCmd({ action: 'step', delta: -1 }));
      t.renderer.render(recapCmd({ action: 'step', delta: 1 }));

      fake.land();
      await flush();
      expect(
        t.screens.filter((screen) => screen.recap !== null).map((screen) => screen.recap?.step),
      ).toEqual([
        { delta: 1, seq: 1 },
        { delta: -1, seq: 2 },
        { delta: 1, seq: 3 },
        { delta: 1, seq: 3 },
      ]);
    });

    it('keeps a held recap across an undo that leaves draws, and starts it', async () => {
      const fake = createFakeStage();
      const t = setup(en, fake.stage);
      t.renderer.render(sync(drawn()));
      t.renderer.render(effectStart(4, 10, 'B'));
      t.renderer.render({ type: 'effect-stop-request', payload: { round: 4 } });
      t.renderer.render(recapCmd({ action: 'start', order: 'draw', speed: 1 }));
      expect(t.last().recap).toBeNull();

      // Undoing the timed-out draw shrinks the history while the effect is still landing (#117
      // review): the held request survives it and starts on the shortened list.
      t.renderer.render(
        sync(
          gameWith([
            [42, 'N'],
            [7, 'B'],
          ]),
        ),
      );
      const recap = t.last().recap;
      expect(recap?.items).toEqual([
        { number: 42, label: 'N' },
        { number: 7, label: 'B' },
      ]);
      expect(recap?.playing).toBe(true);
      expect(recap?.speed).toBe(1);

      fake.land();
      await flush();
      expect(t.last().recap?.items).toEqual(recap?.items);
    });

    it('drops a held recap when an undo empties the history', async () => {
      const fake = createFakeStage();
      const t = setup(en, fake.stage);
      t.renderer.render(sync(gameWith([[42, 'N']])));
      t.renderer.render(effectStart(2, 7, 'B'));
      t.renderer.render({ type: 'effect-stop-request', payload: { round: 2 } });
      t.renderer.render(recapCmd({ action: 'start', order: 'draw', speed: 1 }));
      expect(t.last().recap).toBeNull();

      // The undo empties the history: the recap has nothing left to show.
      t.renderer.render(sync(createGameState()));
      expect(t.last().recap).toBeNull();
      fake.land();
      await flush();
      expect(t.last().recap).toBeNull();
    });
  });
});
