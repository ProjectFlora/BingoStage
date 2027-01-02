import { describe, expect, it } from 'vitest';
import {
  changePool,
  createGameState,
  DEFAULT_SETTINGS,
  type DrawInput,
  drawnNumbers,
  type GameState,
  parseGameState,
  parseGameSettings,
  poolFromSettings,
  recordDraw,
  remainingCount,
  remainingNumbers,
  setDisplayMode,
  setReachReserved,
  undoLastDraw,
  updateSettings,
} from './gameState';
import { MAX_POOL_ENDPOINT } from './constants';

function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null) {
    for (const key of Object.keys(value)) {
      deepFreeze((value as Record<string, unknown>)[key]);
    }
    Object.freeze(value);
  }
  return value;
}

/** Runs a transition on a deep-frozen state and checks that the input did not change. */
function pure(state: GameState, transition: (s: GameState) => GameState): GameState {
  const snapshot = structuredClone(state);
  const next = transition(deepFreeze(state));
  expect(state).toEqual(snapshot);
  expect(next).not.toBe(state);
  return next;
}

const draw = (
  number: number,
  label: string | null,
  overrides: Partial<DrawInput> = {},
): DrawInput => ({
  number,
  label,
  timestamp: 1_700_000_000_000,
  effect: 'simple',
  reason: 'normal',
  ...overrides,
});

const roundTrip = (state: GameState): GameState =>
  parseGameState(JSON.parse(JSON.stringify(state)) as unknown);

describe('createGameState', () => {
  it('starts an empty game with the default pool and settings', () => {
    const state = createGameState();
    expect(state).toEqual({
      pool: { min: 1, max: 75, labels: ['B', 'I', 'N', 'G', 'O'] },
      history: [],
      reachReserved: false,
      settings: DEFAULT_SETTINGS,
      displayMode: 'effect',
    });
  });

  it('defaults the milestone effect to Kusudama and the other effect defaults to the reference effect', () => {
    const {
      milestoneEffect,
      fixedEffect,
      reachEffect,
      enabledEffects,
      milestoneInterval,
      reachMode,
    } = createGameState().settings;
    expect(milestoneEffect).toBe('kusudama');
    expect(fixedEffect).toBe('simple');
    expect(reachEffect).toBe('simple');
    expect(enabledEffects).toEqual(['simple']);
    expect(milestoneInterval).toBeNull();
    expect(reachMode).toBe('effect');
  });

  it('merges the given settings over the defaults', () => {
    const state = createGameState({ settings: { effectMode: 'random', volume: 0.5 } });
    expect(state.settings).toEqual({ ...DEFAULT_SETTINGS, effectMode: 'random', volume: 0.5 });
  });

  it('stores a custom pool, with labels normalized to null when omitted', () => {
    expect(createGameState({ pool: { min: 1, max: 90 } }).pool).toEqual({
      min: 1,
      max: 90,
      labels: null,
    });
  });

  it('derives the pool from the settings when none is given (#38)', () => {
    expect(
      createGameState({ settings: { poolMin: 100, poolMax: 199, columnLabels: false } }).pool,
    ).toEqual({ min: 100, max: 199, labels: null });
    expect(createGameState({ settings: { poolMin: 1, poolMax: 20 } }).pool).toEqual({
      min: 1,
      max: 20,
      labels: ['B', 'I', 'N', 'G', 'O'],
    });
  });

  it('lets an explicit pool win over the settings (#38)', () => {
    expect(
      createGameState({
        settings: { poolMin: 100, poolMax: 199 },
        pool: { min: 10, max: 14, labels: ['A'] },
      }).pool,
    ).toEqual({ min: 10, max: 14, labels: ['A'] });
  });

  it('copies the pool labels, so later changes to the input do not leak in', () => {
    const labels = ['A', 'B'];
    const state = createGameState({ pool: { min: 1, max: 4, labels } });
    labels[0] = 'Z';
    expect(state.pool.labels).toEqual(['A', 'B']);
  });

  it('rejects invalid settings and pools', () => {
    expect(() => createGameState({ settings: { volume: 2 } })).toThrow(RangeError);
    expect(() => createGameState({ pool: { min: 10, max: 1 } })).toThrow(RangeError);
    expect(() => createGameState({ pool: { min: 1, max: 10, labels: ['A', 'B', 'C'] } })).toThrow(
      RangeError,
    );
  });

  it('rejects sparse enabledEffects and pool labels', () => {
    const enabledEffects = Array<string>(2);
    enabledEffects[0] = 'simple';
    expect(() => createGameState({ settings: { enabledEffects } })).toThrow(RangeError);
    const labels = Array<string>(2);
    labels[0] = 'A';
    expect(() => createGameState({ pool: { min: 1, max: 2, labels } })).toThrow(RangeError);
  });
});

