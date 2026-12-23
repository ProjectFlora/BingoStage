/**
 * The effects the host can play, by id. The operator screen offers them in its settings and reads
 * their sound cues; the projection window will mount them.
 *
 * Add each new effect here once it is implemented.
 */
import type { EffectId } from '../core';
import type { EffectDefinition } from './types';

export const EFFECTS: readonly EffectDefinition[] = Object.freeze([]);

/** The registered effect with the given id, or `undefined` if none is registered. */
export function findEffect(
  id: EffectId,
  effects: readonly EffectDefinition[] = EFFECTS,
): EffectDefinition | undefined {
  return effects.find((effect) => effect.id === id);
}
