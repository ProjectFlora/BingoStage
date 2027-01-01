import { describe, expect, it } from 'vitest';
import { isMilestoneRound, previewNextEffect, selectEffect } from './effectSelection';
import {
  createGameState,
  type DrawReason,
  type EffectId,
  type GameSettings,
  type GameState,
  MILESTONE_INTERVALS,
  recordDraw,
  setReachReserved,
} from './gameState';
import type { RandomSource } from './random';

/** A random source that returns the given values in order and fails when it runs out. */
function scripted(...values: number[]): RandomSource & { readonly used: () => number } {
  let next = 0;
  return {
    nextUint32() {
      if (next >= values.length) {
        throw new Error('the random source ran out of values');
      }
      return values[next++] as number;
    },
    used: () => next,
  };
}

/** A random source that must not be used. */
const unusedRandom: RandomSource = {
  nextUint32() {
    throw new Error('the random source must not be used');
  },
};

/** A seeded pseudo-random source (mulberry32), for checks over many rounds. */
function seeded(seed: number): RandomSource {
  let a = seed >>> 0;
  return {
    nextUint32() {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return (t ^ (t >>> 14)) >>> 0;
    },
  };
}

/** A game with no labels, so draws need no label bookkeeping. */
function game(settings: Partial<GameSettings> = {}): GameState {
  return createGameState({ pool: { min: 1, max: 100 }, settings });
}

/** Records `count` draws with the given effect and reason. */
function withDraws(
  state: GameState,
  count: number,
  effect: EffectId = 'simple',
  reason: DrawReason = 'normal',
): GameState {
  let next = state;
  for (let i = 0; i < count; i++) {
    next = recordDraw(next, {
      number: next.history.length + 1,
      label: null,
      timestamp: 0,
      effect,
      reason,
    });
  }
  return next;
}

/** Plays `rounds` rounds, selecting and recording each, and returns the final state. */
function play(state: GameState, rounds: number, random: RandomSource): GameState {
  let next = state;
  for (let i = 0; i < rounds; i++) {
    const selection = selectEffect(next, random);
    next = recordDraw(next, {
      number: next.history.length + 1,
      label: null,
      timestamp: 0,
      ...selection,
    });
  }
  return next;
}

const RANDOM_SETTINGS: Partial<GameSettings> = {
  effectMode: 'random',
  enabledEffects: ['slot', 'roulette', 'drum'],
};

describe('selectEffect: fixed mode', () => {
  it('always returns the fixed effect as a normal draw', () => {
    let state = game({ fixedEffect: 'slot', enabledEffects: ['roulette', 'drum'] });
    for (let round = 1; round <= 10; round++) {
      expect(selectEffect(state, unusedRandom)).toEqual({ effect: 'slot', reason: 'normal' });
      state = withDraws(state, 1, 'slot');
    }
  });
});

