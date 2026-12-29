/**
 * What the operator screen shows, as plain data: the effects the settings offer, the draw status,
 * the next round's effect, and the rows of the history table. Kept apart from the DOM so it is
 * tested without a browser.
 */
import {
  type DrawReason,
  type DrawRecord,
  type EffectId,
  type GameSettings,
  type GameState,
  previewNextEffect,
} from '../core';
import type { Messages } from '../i18n';
import type { DrawPhase } from './drawController';

/**
 * The effects the settings offer: the registered ones, then any other effect the settings use,
 * so the current choice is always selectable. No duplicates.
 */
export function effectChoices(registered: readonly EffectId[], settings: GameSettings): EffectId[] {
  const ids = [
    ...registered,
    settings.fixedEffect,
    ...settings.enabledEffects,
    settings.milestoneEffect,
    settings.reachEffect,
  ];
  return [...new Set(ids)];
}

/** The draw status line. */
export function drawStatusText(messages: Messages, phase: DrawPhase, canDraw: boolean): string {
  if (phase === 'waiting' && !canDraw) {
    return messages.drawFinished;
  }
  return messages.drawPhase[phase];
}

/** The next round's effect, such as "Next (round 24): Random". */
export function nextEffectText(messages: Messages, state: GameState): string {
  const preview = previewNextEffect(state);
  const effect =
    preview.effect === null ? messages.effectRandom : messages.effectName(preview.effect);
  return messages.nextEffect(preview.round, effect);
}

/** A drawn number with its column label, such as "G 47", or without it when the pool has none. */
export function drawnNumberText(draw: Pick<DrawRecord, 'number' | 'label'>): string {
  return draw.label === null ? `${draw.number}` : `${draw.label} ${draw.number}`;
}

/** One row of the history table. */
export interface HistoryRow {
  readonly round: number;
  /** The number with its column label, such as "G 47". */
  readonly number: string;
  /** The effect, with the reason when it is not a normal draw, such as "Fireworks (Milestone)". */
  readonly effect: string;
  readonly reason: DrawReason;
  readonly time: string;
}

/** The rows of the history table, newest first. */
export function historyRows(
  messages: Messages,
  history: readonly DrawRecord[],
  formatTime: (timestamp: number) => string,
): HistoryRow[] {
  return history
    .map((draw) => {
      const name = messages.effectName(draw.effect);
      return {
        round: draw.round,
        number: drawnNumberText(draw),
        effect: draw.reason === 'normal' ? name : `${name} (${messages.drawReason[draw.reason]})`,
        reason: draw.reason,
        time: formatTime(draw.timestamp),
      };
    })
    .reverse();
}

/** The minimum spin time in seconds, as the settings input shows it. */
export function minSpinSeconds(settings: GameSettings): number {
  return settings.minSpinMs / 1000;
}

/**
 * Reads the minimum spin time input, in seconds, as milliseconds. Returns `null` for an empty,
 * negative, or unreadable value, which the screen then ignores.
 */
export function parseMinSpinSeconds(value: string): number | null {
  if (value.trim() === '') {
    return null;
  }
  const seconds = Number(value);
  if (!Number.isFinite(seconds) || seconds < 0) {
    return null;
  }
  return Math.round(seconds * 1000);
}