describe('recordDraw', () => {
  it('appends draws in order with 1-based rounds', () => {
    let state = createGameState();
    state = pure(state, (s) => recordDraw(s, draw(7, 'B', { timestamp: 10 })));
    state = pure(state, (s) =>
      recordDraw(s, draw(50, 'G', { timestamp: 20, effect: 'slot', reason: 'milestone' })),
    );
    expect(state.history).toEqual([
      { number: 7, label: 'B', round: 1, timestamp: 10, effect: 'simple', reason: 'normal' },
      { number: 50, label: 'G', round: 2, timestamp: 20, effect: 'slot', reason: 'milestone' },
    ]);
    expect(drawnNumbers(state)).toEqual([7, 50]);
  });

  it('records a label of null for a pool without labels', () => {
    const state = recordDraw(createGameState({ pool: { min: 1, max: 90 } }), draw(90, null));
    expect(state.history[0]?.label).toBeNull();
  });

  it('clears the reach reservation on a reach draw', () => {
    const reserved = setReachReserved(createGameState(), true);
    const next = pure(reserved, (s) =>
      recordDraw(s, draw(1, 'B', { reason: 'reach', effect: 'fireworks' })),
    );
    expect(next.reachReserved).toBe(false);
  });

  it('keeps the reach reservation on other draws', () => {
    const reserved = setReachReserved(createGameState(), true);
    expect(recordDraw(reserved, draw(1, 'B')).reachReserved).toBe(true);
    expect(recordDraw(reserved, draw(1, 'B', { reason: 'milestone' })).reachReserved).toBe(true);
  });

  it('rejects a number already drawn', () => {
    const state = recordDraw(createGameState(), draw(5, 'B'));
    expect(() => recordDraw(state, draw(5, 'B'))).toThrow(RangeError);
  });

  it('rejects numbers outside the pool or not integers', () => {
    const state = createGameState();
    expect(() => recordDraw(state, draw(0, 'B'))).toThrow(RangeError);
    expect(() => recordDraw(state, draw(76, 'O'))).toThrow(RangeError);
    expect(() => recordDraw(state, draw(1.5, 'B'))).toThrow(RangeError);
    expect(() => recordDraw(state, draw(Number.NaN, 'B'))).toThrow(RangeError);
  });

  it('rejects a label that does not match the pool', () => {
    const state = createGameState();
    expect(() => recordDraw(state, draw(16, 'B'))).toThrow(RangeError);
    expect(() => recordDraw(state, draw(16, null))).toThrow(RangeError);
    expect(() => recordDraw(createGameState({ pool: { min: 1, max: 90 } }), draw(1, 'B'))).toThrow(
      RangeError,
    );
  });

  it('rejects invalid timestamps, effects, and reasons', () => {
    const state = createGameState();
    expect(() => recordDraw(state, draw(1, 'B', { timestamp: -1 }))).toThrow(RangeError);
    expect(() => recordDraw(state, draw(1, 'B', { timestamp: Number.POSITIVE_INFINITY }))).toThrow(
      RangeError,
    );
    expect(() => recordDraw(state, draw(1, 'B', { effect: '' }))).toThrow(RangeError);
    expect(() =>
      recordDraw(state, draw(1, 'B', { reason: 'bonus' as DrawInput['reason'] })),
    ).toThrow(RangeError);
  });

  it('ignores a round passed in by the caller', () => {
    const input = { ...draw(1, 'B'), round: 99 } as DrawInput;
    expect(recordDraw(createGameState(), input).history[0]?.round).toBe(1);
  });
});