describe('selectEffect: random mode', () => {
  it('picks from the enabled effects with the random source', () => {
    const state = game(RANDOM_SETTINGS);
    expect(selectEffect(state, scripted(0))).toEqual({ effect: 'slot', reason: 'normal' });
    expect(selectEffect(state, scripted(1))).toEqual({ effect: 'roulette', reason: 'normal' });
    expect(selectEffect(state, scripted(2))).toEqual({ effect: 'drum', reason: 'normal' });
  });

  it('leaves out the previous effect when two or more are enabled', () => {
    const state = withDraws(game(RANDOM_SETTINGS), 1, 'slot');
    // Candidates are roulette and drum.
    expect(selectEffect(state, scripted(0)).effect).toBe('roulette');
    expect(selectEffect(state, scripted(1)).effect).toBe('drum');
  });

  it('leaves out the previous effect even when a milestone or reach effect played it', () => {
    const state = withDraws(game(RANDOM_SETTINGS), 1, 'drum', 'reach');
    expect(selectEffect(state, scripted(0)).effect).toBe('slot');
    expect(selectEffect(state, scripted(1)).effect).toBe('roulette');
  });

  it('keeps every enabled effect as a candidate when the previous effect is not enabled', () => {
    const state = withDraws(game(RANDOM_SETTINGS), 1, 'fireworks');
    expect(selectEffect(state, scripted(2)).effect).toBe('drum');
  });

  it('with two enabled effects, alternates between them without using the random source', () => {
    const state = withDraws(game({ effectMode: 'random', enabledEffects: ['a', 'b'] }), 1, 'a');
    expect(selectEffect(state, unusedRandom)).toEqual({ effect: 'b', reason: 'normal' });
  });

  it('never plays the same effect twice in a row over many rounds', () => {
    const state = play(game(RANDOM_SETTINGS), 100, seeded(42));
    const effects = state.history.map((d) => d.effect);
    for (let i = 1; i < effects.length; i++) {
      expect(effects[i]).not.toBe(effects[i - 1]);
    }
    expect(new Set(effects)).toEqual(new Set(['slot', 'roulette', 'drum']));
  });

  it('repeats the only enabled effect, without using the random source', () => {
    const state = withDraws(game({ effectMode: 'random', enabledEffects: ['slot'] }), 1, 'slot');
    expect(selectEffect(state, unusedRandom)).toEqual({ effect: 'slot', reason: 'normal' });
  });

  it('uses one value of the random source for a pick', () => {
    const random = scripted(1, 0);
    selectEffect(game(RANDOM_SETTINGS), random);
    expect(random.used()).toBe(1);
  });
});

describe('selectEffect: milestone', () => {
  it.each(MILESTONE_INTERVALS)('uses the milestone effect every %i rounds', (interval) => {
    let state = game({ milestoneInterval: interval, milestoneEffect: 'fireworks' });
    for (let round = 1; round <= 50; round++) {
      const expected =
        round % interval === 0
          ? { effect: 'fireworks', reason: 'milestone' }
          : { effect: 'simple', reason: 'normal' };
      expect(selectEffect(state, unusedRandom)).toEqual(expected);
      state = withDraws(state, 1);
    }
  });

  it('never uses the milestone effect when milestones are off', () => {
    let state = game({ milestoneInterval: null, milestoneEffect: 'fireworks' });
    for (let round = 1; round <= 50; round++) {
      expect(selectEffect(state, unusedRandom).reason).toBe('normal');
      state = withDraws(state, 1);
    }
  });

  it('takes priority over random mode', () => {
    const state = withDraws(
      game({ ...RANDOM_SETTINGS, milestoneInterval: 5, milestoneEffect: 'fireworks' }),
      4,
      'slot',
    );
    expect(selectEffect(state, unusedRandom)).toEqual({ effect: 'fireworks', reason: 'milestone' });
  });
});

describe('selectEffect: reach', () => {
  it('uses the reach effect when the reach effect is reserved', () => {
    const state = setReachReserved(game({ reachEffect: 'kusudama' }), true);
    expect(selectEffect(state, unusedRandom)).toEqual({ effect: 'kusudama', reason: 'reach' });
  });

  it('applies to one round only: recording the draw clears the reservation', () => {
    const reserved = setReachReserved(withDraws(game({ reachEffect: 'kusudama' }), 2), true);
    const next = play(reserved, 1, unusedRandom);
    expect(next.history.at(-1)).toMatchObject({ effect: 'kusudama', reason: 'reach', round: 3 });
    expect(next.reachReserved).toBe(false);
    expect(selectEffect(next, unusedRandom)).toEqual({ effect: 'simple', reason: 'normal' });
  });

  it('does not change the state', () => {
    const state = setReachReserved(game(), true);
    const snapshot = structuredClone(state);
    selectEffect(state, unusedRandom);
    expect(state).toEqual(snapshot);
  });
});

