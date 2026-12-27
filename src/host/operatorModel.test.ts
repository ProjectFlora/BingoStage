import { describe, expect, it } from 'vitest';
import { createGameState, recordDraw, setReachReserved } from '../core';
import { en } from '../i18n/messages/en';
import { ja } from '../i18n/messages/ja';
import {
  drawStatusText,
  effectChoices,
  historyRows,
  minSpinSeconds,
  nextEffectText,
  parseMinSpinSeconds,
} from './operatorModel';

describe('effectChoices', () => {
  it('lists the registered effects, then the other effects the settings use, once each', () => {
    const settings = createGameState({
      settings: {
        fixedEffect: 'slot',
        enabledEffects: ['simple', 'drum'],
        milestoneEffect: 'fireworks',
        reachEffect: 'simple',
      },
    }).settings;
    expect(effectChoices(['simple', 'slot'], settings)).toEqual([
      'simple',
      'slot',
      'drum',
      'fireworks',
    ]);
  });

  it('always offers the default effect, even with nothing registered', () => {
    const settings = createGameState({ settings: { milestoneEffect: 'simple' } }).settings;
    expect(effectChoices([], settings)).toEqual(['simple']);
  });
});

describe('drawStatusText', () => {
  it('shows the phase, or that the pool is exhausted', () => {
    expect(drawStatusText(en, 'waiting', true)).toBe('Waiting');
    expect(drawStatusText(en, 'spinning', false)).toBe('Spinning');
    expect(drawStatusText(en, 'revealing', false)).toBe('Revealing');
    expect(drawStatusText(en, 'waiting', false)).toBe(en.drawFinished);
  });
});

describe('nextEffectText', () => {
  it('names the fixed effect', () => {
    expect(nextEffectText(en, createGameState())).toBe('Next (round 1): Simple');
    expect(nextEffectText(ja, createGameState())).toBe('次（第1回）: シンプル');
  });

  it('says Random when random mode picks among several effects', () => {
    const state = createGameState({
      settings: { effectMode: 'random', enabledEffects: ['simple', 'slot', 'drum'] },
    });
    expect(nextEffectText(en, state)).toBe('Next (round 1): Random');
  });

  it('names the reach effect when it is reserved', () => {
    const state = setReachReserved(
      createGameState({ settings: { reachEffect: 'kusudama' } }),
      true,
    );
    expect(nextEffectText(en, state)).toBe('Next (round 1): Kusudama');
  });

  it('shows an unknown effect by its id', () => {
    expect(nextEffectText(en, createGameState({ settings: { fixedEffect: 'custom' } }))).toBe(
      'Next (round 1): custom',
    );
  });
});

describe('historyRows', () => {
  it('lists the draws newest first, with the reason for special rounds', () => {
    let state = createGameState();
    state = recordDraw(state, {
      number: 5,
      label: 'B',
      timestamp: 1,
      effect: 'simple',
      reason: 'normal',
    });
    state = recordDraw(state, {
      number: 47,
      label: 'G',
      timestamp: 2,
      effect: 'fireworks',
      reason: 'milestone',
    });
    state = recordDraw(state, {
      number: 70,
      label: 'O',
      timestamp: 3,
      effect: 'kusudama',
      reason: 'reach',
    });

    expect(historyRows(en, state.history, (t) => `t${t}`)).toEqual([
      { round: 3, number: 'O 70', effect: 'Kusudama (Reach)', reason: 'reach', time: 't3' },
      {
        round: 2,
        number: 'G 47',
        effect: 'Fireworks (Milestone)',
        reason: 'milestone',
        time: 't2',
      },
      { round: 1, number: 'B 5', effect: 'Simple', reason: 'normal', time: 't1' },
    ]);
  });

  it('shows a number without a label as it is', () => {
    const state = recordDraw(createGameState({ pool: { min: 1, max: 20 } }), {
      number: 9,
      label: null,
      timestamp: 0,
      effect: 'simple',
      reason: 'normal',
    });
    expect(historyRows(en, state.history, () => '')[0]?.number).toBe('9');
  });
});

describe('minimum spin time', () => {
  it('shows milliseconds as seconds', () => {
    expect(minSpinSeconds(createGameState().settings)).toBe(2);
  });

  it.each([
    ['2', 2000],
    ['0', 0],
    ['1.5', 1500],
    ['0.0004', 0],
    [' 3 ', 3000],
  ])('reads %j as %d ms', (value, ms) => {
    expect(parseMinSpinSeconds(value)).toBe(ms);
  });

  it.each(['', ' ', '-1', 'abc', 'Infinity', 'NaN'])('rejects %j', (value) => {
    expect(parseMinSpinSeconds(value)).toBeNull();
  });
});