describe('undoLastDraw', () => {
  it('removes only the last draw and returns its number to the pool', () => {
    const one = recordDraw(createGameState(), draw(7, 'B'));
    const two = recordDraw(one, draw(50, 'G', { effect: 'slot', reason: 'milestone' }));
    const undone = pure(two, undoLastDraw);
    expect(undone).toEqual(one);
    expect(drawnNumbers(undone)).toEqual([7]);
    expect(remainingCount(undone)).toBe(74);
    expect(remainingNumbers(undone)).toContain(50);
  });

  it('takes back one draw per call, down to an empty game', () => {
    const empty = createGameState();
    const two = recordDraw(recordDraw(empty, draw(7, 'B')), draw(50, 'G'));
    expect(undoLastDraw(undoLastDraw(two))).toEqual(empty);
  });

  it('lets the same number be drawn again, in the same round', () => {
    const one = recordDraw(createGameState(), draw(7, 'B'));
    const undone = undoLastDraw(recordDraw(one, draw(50, 'G')));
    expect(recordDraw(undone, draw(50, 'G')).history.at(-1)).toMatchObject({
      number: 50,
      round: 2,
    });
  });

  it('restores the reach reservation that a reach draw used up', () => {
    const reserved = setReachReserved(createGameState(), true);
    const drawn = recordDraw(reserved, draw(1, 'B', { reason: 'reach', effect: 'fireworks' }));
    expect(drawn.reachReserved).toBe(false);
    expect(pure(drawn, undoLastDraw).reachReserved).toBe(true);
  });

  it('keeps the reach reservation as it is for other draws', () => {
    for (const reason of ['normal', 'milestone'] as const) {
      const drawn = recordDraw(createGameState(), draw(1, 'B', { reason }));
      expect(undoLastDraw(drawn).reachReserved).toBe(false);
      expect(undoLastDraw(setReachReserved(drawn, true)).reachReserved).toBe(true);
    }
  });

  it('keeps the pool, the settings, and the display mode', () => {
    const start = createGameState({ pool: { min: 1, max: 90 }, settings: { muted: true } });
    const drawn = setDisplayMode(recordDraw(start, draw(90, null)), 'board');
    expect(undoLastDraw(drawn)).toEqual(setDisplayMode(start, 'board'));
  });

  it('gives a state that survives a JSON round trip', () => {
    const two = recordDraw(recordDraw(createGameState(), draw(7, 'B')), draw(50, 'G'));
    const undone = undoLastDraw(two);
    expect(roundTrip(undone)).toEqual(undone);
  });

  it('rejects a game without draws', () => {
    expect(() => undoLastDraw(createGameState())).toThrow(RangeError);
  });
});

describe('setReachReserved', () => {
  it('reserves and cancels the reach effect', () => {
    const reserved = pure(createGameState(), (s) => setReachReserved(s, true));
    expect(reserved.reachReserved).toBe(true);
    expect(pure(reserved, (s) => setReachReserved(s, false)).reachReserved).toBe(false);
  });

  it('rejects non-boolean values', () => {
    expect(() => setReachReserved(createGameState(), 1 as unknown as boolean)).toThrow(RangeError);
  });
});

describe('remainingCount', () => {
  it('counts the whole pool before the first draw', () => {
    expect(remainingCount(createGameState())).toBe(75);
  });

  it('counts down with each draw', () => {
    const state = recordDraw(recordDraw(createGameState(), draw(7, 'B')), draw(50, 'G'));
    expect(remainingCount(state)).toBe(73);
  });

  it('counts a pool without labels that does not start at 1', () => {
    const pool = { min: 10, max: 19 };
    expect(remainingCount(createGameState({ pool }))).toBe(10);
    expect(remainingCount(recordDraw(createGameState({ pool }), draw(19, null)))).toBe(9);
  });

  it('reaches zero when every number is drawn', () => {
    let state = createGameState({ pool: { min: 1, max: 3 } });
    for (const n of [2, 3, 1]) {
      state = recordDraw(state, draw(n, null));
    }
    expect(remainingCount(state)).toBe(0);
  });
});