describe('selectEffect: reach highlight', () => {
  it('plays the normal effect and keeps the reach reason', () => {
    const state = setReachReserved(game({ reachMode: 'highlight', fixedEffect: 'slot' }), true);
    expect(selectEffect(state, unusedRandom)).toEqual({ effect: 'slot', reason: 'reach' });
  });

  it('plays the milestone effect on a milestone round, still a reach draw', () => {
    const state = setReachReserved(
      withDraws(
        game({ reachMode: 'highlight', milestoneInterval: 5, milestoneEffect: 'fireworks' }),
        4,
      ),
      true,
    );
    expect(selectEffect(state, unusedRandom)).toEqual({ effect: 'fireworks', reason: 'reach' });
  });

  it('picks from the enabled effects in random mode', () => {
    const state = setReachReserved(game({ reachMode: 'highlight', ...RANDOM_SETTINGS }), true);
    expect(selectEffect(state, scripted(1))).toEqual({ effect: 'roulette', reason: 'reach' });
  });

  it('uses up the reservation like the reach effect does', () => {
    const reserved = setReachReserved(
      withDraws(game({ reachMode: 'highlight', reachEffect: 'kusudama' }), 2),
      true,
    );
    const next = play(reserved, 1, unusedRandom);
    expect(next.history.at(-1)).toMatchObject({ effect: 'simple', reason: 'reach', round: 3 });
    expect(next.reachReserved).toBe(false);
    expect(selectEffect(next, unusedRandom)).toEqual({ effect: 'simple', reason: 'normal' });
  });

  it('leaves unreserved rounds as they are', () => {
    const state = withDraws(game({ reachMode: 'highlight', fixedEffect: 'slot' }), 1);
    expect(selectEffect(state, unusedRandom)).toEqual({ effect: 'slot', reason: 'normal' });
  });
});

describe('selectEffect: priority', () => {
  const settings: Partial<GameSettings> = {
    milestoneInterval: 5,
    milestoneEffect: 'fireworks',
    reachEffect: 'kusudama',
    fixedEffect: 'slot',
  };

  it('prefers reach over milestone on a milestone round', () => {
    const state = setReachReserved(withDraws(game(settings), 4), true);
    expect(selectEffect(state, unusedRandom)).toEqual({ effect: 'kusudama', reason: 'reach' });
  });

  it('prefers milestone over normal', () => {
    const state = withDraws(game(settings), 4);
    expect(selectEffect(state, unusedRandom)).toEqual({ effect: 'fireworks', reason: 'milestone' });
  });

  it('prefers reach over normal', () => {
    const state = setReachReserved(withDraws(game(settings), 1), true);
    expect(selectEffect(state, unusedRandom)).toEqual({ effect: 'kusudama', reason: 'reach' });
  });

  it('falls back to normal when neither reach nor milestone applies', () => {
    const state = withDraws(game(settings), 1);
    expect(selectEffect(state, unusedRandom)).toEqual({ effect: 'slot', reason: 'normal' });
  });
});

describe('selectEffect: history', () => {
  it('records the selected effect and its reason when passed to recordDraw', () => {
    const state = play(
      setReachReserved(
        game({ milestoneInterval: 5, reachEffect: 'kusudama', milestoneEffect: 'simple' }),
        true,
      ),
      5,
      unusedRandom,
    );
    expect(state.history.map((d) => [d.round, d.effect, d.reason])).toEqual([
      [1, 'kusudama', 'reach'],
      [2, 'simple', 'normal'],
      [3, 'simple', 'normal'],
      [4, 'simple', 'normal'],
      [5, 'simple', 'milestone'],
    ]);
  });
});

