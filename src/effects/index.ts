/**
 * Draw animations, driven by the DOM and CSS.
 * May import from `src/core/` and `src/i18n/`, but not from `src/host/`.
 * Any user-facing text comes from `src/i18n/`.
 */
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