describe('remainingNumbers', () => {
  it('lists the whole pool in ascending order before the first draw', () => {
    expect(remainingNumbers(createGameState({ pool: { min: 1, max: 5 } }))).toEqual([
      1, 2, 3, 4, 5,
    ]);
  });

  it('leaves out the drawn numbers', () => {
    const state = recordDraw(
      recordDraw(createGameState({ pool: { min: 1, max: 5 } }), draw(4, null)),
      draw(2, null),
    );
    expect(remainingNumbers(state)).toEqual([1, 3, 5]);
  });

  it('lists a pool without labels that does not start at 1', () => {
    const pool = { min: 10, max: 12 };
    expect(remainingNumbers(createGameState({ pool }))).toEqual([10, 11, 12]);
    expect(remainingNumbers(recordDraw(createGameState({ pool }), draw(11, null)))).toEqual([
      10, 12,
    ]);
  });

  it('is empty when every number is drawn', () => {
    let state = createGameState({ pool: { min: 1, max: 2 } });
    for (const n of [2, 1]) {
      state = recordDraw(state, draw(n, null));
    }
    expect(remainingNumbers(state)).toEqual([]);
  });
});

describe('setDisplayMode', () => {
  it('switches between the effect view and the board', () => {
    const board = pure(createGameState(), (s) => setDisplayMode(s, 'board'));
    expect(board.displayMode).toBe('board');
    expect(pure(board, (s) => setDisplayMode(s, 'effect')).displayMode).toBe('effect');
  });

  it('rejects unknown modes', () => {
    expect(() => setDisplayMode(createGameState(), 'grid' as 'board')).toThrow(RangeError);
  });
});

describe('updateSettings', () => {
  it('changes the given settings and keeps the others', () => {
    const next = pure(createGameState(), (s) =>
      updateSettings(s, {
        effectMode: 'random',
        enabledEffects: ['slot', 'roulette'],
        milestoneInterval: 10,
        milestoneEffect: 'kusudama',
        muted: true,
      }),
    );
    expect(next.settings).toEqual({
      ...DEFAULT_SETTINGS,
      effectMode: 'random',
      enabledEffects: ['slot', 'roulette'],
      milestoneInterval: 10,
      milestoneEffect: 'kusudama',
      muted: true,
    });
  });

  it('keeps the history, reservation, and display mode', () => {
    const state = setDisplayMode(
      setReachReserved(recordDraw(createGameState(), draw(1, 'B')), true),
      'board',
    );
    const next = updateSettings(state, { volume: 0 });
    expect(next.history).toBe(state.history);
    expect(next.reachReserved).toBe(true);
    expect(next.displayMode).toBe('board');
  });

  it.each([
    ['effectMode', 'shuffle'],
    ['fixedEffect', ''],
    ['enabledEffects', []],
    ['enabledEffects', ['slot', 'slot']],
    ['enabledEffects', ['slot', '']],
    ['milestoneInterval', 7],
    ['milestoneInterval', 0],
    ['milestoneEffect', ''],
    ['reachMode', 'glow'],
    ['reachEffect', 42],
    ['minSpinMs', -1],
    ['minSpinMs', 1.5],
    ['volume', -0.1],
    ['volume', 1.1],
    ['volume', Number.NaN],
    ['muted', 'yes'],
    ['poolMin', 76],
    ['poolMin', 75],
    ['poolMin', 0],
    ['poolMin', 1.5],
    ['poolMax', 1.5],
    ['columnLabels', 'yes'],
    ['boardTextSize', 'huge'],
    ['boardTextSize', 2],
  ])('rejects %s = %j', (key, value) => {
    expect(() => updateSettings(createGameState(), { [key]: value } as never)).toThrow(RangeError);
  });

  it('rejects sparse enabledEffects', () => {
    const enabledEffects = Array<string>(2);
    enabledEffects[0] = 'simple';
    expect(() => updateSettings(createGameState(), { enabledEffects })).toThrow(RangeError);
  });

  it('accepts the boundary values', () => {
    const next = updateSettings(createGameState(), {
      milestoneInterval: 25,
      minSpinMs: 0,
      volume: 0,
    });
    expect(next.settings.milestoneInterval).toBe(25);
    expect(
      updateSettings(next, { milestoneInterval: null, volume: 1 }).settings.milestoneInterval,
    ).toBeNull();
  });

  it('changes the reach mode and keeps the reach effect', () => {
    const next = updateSettings(createGameState(), { reachMode: 'highlight' });
    expect(next.settings.reachMode).toBe('highlight');
    expect(next.settings.reachEffect).toBe(DEFAULT_SETTINGS.reachEffect);
  });
});

