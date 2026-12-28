/**
 * The effects the host can play, by id. The operator screen offers them in its settings and reads
 * their sound cues; the projection views mount them.
 *
 * Add each new effect here once it is implemented.
 */
import type { EffectId } from '../core';
import { cardEffect } from './card/cardEffect';
import { lotteryDrumEffect } from './lotteryDrum/lotteryDrumEffect';
import { countdownEffect } from './countdown/countdownEffect';
import { kusudamaEffect } from './kusudama/kusudamaEffect';
import { rouletteEffect } from './roulette/rouletteEffect';
import { splitFlapEffect } from './splitFlap/splitFlapEffect';
import { simpleEffect } from './simple/simpleEffect';
import { shuffleEffect } from './shuffle/shuffleEffect';
import { slotEffect } from './slot/slotEffect';
import { fireworksEffect } from './fireworks/fireworksEffect';
import type { EffectDefinition } from './types';

export const EFFECTS: readonly EffectDefinition[] = Object.freeze([
  simpleEffect,
  lotteryDrumEffect,
  slotEffect,
  cardEffect,
  shuffleEffect,
  kusudamaEffect,
  rouletteEffect,
  countdownEffect,
  splitFlapEffect,
  fireworksEffect,
]);

/** The registered effect with the given id, or `undefined` if none is registered. */
export function findEffect(
  id: EffectId,
  effects: readonly EffectDefinition[] = EFFECTS,
): EffectDefinition | undefined {
  return effects.find((effect) => effect.id === id);
}
