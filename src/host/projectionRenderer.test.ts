import { describe, expect, it, vi } from 'vitest';
import { createGameState, recordDraw, setDisplayMode } from '../core';
import { en } from '../i18n/messages/en';
import { ja } from '../i18n/messages/ja';
import type { Messages } from '../i18n';
import { createProjectionRenderer, type TextTarget } from './projectionRenderer';

function setup(messages: Messages = en) {
  const number: TextTarget = { textContent: null };
  const displayMode: TextTarget = { textContent: null };
  const onDisplayMode = vi.fn();
  const settle = vi.fn();
  const renderer = createProjectionRenderer({
    number,
    displayMode,
    messages,
    onDisplayMode,
    settle,
  });
  return { renderer, number, displayMode, onDisplayMode, settle };
}

describe('createProjectionRenderer', () => {
  it('shows the waiting message before any state arrives', () => {
    const t = setup();
    t.renderer.showWaiting();
    expect(t.number.textContent).toBe(en.projectionWaiting);
    expect(t.displayMode.textContent).toBe('');
  });

  it('shows the display mode from a state sync, then from a display-mode message', () => {
    const t = setup();
    t.renderer.render({ type: 'state-sync', payload: { state: createGameState() } });
    expect(t.displayMode.textContent).toBe(en.projectionDisplayMode.effect);

    t.renderer.render({ type: 'display-mode', payload: { mode: 'board' } });
    expect(t.displayMode.textContent).toBe(en.projectionDisplayMode.board);
    expect(t.onDisplayMode.mock.calls).toEqual([['effect'], ['board']]);
  });

  it('shows the display mode of a synced board state', () => {
    const t = setup();
    const state = setDisplayMode(createGameState(), 'board');
    t.renderer.render({ type: 'state-sync', payload: { state } });
    expect(t.displayMode.textContent).toBe(en.projectionDisplayMode.board);
  });

  it('shows the display mode in the selected language', () => {
    const t = setup(ja);
    t.renderer.render({ type: 'display-mode', payload: { mode: 'board' } });
    expect(t.displayMode.textContent).toBe(ja.projectionDisplayMode.board);
  });

  it('shows the latest drawn number from a state sync', () => {
    const t = setup();
    const state = recordDraw(createGameState(), {
      number: 42,
      label: 'N',
      timestamp: 1,
      effect: 'simple',
      reason: 'normal',
    });
    t.renderer.render({ type: 'state-sync', payload: { state } });
    expect(t.number.textContent).toBe('N 42');
  });

  it('shows the settled number of a game in progress in a reopened window, without an effect', () => {
    // The operator recorded draw 2 and started its effect; then the projection window reloaded.
    let state = createGameState();
    for (const [number, label] of [
      [5, 'B'],
      [42, 'N'],
    ] as const) {
      state = recordDraw(state, {
        number,
        label,
        timestamp: 1,
        effect: 'simple',
        reason: 'normal',
      });
    }
    state = setDisplayMode(state, 'board');
    const t = setup();
    t.renderer.showWaiting();
    t.renderer.render({ type: 'state-sync', payload: { state } });
    expect(t.number.textContent).toBe('N 42');
    expect(t.displayMode.textContent).toBe(en.projectionDisplayMode.board);
    expect(t.settle).not.toHaveBeenCalled();
  });

  it('shows the waiting message for a state with no draws', () => {
    const t = setup();
    t.renderer.render({ type: 'state-sync', payload: { state: createGameState() } });
    expect(t.number.textContent).toBe(en.projectionWaiting);
  });

  it('lands an effect on its number and keeps it through a state sync until it settles', () => {
    const t = setup();
    t.renderer.render({
      type: 'effect-start',
      payload: { round: 1, number: 7, label: 'B', effect: 'simple', reason: 'normal' },
    });
    expect(t.number.textContent).toBe('B 7');

    t.renderer.render({ type: 'state-sync', payload: { state: createGameState() } });
    expect(t.number.textContent).toBe('B 7');

    t.renderer.render({ type: 'effect-stop-request', payload: { round: 2 } });
    expect(t.settle).not.toHaveBeenCalled();

    t.renderer.render({ type: 'effect-stop-request', payload: { round: 1 } });
    expect(t.settle).toHaveBeenCalledWith(1);

    t.renderer.render({ type: 'state-sync', payload: { state: createGameState() } });
    expect(t.number.textContent).toBe(en.projectionWaiting);
  });

  it('shows the newer number from a state sync after reconnecting mid-effect', () => {
    // The page left during the effect of round 1 (back/forward cache) and the operator drew again.
    const t = setup();
    t.renderer.render({
      type: 'effect-start',
      payload: { round: 1, number: 7, label: 'B', effect: 'simple', reason: 'normal' },
    });
    let state = createGameState();
    for (const [number, label] of [
      [7, 'B'],
      [42, 'N'],
    ] as const) {
      state = recordDraw(state, {
        number,
        label,
        timestamp: 1,
        effect: 'simple',
        reason: 'normal',
      });
    }

    t.renderer.reconnect();
    t.renderer.render({ type: 'state-sync', payload: { state } });
    expect(t.number.textContent).toBe('N 42');

    // A late stop request for the abandoned round settles nothing: the operator already did.
    t.renderer.render({ type: 'effect-stop-request', payload: { round: 1 } });
    expect(t.settle).not.toHaveBeenCalled();
  });

  it('shows a number without a label', () => {
    const t = setup();
    t.renderer.render({
      type: 'effect-start',
      payload: { round: 1, number: 12, label: null, effect: 'simple', reason: 'normal' },
    });
    expect(t.number.textContent).toBe('12');
  });
});