describe('pool settings (#38)', () => {
  it('poolFromSettings builds the configured pool', () => {
    expect(poolFromSettings(DEFAULT_SETTINGS)).toEqual({
      min: 1,
      max: 75,
      labels: ['B', 'I', 'N', 'G', 'O'],
    });
    expect(poolFromSettings({ poolMin: 10, poolMax: 59, columnLabels: false })).toEqual({
      min: 10,
      max: 59,
      labels: null,
    });
  });

  it('parseGameSettings fills the pool defaults for settings saved before them', () => {
    const legacy: Record<string, unknown> = { ...DEFAULT_SETTINGS };
    delete legacy.poolMin;
    delete legacy.poolMax;
    delete legacy.columnLabels;
    expect(parseGameSettings(legacy)).toEqual(DEFAULT_SETTINGS);
  });

  it('rejects a pool above the engine limit, labels aside', () => {
    // 10,001 numbers exceed MAX_POOL_SIZE; the labels are off so the size is the only fault.
    expect(() =>
      parseGameSettings({ ...DEFAULT_SETTINGS, poolMin: 1, poolMax: 10_001, columnLabels: false }),
    ).toThrow(RangeError);
  });

  it('rejects a labeled pool that does not split into equal columns', () => {
    expect(() => parseGameSettings({ ...DEFAULT_SETTINGS, poolMax: 77 })).toThrow(RangeError);
    expect(() =>
      parseGameSettings({ ...DEFAULT_SETTINGS, poolMin: 1, poolMax: 77, columnLabels: true }),
    ).toThrow(RangeError);
    // The same size without labels is valid.
    expect(
      parseGameSettings({ ...DEFAULT_SETTINGS, poolMax: 77, columnLabels: false }).poolMax,
    ).toBe(77);
  });

  it('rejects stored endpoints the operator inputs reject', () => {
    // Below 1, and equal endpoints (#38 review): the settings apply the same endpoint rules as
    // the inputs, while the explicit PoolConfig API keeps its wider domain.
    expect(() =>
      parseGameSettings({ ...DEFAULT_SETTINGS, poolMin: 0, poolMax: 5, columnLabels: false }),
    ).toThrow(RangeError);
    expect(() =>
      parseGameSettings({ ...DEFAULT_SETTINGS, poolMin: 5, poolMax: 5, columnLabels: false }),
    ).toThrow(RangeError);
  });

  it('rejects stored endpoints beyond the largest supported number', () => {
    // Nine digits is the board paging's limit; both endpoints stay within it (#38 review).
    expect(() =>
      parseGameSettings({
        ...DEFAULT_SETTINGS,
        poolMin: 999_999_995,
        poolMax: 1_000_000_000,
        columnLabels: false,
      }),
    ).toThrow(RangeError);
    // A small pool far above the cap fails on the endpoint, not on the size.
    expect(() =>
      parseGameSettings({
        ...DEFAULT_SETTINGS,
        poolMin: 1_000_000_000_000_000,
        poolMax: 1_000_000_000_000_074,
        columnLabels: false,
      }),
    ).toThrow(RangeError);
    // The cap itself is within the rules.
    expect(
      parseGameSettings({
        ...DEFAULT_SETTINGS,
        poolMin: 999_999_990,
        poolMax: MAX_POOL_ENDPOINT,
        columnLabels: false,
      }).poolMax,
    ).toBe(MAX_POOL_ENDPOINT);
  });
});

describe('changePool', () => {
  it('replaces the pool of a game that has drawn nothing', () => {
    const state = pure(createGameState(), (s) => changePool(s, { min: 100, max: 199 }));
    expect(state.pool).toEqual({ min: 100, max: 199, labels: null });
    expect(state.history).toEqual([]);
  });

  it('keeps the settings and the rest of the state', () => {
    const reserved = setReachReserved(createGameState({ settings: { volume: 0.5 } }), true);
    const next = changePool(reserved, { min: 1, max: 20 });
    expect(next.settings).toBe(reserved.settings);
    expect(next.reachReserved).toBe(true);
    expect(next.displayMode).toBe(reserved.displayMode);
  });

  it('rejects a game with draws', () => {
    const drawn = recordDraw(createGameState(), draw(7, 'B'));
    expect(() => changePool(drawn, { min: 1, max: 90 })).toThrow(RangeError);
  });

  it('rejects an invalid pool', () => {
    expect(() => changePool(createGameState(), { min: 10, max: 1 })).toThrow(RangeError);
    expect(() => changePool(createGameState(), { min: 1, max: 10, labels: [] })).toThrow(
      RangeError,
    );
    expect(() =>
      changePool(createGameState(), { min: 1, max: 2, labels: ['A', 'B', 'C'] }),
    ).toThrow(RangeError);
  });
});

