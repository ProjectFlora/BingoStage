import { describe, expect, it } from 'vitest';
import { createGameState, recordDraw } from '../core';
import { createMessage, parseMessage, PROTOCOL_APP, PROTOCOL_VERSION } from './protocol';

const state = recordDraw(createGameState(), {
  number: 7,
  label: 'B',
  timestamp: 1,
  effect: 'simple',
  reason: 'normal',
});

const envelope = (type: unknown, payload: unknown) => ({
  app: PROTOCOL_APP,
  version: PROTOCOL_VERSION,
  type,
  payload,
});

describe('createMessage', () => {
  it('wraps a message in the envelope', () => {
    expect(createMessage({ type: 'hello', payload: {} })).toEqual({
      app: 'bingostage',
      version: 1,
      type: 'hello',
      payload: {},
    });
  });
});

describe('parseMessage to the projection window', () => {
  it('accepts state-sync and returns a fresh, validated state', () => {
    // A structured clone is what postMessage delivers.
    const data = structuredClone(createMessage({ type: 'state-sync', payload: { state } }));
    const result = parseMessage(data, 'to-projection');
    expect(result).toEqual({ ok: true, message: { type: 'state-sync', payload: { state } } });
  });

  it('accepts effect-start', () => {
    const payload = { round: 2, number: 20, label: 'I', effect: 'simple', reason: 'reach' };
    expect(parseMessage(envelope('effect-start', payload), 'to-projection')).toEqual({
      ok: true,
      message: { type: 'effect-start', payload },
    });
  });

  it('accepts effect-start with a null label', () => {
    const payload = { round: 1, number: 3, label: null, effect: 'slot', reason: 'milestone' };
    expect(parseMessage(envelope('effect-start', payload), 'to-projection').ok).toBe(true);
  });

  it('accepts effect-start with the remaining pool numbers', () => {
    const payload = {
      round: 2,
      number: 47,
      label: 'G',
      effect: 'shuffle',
      reason: 'normal',
      remaining: [12, 23, 47, 58],
    };
    expect(parseMessage(envelope('effect-start', payload), 'to-projection')).toEqual({
      ok: true,
      message: { type: 'effect-start', payload },
    });
  });

  it('accepts effect-start with its attempt', () => {
    const payload = {
      round: 2,
      number: 20,
      label: 'I',
      effect: 'simple',
      reason: 'normal',
      attempt: 5,
    };
    expect(parseMessage(envelope('effect-start', payload), 'to-projection')).toEqual({
      ok: true,
      message: { type: 'effect-start', payload },
    });
    expect(
      parseMessage(envelope('effect-start', { ...payload, attempt: 0 }), 'to-projection').ok,
    ).toBe(false);
  });

  it('accepts effect-stop-request and display-mode', () => {
    expect(parseMessage(envelope('effect-stop-request', { round: 3 }), 'to-projection')).toEqual({
      ok: true,
      message: { type: 'effect-stop-request', payload: { round: 3 } },
    });
    expect(parseMessage(envelope('display-mode', { mode: 'board' }), 'to-projection')).toEqual({
      ok: true,
      message: { type: 'display-mode', payload: { mode: 'board' } },
    });
  });

  it('accepts board-page (#64)', () => {
    expect(parseMessage(envelope('board-page', { page: 0 }), 'to-projection')).toEqual({
      ok: true,
      message: { type: 'board-page', payload: { page: 0 } },
    });
    expect(parseMessage(envelope('board-page', { page: 3 }), 'to-projection')).toEqual({
      ok: true,
      message: { type: 'board-page', payload: { page: 3 } },
    });
  });

  it('accepts recap commands (#117)', () => {
    expect(
      parseMessage(
        envelope('recap', { action: 'start', order: 'draw', speed: 1 }),
        'to-projection',
      ),
    ).toEqual({
      ok: true,
      message: { type: 'recap', payload: { action: 'start', order: 'draw', speed: 1 } },
    });
    expect(
      parseMessage(
        envelope('recap', { action: 'start', order: 'ascending', speed: 2.5 }),
        'to-projection',
      ),
    ).toEqual({
      ok: true,
      message: { type: 'recap', payload: { action: 'start', order: 'ascending', speed: 2.5 } },
    });
    expect(parseMessage(envelope('recap', { action: 'stop' }), 'to-projection')).toEqual({
      ok: true,
      message: { type: 'recap', payload: { action: 'stop' } },
    });
    expect(parseMessage(envelope('recap', { action: 'pause' }), 'to-projection')).toEqual({
      ok: true,
      message: { type: 'recap', payload: { action: 'pause' } },
    });
    expect(parseMessage(envelope('recap', { action: 'resume' }), 'to-projection')).toEqual({
      ok: true,
      message: { type: 'recap', payload: { action: 'resume' } },
    });
    expect(parseMessage(envelope('recap', { action: 'step', delta: -1 }), 'to-projection')).toEqual(
      {
        ok: true,
        message: { type: 'recap', payload: { action: 'step', delta: -1 } },
      },
    );
    expect(
      parseMessage(envelope('recap', { action: 'speed', speed: 0.5 }), 'to-projection'),
    ).toEqual({
      ok: true,
      message: { type: 'recap', payload: { action: 'speed', speed: 0.5 } },
    });
  });

  it('drops unknown payload fields on recap (#117)', () => {
    const result = parseMessage(
      envelope('recap', { action: 'pause', order: 'draw', speed: 2, extra: true }),
      'to-projection',
    );
    expect(result).toEqual({ ok: true, message: { type: 'recap', payload: { action: 'pause' } } });
  });

  it('drops unknown payload fields', () => {
    const result = parseMessage(
      envelope('display-mode', { mode: 'effect', x: 1 }),
      'to-projection',
    );
    expect(result).toEqual({
      ok: true,
      message: { type: 'display-mode', payload: { mode: 'effect' } },
    });
  });

  it.each([
    ['an invalid game state', envelope('state-sync', { state: { pool: 1 } })],
    ['a missing game state', envelope('state-sync', {})],
    [
      'effect-start without a round',
      envelope('effect-start', { number: 1, label: null, effect: 'simple', reason: 'normal' }),
    ],
    [
      'effect-start with round 0',
      envelope('effect-start', {
        round: 0,
        number: 1,
        label: null,
        effect: 'simple',
        reason: 'normal',
      }),
    ],
    [
      'effect-start with a fractional number',
      envelope('effect-start', {
        round: 1,
        number: 1.5,
        label: null,
        effect: 'simple',
        reason: 'normal',
      }),
    ],
    [
      'effect-start with a numeric label',
      envelope('effect-start', {
        round: 1,
        number: 1,
        label: 5,
        effect: 'simple',
        reason: 'normal',
      }),
    ],
    [
      'effect-start with an empty effect',
      envelope('effect-start', { round: 1, number: 1, label: null, effect: '', reason: 'normal' }),
    ],
    [
      'effect-start with an unknown reason',
      envelope('effect-start', {
        round: 1,
        number: 1,
        label: null,
        effect: 'simple',
        reason: 'bonus',
      }),
    ],
    [
      'effect-start with a non-array remaining',
      envelope('effect-start', {
        round: 1,
        number: 1,
        label: null,
        effect: 'shuffle',
        reason: 'normal',
        remaining: 5,
      }),
    ],
    [
      'effect-start with a fractional remaining number',
      envelope('effect-start', {
        round: 1,
        number: 1,
        label: null,
        effect: 'shuffle',
        reason: 'normal',
        remaining: [1, 2.5],
      }),
    ],
    ['effect-stop-request with a string round', envelope('effect-stop-request', { round: '1' })],
    ['display-mode with an unknown mode', envelope('display-mode', { mode: 'fullscreen' })],
    ['board-page without a page', envelope('board-page', {})],
    ['board-page with a negative page', envelope('board-page', { page: -1 })],
    ['board-page with a fractional page', envelope('board-page', { page: 1.5 })],
    ['board-page with a non-finite page', envelope('board-page', { page: Infinity })],
    ['board-page with a string page', envelope('board-page', { page: '2' })],
    ['board-page with a non-object payload', envelope('board-page', 3)],
    ['recap without an action', envelope('recap', {})],
    ['recap with an unknown action', envelope('recap', { action: 'spin' })],
    ['recap start without an order', envelope('recap', { action: 'start', speed: 1 })],
    [
      'recap start with an unknown order',
      envelope('recap', { action: 'start', order: 'random', speed: 1 }),
    ],
    ['recap start without a speed', envelope('recap', { action: 'start', order: 'draw' })],
    [
      'recap start with a zero speed',
      envelope('recap', { action: 'start', order: 'draw', speed: 0 }),
    ],
    [
      'recap start with a negative speed',
      envelope('recap', { action: 'start', order: 'draw', speed: -1 }),
    ],
    [
      'recap start with a non-finite speed',
      envelope('recap', { action: 'start', order: 'draw', speed: Infinity }),
    ],
    ['recap speed without a speed', envelope('recap', { action: 'speed' })],
    ['recap speed with a string speed', envelope('recap', { action: 'speed', speed: '2' })],
    ['recap step without a delta', envelope('recap', { action: 'step' })],
    ['recap step with a delta of 2', envelope('recap', { action: 'step', delta: 2 })],
    ['recap step with a string delta', envelope('recap', { action: 'step', delta: '1' })],
    ['recap with a non-object payload', envelope('recap', 3)],
    ['a visibility report', envelope('visibility', { hidden: true })],
    ['an unknown type', envelope('reload', {})],
    ['an operator-bound type', envelope('hello', {})],
  ])('rejects %s', (_name, data) => {
    const result = parseMessage(data, 'to-projection');
    expect(result.ok).toBe(false);
    expect(result.ok ? '' : result.reason).not.toBe('');
  });
});

