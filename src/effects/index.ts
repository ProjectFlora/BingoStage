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
  createShuffleEffect,
  SHUFFLE_BLINK_MAX_MS,
  SHUFFLE_BLINK_MIN_MS,
  SHUFFLE_LAND_MS,
  shuffleEffect,
  type ShuffleEffectDeps,
} from './shuffle/shuffleEffect';
export {
  createKusudamaEffect,
  KUSUDAMA_STOP_MS,
  KUSUDAMA_GROW_MS,
  kusudamaEffect,
  type KusudamaEffectDeps,
} from './kusudama/kusudamaEffect';
export {
  createRouletteEffect,
  clickTimesMs,
  landingRotationDeg,
  sampleSegments,
  ROULETTE_BASE_TRAVEL_DEG,
  ROULETTE_DECEL_MS,
  ROULETTE_MAX_SEGMENTS,
  ROULETTE_RESULT_MS,
  ROULETTE_STEP_DEG,
  ROULETTE_TICK_MS,
  rouletteEffect,
  type RouletteEffectDeps,
} from './roulette/rouletteEffect';
export {
  createCountdownEffect,
  COUNTDOWN_DIGITS,
  COUNTDOWN_LEAD_IN_MS,
  COUNTDOWN_RESULT_ANIM_MS,
  COUNTDOWN_RESULT_AT_MS,
  COUNTDOWN_SETTLE_MS,
  COUNTDOWN_STEP_MS,
  STOP_SOUNDS as COUNTDOWN_STOP_SOUNDS,
  countdownEffect,
  type CountdownEffectDeps,
} from './countdown/countdownEffect';
export {
  createSplitFlapEffect,
  settleFlipTimesMs,
  tileFirstSettleMs,
  tileSettleMs,
  tileSuspensePeriodMs,
  splitFlapEffect,
  SPLITFLAP_FLIP_MS,
  SPLITFLAP_GLOW_MS,
  SPLITFLAP_LABEL_CYCLE,
  SPLITFLAP_LABEL_TICK_EVERY,
  SPLITFLAP_LAST_TILE_SETTLE_MS,
  SPLITFLAP_SETTLE_FIRST_MS,
  SPLITFLAP_SETTLE_FLIPS,
  SPLITFLAP_SETTLE_GROWTH,
  SPLITFLAP_SETTLE_MS,
  SPLITFLAP_TILE_STAGGER_MS,
  SPLITFLAP_TICK_MS,
  type SplitFlapEffectDeps,
} from './splitFlap/splitFlapEffect';
export {
  createFireworksEffect,
  FIREWORKS_BURST_MS,
  FIREWORKS_RESULT_DELAY_MS,
  FIREWORKS_RESULT_MS,
  FIREWORKS_SHELL_DELAY_MS,
  FIREWORKS_STOP_MS,
  fireworksEffect,
  type FireworksEffectDeps,
} from './fireworks/fireworksEffect';
export {
  createTestDoubleEffect,
  type TestDoubleCall,
  type TestDoubleEffect,
  type TestDoubleEffectOptions,
} from './testDoubleEffect';
export { digitCountOf } from './poolDigits';
export type {
  EffectContext,
  EffectDefinition,
  EffectInstance,
  EffectPoolInfo,
  EffectRendering,
  EffectResult,
  EffectSounds,
  EffectSoundsSource,
  SoundCue,
  StopSound,
  TimedSound,
} from './types';
export { resolveEffectSounds } from './types';
export { EFFECTS, findEffect } from './registry';