describe('parseGameSettings', () => {
  it('returns the given settings, validated', () => {
    expect(parseGameSettings(DEFAULT_SETTINGS)).toEqual(DEFAULT_SETTINGS);
    expect(parseGameSettings({ ...DEFAULT_SETTINGS, effectMode: 'random', volume: 0.5 })).toEqual({
      ...DEFAULT_SETTINGS,
      effectMode: 'random',
      volume: 0.5,
    });
  });

  it('drops unknown fields', () => {
    expect(parseGameSettings({ ...DEFAULT_SETTINGS, extra: 1 })).toEqual(DEFAULT_SETTINGS);
  });

  it('does not keep references to the input', () => {
    const input: Record<string, unknown> = { ...DEFAULT_SETTINGS, enabledEffects: ['simple'] };
    const settings = parseGameSettings(input);
    (input.enabledEffects as string[]).push('slot');
    expect(settings.enabledEffects).toEqual(['simple']);
  });

  it('rejects values that are not objects', () => {
    for (const value of [null, undefined, 42, 'settings', []]) {
      expect(() => parseGameSettings(value)).toThrow(RangeError);
    }
  });

  it.each([
    ['effectMode', 'shuffle'],
    ['fixedEffect', ''],
    ['enabledEffects', []],
    ['enabledEffects', ['slot', 'slot']],
    ['milestoneInterval', 7],
    ['milestoneEffect', ''],
    ['reachMode', 'glow'],
    ['reachEffect', 42],
    ['minSpinMs', -1],
    ['volume', -0.1],
    ['volume', 1.1],
    ['muted', 'yes'],
    ['poolMin', 76],
    ['poolMax', 1.5],
    ['columnLabels', 'yes'],
    ['boardTextSize', 'huge'],
    ['boardTextSize', 2],
  ])('rejects %s = %j', (key, value) => {
    expect(() => parseGameSettings({ ...DEFAULT_SETTINGS, [key]: value } as never)).toThrow(
      RangeError,
    );
  });

  it('reads settings saved before reachMode existed as the default', () => {
    const legacy: Record<string, unknown> = { ...DEFAULT_SETTINGS };
    delete legacy.reachMode;
    expect(parseGameSettings(legacy)).toEqual(DEFAULT_SETTINGS);
  });

  it('defaults a saved record without boardTextSize to the standard size (#118)', () => {
    const legacy: Record<string, unknown> = { ...DEFAULT_SETTINGS };
    delete legacy.boardTextSize;
    expect(parseGameSettings(legacy)).toEqual(DEFAULT_SETTINGS);
    expect(parseGameSettings({ ...legacy, boardTextSize: 'large' }).boardTextSize).toBe('large');
  });
});