describe('parseMessage to the operator window', () => {
  it('accepts hello and effect-settled', () => {
    expect(parseMessage(envelope('hello', { extra: true }), 'to-operator')).toEqual({
      ok: true,
      message: { type: 'hello', payload: {} },
    });
    expect(parseMessage(envelope('effect-settled', { round: 4 }), 'to-operator')).toEqual({
      ok: true,
      message: { type: 'effect-settled', payload: { round: 4 } },
    });
  });

  it('accepts effect-stopping and drops its payload fields', () => {
    expect(
      parseMessage(
        envelope('effect-stopping', { round: 4, at: 1_500, extra: true }),
        'to-operator',
      ),
    ).toEqual({
      ok: true,
      message: { type: 'effect-stopping', payload: { round: 4, at: 1_500 } },
    });
  });

  it.each([
    ['effect-settled', { round: 4, attempt: 7 }],
    ['effect-stopping', { round: 4, attempt: 7, at: 1_500 }],
  ])('accepts %s with its attempt, and rejects an invalid one', (type, payload) => {
    expect(parseMessage(envelope(type, payload), 'to-operator')).toEqual({
      ok: true,
      message: { type, payload },
    });
    for (const attempt of [0, 1.5, '7', null]) {
      expect(parseMessage(envelope(type, { ...payload, attempt }), 'to-operator').ok).toBe(false);
    }
  });

  it('accepts bye and drops its payload fields', () => {
    expect(parseMessage(envelope('bye', { extra: true }), 'to-operator')).toEqual({
      ok: true,
      message: { type: 'bye', payload: {} },
    });
  });

  it('accepts a forwarded shortcut and drops its payload fields', () => {
    expect(
      parseMessage(envelope('shortcut', { action: 'draw', extra: true }), 'to-operator'),
    ).toEqual({
      ok: true,
      message: { type: 'shortcut', payload: { action: 'draw' } },
    });
    expect(parseMessage(envelope('shortcut', { action: 'display' }), 'to-operator').ok).toBe(true);
  });

  it('accepts a visibility report and drops its payload fields', () => {
    expect(parseMessage(envelope('visibility', { hidden: true, extra: 1 }), 'to-operator')).toEqual(
      {
        ok: true,
        message: { type: 'visibility', payload: { hidden: true } },
      },
    );
    expect(parseMessage(envelope('visibility', { hidden: false }), 'to-operator')).toEqual({
      ok: true,
      message: { type: 'visibility', payload: { hidden: false } },
    });
  });

  it.each([
    ['effect-settled without a round', envelope('effect-settled', {})],
    ['effect-settled with a negative round', envelope('effect-settled', { round: -1 })],
    ['effect-stopping without a round', envelope('effect-stopping', { at: 0 })],
    ['effect-stopping with a fractional round', envelope('effect-stopping', { round: 1.5, at: 0 })],
    ['effect-stopping without a time', envelope('effect-stopping', { round: 1 })],
    ['effect-stopping with a text time', envelope('effect-stopping', { round: 1, at: '5' })],
    ['effect-stopping with a negative time', envelope('effect-stopping', { round: 1, at: -1 })],
    [
      'effect-stopping with an infinite time',
      envelope('effect-stopping', { round: 1, at: Infinity }),
    ],
    ['a projection-bound type', envelope('state-sync', { state })],
    ['a shortcut with an unknown action', envelope('shortcut', { action: 'wave' })],
    [
      'a shortcut with fullscreen, which needs a gesture in the projection window',
      envelope('shortcut', { action: 'fullscreen' }),
    ],
    ['a shortcut without an action', envelope('shortcut', {})],
    ['visibility without hidden', envelope('visibility', {})],
    ['visibility with a text hidden', envelope('visibility', { hidden: 'yes' })],
    ['an unknown type', envelope('goodbye', {})],
  ])('rejects %s', (_name, data) => {
    expect(parseMessage(data, 'to-operator').ok).toBe(false);
  });

  it('rejects bye sent to the projection window', () => {
    expect(parseMessage(envelope('bye', {}), 'to-projection').ok).toBe(false);
  });
});

