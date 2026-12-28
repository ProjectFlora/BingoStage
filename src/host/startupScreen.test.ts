import { describe, expect, it, vi } from 'vitest';
import {
  createGameState,
  DEFAULT_POOL_CONFIG,
  labelForNumber,
  recordDraw,
  type GameState,
  type LoadResult,
  updateSettings,
} from '../core';
import {
  applyStartupDecision,
  resolveStartupChoice,
  resolveStartupState,
  startupContent,
} from './startupScreen';

const SAVED_AT = 1_700_000_000_000;

function draw(state: GameState, number: number): GameState {
  return recordDraw(state, {
    number,
    label: labelForNumber(DEFAULT_POOL_CONFIG, number) ?? '',
    timestamp: SAVED_AT,
    effect: 'simple',
    reason: 'normal',
  });
}

/** A game with one draw recorded, number 7. */
function savedGame(): GameState {
  return draw(createGameState(), 7);
}

const loaded = (state: GameState = savedGame()): LoadResult => ({
  status: 'loaded',
  state,
  savedAt: SAVED_AT,
});

describe('startupContent', () => {
  it('shows nothing for an empty storage', () => {
    expect(startupContent({ status: 'empty' })).toEqual({ saved: null, reset: null });
  });

  it('shows nothing when the storage cannot be read', () => {
    expect(startupContent({ status: 'unavailable' })).toEqual({ saved: null, reset: null });
  });

  it('reports the progress of a loaded game', () => {
    expect(startupContent(loaded())).toEqual({
      saved: { rounds: 1, lastNumber: 7, savedAt: SAVED_AT },
      reset: null,
    });
  });

  it('reports the round count and the last number of a longer game', () => {
    let state = createGameState();
    for (const number of [7, 20, 33]) {
      state = draw(state, number);
    }
    expect(startupContent(loaded(state))).toEqual({
      saved: { rounds: 3, lastNumber: 33, savedAt: SAVED_AT },
      reset: null,
    });
  });

  it('reports no last number for a game without draws', () => {
    expect(startupContent(loaded(createGameState()))).toEqual({
      saved: { rounds: 0, lastNumber: null, savedAt: SAVED_AT },
      reset: null,
    });
  });

  it('reports a discarded game that was backed up', () => {
    expect(startupContent({ status: 'reset', reason: 'corrupt', backedUp: true })).toEqual({
      saved: null,
      reset: { reason: 'corrupt', backedUp: true },
    });
  });

  it('reports a discarded game that could not be backed up', () => {
    expect(
      startupContent({ status: 'reset', reason: 'unsupported-version', backedUp: false }),
    ).toEqual({
      saved: null,
      reset: { reason: 'unsupported-version', backedUp: false },
    });
  });
});

describe('resolveStartupChoice', () => {
  it('continues the saved game in two-window mode', () => {
    const state = savedGame();
    expect(resolveStartupChoice('resume', loaded(state))).toEqual({
      mode: 'two-window',
      state,
      cleared: false,
    });
  });

  it('starts a new game instead of resuming when the save is gone', () => {
    // The Resume button only exists for a loaded game; this keeps the choice well defined.
    expect(resolveStartupChoice('resume', { status: 'empty' })).toEqual({
      mode: 'two-window',
      state: null,
      cleared: false,
    });
  });

  it('discards the saved game and starts a new one', () => {
    expect(resolveStartupChoice('new', loaded())).toEqual({
      mode: 'two-window',
      state: null,
      cleared: true,
    });
  });

  it('continues the saved game in two-window mode', () => {
    const state = savedGame();
    expect(resolveStartupChoice('two-window', loaded(state))).toEqual({
      mode: 'two-window',
      state,
      cleared: false,
    });
  });

  it('continues the saved game in single-screen mode', () => {
    const state = savedGame();
    expect(resolveStartupChoice('single', loaded(state))).toEqual({
      mode: 'single',
      state,
      cleared: false,
    });
  });

  it('starts a new game in either mode when nothing is saved', () => {
    expect(resolveStartupChoice('two-window', { status: 'empty' })).toEqual({
      mode: 'two-window',
      state: null,
      cleared: false,
    });
    expect(resolveStartupChoice('single', { status: 'unavailable' })).toEqual({
      mode: 'single',
      state: null,
      cleared: false,
    });
  });
});

describe('applyStartupDecision', () => {
  it('starts the session when the discard succeeds', () => {
    const clear = vi.fn(() => true);
    expect(applyStartupDecision({ mode: 'two-window', state: null, cleared: true }, clear)).toBe(
      'started',
    );
    expect(clear).toHaveBeenCalledOnce();
  });

  it('keeps the screen when the discard fails', () => {
    const clear = vi.fn(() => false);
    expect(applyStartupDecision({ mode: 'two-window', state: null, cleared: true }, clear)).toBe(
      'clear-failed',
    );
  });

  it('starts without touching storage when nothing must be discarded', () => {
    const clear = vi.fn(() => false);
    expect(applyStartupDecision({ mode: 'single', state: null, cleared: false }, clear)).toBe(
      'started',
    );
    expect(clear).not.toHaveBeenCalled();
  });
});

describe('resolveStartupState (#95)', () => {
  const settings = { ...createGameState().settings, volume: 0.3, minSpinMs: 5000 };
  const stored = { status: 'loaded', settings } as const;

  it('continues the saved game with its own settings', () => {
    const load = loaded(updateSettings(savedGame(), { volume: 0.7 }));
    const state = resolveStartupState(resolveStartupChoice('resume', load), load, stored);
    expect(state.history).toHaveLength(1);
    expect(state.settings.volume).toBe(0.7);
  });

  it('starts a new game with the saved settings', () => {
    const load = loaded();
    const state = resolveStartupState(resolveStartupChoice('new', load), load, stored);
    expect(state).toEqual(createGameState({ settings }));
  });

  it.each(['two-window', 'single'] as const)(
    'keeps the saved settings when the saved game was unreadable (%s)',
    (choice) => {
      const load: LoadResult = { status: 'reset', reason: 'corrupt', backedUp: true };
      const state = resolveStartupState(resolveStartupChoice(choice, load), load, stored);
      expect(state).toEqual(createGameState({ settings }));
    },
  );

  it.each(['empty', 'corrupt', 'unavailable'] as const)(
    'falls back to the settings of the discarded game when the saved settings are %s',
    (status) => {
      const load = loaded(updateSettings(savedGame(), { volume: 0.7 }));
      const state = resolveStartupState(resolveStartupChoice('new', load), load, { status });
      expect(state.history).toEqual([]);
      expect(state.settings.volume).toBe(0.7);
    },
  );

  it('uses the defaults when nothing is saved', () => {
    const load: LoadResult = { status: 'empty' };
    const state = resolveStartupState(resolveStartupChoice('two-window', load), load, {
      status: 'empty',
    });
    expect(state).toEqual(createGameState());
  });
});