describe('isMilestoneRound', () => {
  const settings = game({ milestoneInterval: 10 }).settings;

  it('is true on multiples of the interval only', () => {
    expect(isMilestoneRound(settings, 10)).toBe(true);
    expect(isMilestoneRound(settings, 20)).toBe(true);
    expect(isMilestoneRound(settings, 9)).toBe(false);
    expect(isMilestoneRound(settings, 11)).toBe(false);
  });

  it('is false for rounds that do not exist', () => {
    expect(isMilestoneRound(settings, 0)).toBe(false);
    expect(isMilestoneRound(settings, -10)).toBe(false);
    expect(isMilestoneRound(settings, 10.5)).toBe(false);
    expect(isMilestoneRound(settings, Number.NaN)).toBe(false);
  });

  it('is false when milestones are off', () => {
    expect(isMilestoneRound(game().settings, 10)).toBe(false);
  });
});

describe('previewNextEffect', () => {
  it('names the fixed effect and the next round', () => {
    const state = withDraws(game({ fixedEffect: 'slot' }), 23, 'slot');
    expect(previewNextEffect(state)).toEqual({ round: 24, reason: 'normal', effect: 'slot' });
  });

  it('returns no effect when random mode picks among several effects', () => {
    expect(previewNextEffect(game(RANDOM_SETTINGS))).toEqual({
      round: 1,
      reason: 'normal',
      effect: null,
    });
  });

  it('names the only candidate in random mode', () => {
    expect(previewNextEffect(game({ effectMode: 'random', enabledEffects: ['drum'] }))).toEqual({
      round: 1,
      reason: 'normal',
      effect: 'drum',
    });
    // Two enabled effects: the previous one is skipped, so the other one is certain.
    const state = withDraws(
      game({ effectMode: 'random', enabledEffects: ['slot', 'drum'] }),
      1,
      'slot',
    );
    expect(previewNextEffect(state)).toEqual({ round: 2, reason: 'normal', effect: 'drum' });
  });

  it('names the milestone effect on a milestone round', () => {
    const state = withDraws(game({ milestoneInterval: 5, milestoneEffect: 'fireworks' }), 4);
    expect(previewNextEffect(state)).toEqual({
      round: 5,
      reason: 'milestone',
      effect: 'fireworks',
    });
  });

  it('names the reach effect when it is reserved, before a milestone', () => {
    const state = setReachReserved(
      withDraws(game({ milestoneInterval: 5, reachEffect: 'kusudama' }), 4),
      true,
    );
    expect(previewNextEffect(state)).toEqual({ round: 5, reason: 'reach', effect: 'kusudama' });
  });

  it('names the fixed effect for a reserved highlight round', () => {
    const state = setReachReserved(game({ reachMode: 'highlight', fixedEffect: 'slot' }), true);
    expect(previewNextEffect(state)).toEqual({ round: 1, reason: 'reach', effect: 'slot' });
  });

  it('names the milestone effect for a reserved highlight round on a milestone round', () => {
    const state = setReachReserved(
      withDraws(
        game({ reachMode: 'highlight', milestoneInterval: 5, milestoneEffect: 'fireworks' }),
        4,
      ),
      true,
    );
    expect(previewNextEffect(state)).toEqual({ round: 5, reason: 'reach', effect: 'fireworks' });
  });

  it('returns no effect for a reserved highlight round when random mode picks among several', () => {
    const state = setReachReserved(game({ reachMode: 'highlight', ...RANDOM_SETTINGS }), true);
    expect(previewNextEffect(state)).toEqual({ round: 1, reason: 'reach', effect: null });
  });

  it('agrees with selectEffect whenever it names an effect', () => {
    const random = seeded(7);
    let state = game({
      ...RANDOM_SETTINGS,
      milestoneInterval: 5,
      enabledEffects: ['slot', 'drum'],
    });
    for (let round = 1; round <= 30; round++) {
      if (round % 7 === 0) {
        state = setReachReserved(state, true);
      }
      const preview = previewNextEffect(state);
      const selection = selectEffect(state, random);
      expect(preview.round).toBe(round);
      expect(preview.reason).toBe(selection.reason);
      if (preview.effect !== null) {
        expect(preview.effect).toBe(selection.effect);
      }
      state = recordDraw(state, { number: round, label: null, timestamp: 0, ...selection });
    }
  });
});