describe('parseMessage envelope checks', () => {
  it.each([
    ['undefined', undefined],
    ['null', null],
    ['a string', 'hello'],
    ['a number', 42],
    ['an array', [envelope('hello', {})]],
    ['another app', { ...envelope('hello', {}), app: 'other' }],
    ['a missing version', { app: PROTOCOL_APP, type: 'hello', payload: {} }],
    ['a newer version', { ...envelope('hello', {}), version: PROTOCOL_VERSION + 1 }],
    ['a string version', { ...envelope('hello', {}), version: '1' }],
    ['a missing payload', { app: PROTOCOL_APP, version: PROTOCOL_VERSION, type: 'hello' }],
    ['a null payload', envelope('hello', null)],
    ['an array payload', envelope('hello', [])],
  ])('rejects %s without throwing', (_name, data) => {
    for (const direction of ['to-projection', 'to-operator'] as const) {
      expect(parseMessage(data, direction).ok).toBe(false);
    }
  });

  it('rejects data whose getters throw, without throwing', () => {
    const data = {
      app: PROTOCOL_APP,
      version: PROTOCOL_VERSION,
      type: 'hello',
      get payload(): unknown {
        throw new Error('boom');
      },
    };
    expect(parseMessage(data, 'to-operator')).toEqual({
      ok: false,
      reason: expect.stringContaining('boom') as unknown,
    });
  });
});
