import { describe, expect, it } from 'vitest';
import { en } from '../i18n/messages/en';
import { ja } from '../i18n/messages/ja';
import { EFFECTS, findEffect } from './registry';
import type { EffectDefinition } from './types';

const definition = (id: string): EffectDefinition => ({
  id,
  rendering: 'dom',
  sounds: {},
  create: () => {
    throw new Error('not used');
  },
});

describe('findEffect', () => {
  it('finds a registered effect by id', () => {
    const slot = definition('slot');
    expect(findEffect('slot', [definition('drum'), slot])).toBe(slot);
  });

  it('returns undefined for an unknown id', () => {
    expect(findEffect('slot', [definition('drum')])).toBeUndefined();
  });

  it('searches the registry by default', () => {
    for (const effect of EFFECTS) {
      expect(findEffect(effect.id)).toBe(effect);
    }
    expect(findEffect('no-such-effect')).toBeUndefined();
  });
});

describe('EFFECTS', () => {
  it('registers the finished effects once each', () => {
    const ids = EFFECTS.map((effect) => effect.id);
    expect(ids).toEqual([
      'simple',
      'lottery-drum',
      'slot',
      'card',
      'shuffle',
      'kusudama',
      'roulette',
      'countdown',
      'split-flap',
      'fireworks',
    ]);
    expect(new Set(ids).size).toBe(ids.length);
  });

  // `effectName` falls back to the id, so a key that does not match an effect's id shows the raw id
  // to the operator.
  it.each([
    ['en', en],
    ['ja', ja],
  ])('has a display name for every effect in %s', (_locale, messages) => {
    const unnamed = EFFECTS.map((effect) => effect.id).filter(
      (id) => messages.effectName(id) === id,
    );
    expect(unnamed).toEqual([]);
  });
});
