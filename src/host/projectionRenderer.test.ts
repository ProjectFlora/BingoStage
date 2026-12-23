import { describe, expect, it, vi } from 'vitest';
import { createGameState, type GameState, recordDraw, setDisplayMode } from '../core';
import { en } from '../i18n/messages/en';
import { ja } from '../i18n/messages/ja';
import type { Messages } from '../i18n';
import { createProjectionRenderer, type ProjectionScreen } from './projectionRenderer';

function setup(messages: Messages = en) {
  const screens: ProjectionScreen[] = [];
  const onDisplayMode = vi.fn();
  const settle = vi.fn();
  const renderer = createProjectionRenderer({
    messages,
    show: (screen) => screens.push(screen),
    onDisplayMode,
    settle,
  });
  const last = (): ProjectionScreen => {
    const screen = screens.at(-1);
    if (screen === undefined) {
      throw new Error('nothing shown yet');
    }
    return screen;
  };
  return { renderer, screens, last, onDisplayMode, settle };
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
      digits: 2,
      board: null,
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
});