describe('JSON round-trip', () => {
  function busyState(): GameState {
    let state = createGameState({
      settings: {
        effectMode: 'random',
        enabledEffects: ['slot', 'roulette', 'drum'],
        milestoneInterval: 5,
        milestoneEffect: 'kusudama',
        reachEffect: 'fireworks',
        minSpinMs: 3500,
        volume: 0.35,
        muted: true,
      },
    });
    state = recordDraw(state, draw(3, 'B', { timestamp: 1000, effect: 'slot' }));
    state = setReachReserved(state, true);
    state = recordDraw(
      state,
      draw(61, 'O', { timestamp: 2000, effect: 'fireworks', reason: 'reach' }),
    );
    state = recordDraw(
      state,
      draw(33, 'N', { timestamp: 3000, effect: 'kusudama', reason: 'milestone' }),
    );
    state = setReachReserved(state, true);
    return setDisplayMode(state, 'board');
  }

  it('restores every field without loss', () => {
    const state = busyState();
    expect(roundTrip(state)).toEqual(state);
  });

  it('restores a new game and a pool without labels', () => {
    expect(roundTrip(createGameState())).toEqual(createGameState());
    const unlabeled = recordDraw(createGameState({ pool: { min: 1, max: 90 } }), draw(12, null));
    expect(roundTrip(unlabeled)).toEqual(unlabeled);
  });

  it('accepts a state whose pool has no labels field', () => {
    const json = JSON.parse(
      JSON.stringify(createGameState({ pool: { min: 1, max: 90 } })),
    ) as Record<string, unknown>;
    json.pool = { min: 1, max: 90 };
    expect(parseGameState(json).pool).toEqual({ min: 1, max: 90, labels: null });
  });

  it('drops unknown fields', () => {
    const json = { ...structuredClone(busyState()), extra: 1 };
    expect(parseGameState(json)).toEqual(busyState());
  });

  it('keeps recording draws after a restore', () => {
    const restored = roundTrip(busyState());
    const next = recordDraw(restored, draw(75, 'O'));
    expect(next.history.at(-1)?.round).toBe(4);
    expect(() => recordDraw(restored, draw(61, 'O'))).toThrow(RangeError);
  });
});

describe('parseGameState', () => {
  type Mutable = Record<string, unknown> & {
    history: Record<string, unknown>[];
    settings: Record<string, unknown>;
  };

  function validJson(): Mutable {
    let state = createGameState();
    state = recordDraw(state, draw(1, 'B'));
    state = recordDraw(state, draw(20, 'I'));
    return JSON.parse(JSON.stringify(state)) as Mutable;
  }

  it('rejects values that are not objects', () => {
    for (const value of [null, undefined, 42, 'state', []]) {
      expect(() => parseGameState(value)).toThrow(RangeError);
    }
  });

  it.each(['pool', 'history', 'reachReserved', 'settings', 'displayMode'])(
    'rejects a missing %s',
    (key) => {
      const json = validJson();
      delete json[key];
      expect(() => parseGameState(json)).toThrow(RangeError);
    },
  );

  it('rejects wrong types', () => {
    const cases: ((json: Mutable) => void)[] = [
      (j) => ((j as Record<string, unknown>).history = {}),
      (j) => (j.reachReserved = 'false'),
      (j) => (j.displayMode = 'grid'),
      (j) => (j.pool = { min: '1', max: 75 }),
      (j) => (j.pool = { min: 1, max: 75, labels: [1, 2, 3, 4, 5] }),
      (j) => ((j as Record<string, unknown>).settings = null),
      (j) => (j.settings.volume = '1'),
      (j) => ((j.history as unknown[])[0] = 'draw'),
      (j) => (j.history[0]!.timestamp = '1000'),
    ];
    for (const mutate of cases) {
      const json = validJson();
      mutate(json);
      expect(() => parseGameState(json)).toThrow(RangeError);
    }
  });

  it('rejects an inconsistent history', () => {
    const cases: ((json: Mutable) => void)[] = [
      (j) => (j.history[1]!.round = 3),
      (j) => (j.history[0]!.round = 0),
      (j) => delete j.history[0]!.round,
      (j) => j.history.reverse(),
      (j) => (j.history[1]!.number = 1),
      (j) => (j.history[1]!.label = 'B'),
      (j) => (j.history[1]!.number = 80),
    ];
    for (const mutate of cases) {
      const json = validJson();
      mutate(json);
      expect(() => parseGameState(json)).toThrow(RangeError);
    }
  });

  it('rejects sparse arrays', () => {
    const sparseLabels = Array<string>(2);
    sparseLabels[0] = 'A';
    const cases: ((json: Mutable) => void)[] = [
      (j) => (j.history.length = 3),
      (j) => ((j.settings.enabledEffects as string[]).length = 2),
      (j) => (j.pool = { min: 1, max: 2, labels: sparseLabels }),
    ];
    for (const mutate of cases) {
      const json = validJson();
      mutate(json);
      expect(() => parseGameState(json)).toThrow(RangeError);
    }
  });

  it('does not keep references to the input', () => {
    const json = validJson();
    const state = parseGameState(json);
    json.history[0]!.number = 99;
    (json.settings.enabledEffects as string[]).push('slot');
    expect(state.history[0]?.number).toBe(1);
    expect(state.settings.enabledEffects).toEqual(['simple']);
  });
});
