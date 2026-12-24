/**
 * Draw animations, driven by the DOM and CSS.
 * May import from `src/core/` and `src/i18n/`, but not from `src/host/`.
 * Any user-facing text comes from `src/i18n/`.
 */
export {
  createSimpleEffect,
  SIMPLE_LAND_MS,
  simpleEffect,
  type SimpleEffectDeps,
} from './simple/simpleEffect';
export { createSlotEffect, SLOT_LAND_MS, slotEffect, type SlotEffectDeps } from './slot/slotEffect';
export {
  createLotteryDrumEffect,
  LOTTERY_DRUM_STOP_MS,
  lotteryDrumEffect,
  type LotteryDrumEffectDeps,
} from './lotteryDrum/lotteryDrumEffect';
export {
  createCardEffect,
  CARD_LAND_MS,
  CARD_RAMP_MS,
  cardEffect,
  type CardEffectDeps,
} from './card/cardEffect';
export {
  createKusudamaEffect,
  KUSUDAMA_STOP_MS,
  KUSUDAMA_GROW_MS,
  kusudamaEffect,
  type KusudamaEffectDeps,
} from './kusudama/kusudamaEffect';
export {
  createTestDoubleEffect,
  type TestDoubleCall,
  type TestDoubleEffect,
  type TestDoubleEffectOptions,
} from './testDoubleEffect';
export type {
  EffectContext,
  EffectDefinition,
  EffectInstance,
  EffectRendering,
  EffectResult,
  EffectSounds,
  SoundCue,
} from './types';
export { EFFECTS, findEffect } from './registry';
