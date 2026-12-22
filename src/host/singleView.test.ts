import { describe, expect, it } from 'vitest';
import { createDrawEngine, createGameState } from '../core';
import { performDraw } from './singleView';

const NOW = 1_700_000_000_000;

describe('performDraw', () => {
  it('records the drawn number as the next round', () => {
    const state = createGameState();
    // A source that always returns 0 draws the first remaining number every time.
    const engine = createDrawEngine({ nextUint32: () => 0 }, state.pool);

    const outcome = performDraw(state, engine, () => NOW);

    expect(outcome.number).not.toBeNull();
    const record = outcome.state.history[0];
    expect(record?.number).toBe(outcome.number);
    expect(record?.label).toBe('B');
    expect(record?.round).toBe(1);
    expect(record?.timestamp).toBe(NOW);
    expect(record?.effect).toBe('simple');
    expect(record?.reason).toBe('normal');
    // The input state is untouched.
    expect(state.history).toHaveLength(0);
  });

  it('advances the round and never repeats a number', () => {
    const state = createGameState();
    const engine = createDrawEngine({ nextUint32: () => 0 }, state.pool);

    let current = state;
    const numbers = new Set<number>();
    for (let round = 1; round <= 10; round++) {
      const outcome = performDraw(current, engine, () => NOW);
      current = outcome.state;
      expect(outcome.state.history).toHaveLength(round);
      expect(outcome.state.history[round - 1]?.round).toBe(round);
      numbers.add(outcome.number as number);
    }
    expect(numbers.size).toBe(10);
  });

  it('uses the fixed effect from the settings', () => {
    const state = createGameState({ settings: { fixedEffect: 'my-effect' } });
    const engine = createDrawEngine({ nextUint32: () => 0 }, state.pool);

    const outcome = performDraw(state, engine, () => NOW);

    expect(outcome.state.history[0]?.effect).toBe('my-effect');
  });

  it('returns null and keeps the state when the pool is exhausted', () => {
    const state = createGameState({ pool: { min: 1, max: 3, labels: null } });
    const engine = createDrawEngine({ nextUint32: () => 7 }, state.pool);

    let current = state;
    const numbers = new Set<number>();
    for (let i = 0; i < 3; i++) {
      const outcome = performDraw(current, engine, () => NOW);
      expect(outcome.number).not.toBeNull();
      numbers.add(outcome.number as number);
      current = outcome.state;
    }
    expect(numbers.size).toBe(3);
    expect(current.history).toHaveLength(3);

    const exhausted = performDraw(current, engine, () => NOW);
    expect(exhausted.number).toBeNull();
    expect(exhausted.state).toBe(current);
  });
});
