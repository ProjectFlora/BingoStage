/**
 * Effect selection: decides which effect plays for the next round, and why.
 *
 * The rules, from the highest priority:
 * 1. **Reach**: when the reach effect is reserved and the reach mode is `'effect'`, the round uses
 *    it. In `'highlight'` mode the reservation does not choose the effect: the round plays the
 *    effect the milestone or normal rule below chooses and keeps the reason `reach`, so the
 *    reservation is used up and the history marks it all the same (#120). The reservation is
 *    cleared when the draw is recorded with reason `reach` (see `recordDraw`).
 * 2. **Milestone**: when milestones are on, every round that is a multiple of the interval uses the
 *    milestone effect.
 * 3. **Normal**: `fixed` mode always uses the fixed effect; `random` mode picks from the enabled
 *    effects, never the effect of the previous round when two or more are enabled.
 *
 * Selection only reads the state: it does not care how the reach reservation was made, so a
 * participant card app can reserve it automatically later. The caller passes the result to
 * `recordDraw`, which stores the effect and its reason in the history.
 */

import type { DrawReason, EffectId, GameSettings, GameState } from './gameState';
import { randomIntBelow, type RandomSource } from './random';

/** The effect chosen for a round, and the rule that chose it. */
export interface EffectSelection {
  readonly effect: EffectId;
  readonly reason: DrawReason;
}

/** The part of the game state that effect selection reads. */
export type EffectSelectionState = Pick<GameState, 'settings' | 'history' | 'reachReserved'>;

/** Whether `round` (1 for the first draw) uses the milestone effect under `settings`. */
export function isMilestoneRound(settings: GameSettings, round: number): boolean {
  const interval = settings.milestoneInterval;
  return interval !== null && Number.isInteger(round) && round > 0 && round % interval === 0;
}

/** Picks the normal effect, avoiding `previous` when there is another enabled effect. */
function selectNormalEffect(
  settings: GameSettings,
  previous: EffectId | null,
  random: RandomSource,
): EffectId {
  if (settings.effectMode === 'fixed') {
    return settings.fixedEffect;
  }
  const enabled = settings.enabledEffects;
  const candidates = enabled.length >= 2 ? enabled.filter((id) => id !== previous) : enabled;
  if (candidates.length === 1) {
    return candidates[0] as EffectId;
  }
  return candidates[randomIntBelow(random, candidates.length)] as EffectId;
}

/**
 * Selects the effect for the next round: the round after the last one in the history.
 *
 * @param random Used only in `random` mode, and only when there is more than one candidate.
 */
export function selectEffect(state: EffectSelectionState, random: RandomSource): EffectSelection {
  const { settings, history } = state;
  // In highlight mode the reservation does not choose the effect: the round plays the effect a
  // normal round would play and keeps the reason `reach` (#120).
  const reserved = state.reachReserved;
  if (reserved && settings.reachMode === 'effect') {
    return { effect: settings.reachEffect, reason: 'reach' };
  }
  if (isMilestoneRound(settings, history.length + 1)) {
    return { effect: settings.milestoneEffect, reason: reserved ? 'reach' : 'milestone' };
  }
  const previous = history.at(-1)?.effect ?? null;
  return {
    effect: selectNormalEffect(settings, previous, random),
    reason: reserved ? 'reach' : 'normal',
  };
}

/**
 * What the next round will use, as far as it is known before the draw: the round, the rule that
 * applies, and the effect, or `null` when `random` mode will pick among two or more effects.
 */
export interface NextEffectPreview {
  readonly round: number;
  readonly reason: DrawReason;
  readonly effect: EffectId | null;
}

/**
 * Previews the effect of the next round without choosing at random. Follows the same rules as
 * {@link selectEffect}; when it returns an effect, `selectEffect` returns the same one.
 */
export function previewNextEffect(state: EffectSelectionState): NextEffectPreview {
  const { settings, history } = state;
  const round = history.length + 1;
  // As in `selectEffect`: a reserved highlight round keeps the reason `reach` and the effect the
  // milestone or normal rule chooses (#120).
  const reserved = state.reachReserved;
  if (reserved && settings.reachMode === 'effect') {
    return { round, reason: 'reach', effect: settings.reachEffect };
  }
  if (isMilestoneRound(settings, round)) {
    return { round, reason: reserved ? 'reach' : 'milestone', effect: settings.milestoneEffect };
  }
  if (settings.effectMode === 'fixed') {
    return { round, reason: reserved ? 'reach' : 'normal', effect: settings.fixedEffect };
  }
  const previous = history.at(-1)?.effect ?? null;
  const enabled = settings.enabledEffects;
  const candidates = enabled.length >= 2 ? enabled.filter((id) => id !== previous) : enabled;
  return {
    round,
    reason: reserved ? 'reach' : 'normal',
    effect: candidates.length === 1 ? (candidates[0] as EffectId) : null,
  };
}
