import { describe, expect, it, vi } from 'vitest';
import { createGameState } from '../core';
import { CLOSED_POLL_MS } from './operatorLink';
import {
  createProjectionLink,
  type OperatorWindowHandle,
  type ProjectionLinkOptions,
} from './projectionLink';
import { createMessage } from './protocol';
import type { MessageEventLike } from './windowMessaging';

const ORIGIN = 'http://localhost:4173';

function setup(overrides: Partial<ProjectionLinkOptions> = {}) {
  const posted: { message: unknown; targetOrigin: string }[] = [];
  const opener: OperatorWindowHandle & { closed: boolean } = {
    closed: false,
    postMessage: (message, targetOrigin) => posted.push({ message, targetOrigin }),
  };
  let listener: ((event: MessageEventLike) => void) | null = null;
  let poll: (() => void) | null = null;
  const options: ProjectionLinkOptions = {
    origin: ORIGIN,
    opener,
    addMessageListener: (l) => {
      listener = l;
      return () => {
        listener = null;
      };
    },
    logger: { warn: vi.fn() },
    onMessage: vi.fn(),
    onOperatorClosed: vi.fn(),
    setInterval: vi.fn((callback: () => void) => {
      poll = callback;
      return 7;
    }),
    clearInterval: vi.fn(() => {
      poll = null;
    }),
    ...overrides,
  };
  const link = createProjectionLink(options);
  const receive = (data: unknown, event: Partial<MessageEventLike> = {}) =>
    listener?.({ data, origin: ORIGIN, source: options.opener, ...event });
  return {
    link,
    options,
    opener,
    posted,
    receive,
    tick: () => poll?.(),
    hasListener: () => listener !== null,
  };
}

describe('createProjectionLink', () => {
  it('says hello to the operator window on start', () => {
    const t = setup();
    expect(t.link.hasOperator).toBe(true);
    expect(t.posted).toEqual([
      { message: createMessage({ type: 'hello', payload: {} }), targetOrigin: ORIGIN },
    ]);
  });

  it('passes valid messages to the renderer', () => {
    const t = setup();
    const state = createGameState();
    t.receive(structuredClone(createMessage({ type: 'state-sync', payload: { state } })));
    t.receive(createMessage({ type: 'display-mode', payload: { mode: 'board' } }));
    expect(t.options.onMessage).toHaveBeenNthCalledWith(1, {
      type: 'state-sync',
      payload: { state },
    });
    expect(t.options.onMessage).toHaveBeenNthCalledWith(2, {
      type: 'display-mode',
      payload: { mode: 'board' },
    });
  });

  it('reports an effect that starts landing, with the time it starts', () => {
    const t = setup({ now: () => 12_345 });
    t.link.stopping(3);
    expect(t.posted.at(-1)).toEqual({
      message: createMessage({ type: 'effect-stopping', payload: { round: 3, at: 12_345 } }),
      targetOrigin: ORIGIN,
    });
  });

  it('reports a settled effect', () => {
    const t = setup();
    t.link.settle(3);
    expect(t.posted.at(-1)).toEqual({
      message: createMessage({ type: 'effect-settled', payload: { round: 3 } }),
      targetOrigin: ORIGIN,
    });
  });

  it('repeats the attempt of the last effect-start in its reports', () => {
    const t = setup({ now: () => 12_345 });
    const start = (attempt?: number) =>
      createMessage({
        type: 'effect-start',
        payload: {
          round: 3,
          number: 42,
          label: null,
          effect: 'simple',
          reason: 'normal',
          ...(attempt === undefined ? {} : { attempt }),
        },
      });
    t.receive(start(1));
    t.receive(start(2));
    t.link.stopping(3);
    expect(t.posted.at(-1)?.message).toEqual(
      createMessage({ type: 'effect-stopping', payload: { round: 3, attempt: 2, at: 12_345 } }),
    );
    t.link.settle(3);
    expect(t.posted.at(-1)?.message).toEqual(
      createMessage({ type: 'effect-settled', payload: { round: 3, attempt: 2 } }),
    );
    // An operator page from before an update sends no attempt, and gets none back.
    t.receive(start());
    t.link.settle(3);
    expect(t.posted.at(-1)?.message).toEqual(
      createMessage({ type: 'effect-settled', payload: { round: 3 } }),
    );
  });

  it('reports whether the window is hidden', () => {
    const t = setup();
    t.link.visibility(true);
    expect(t.posted.at(-1)).toEqual({
      message: createMessage({ type: 'visibility', payload: { hidden: true } }),
      targetOrigin: ORIGIN,
    });
    t.link.visibility(false);
    expect(t.posted.at(-1)).toEqual({
      message: createMessage({ type: 'visibility', payload: { hidden: false } }),
      targetOrigin: ORIGIN,
    });
  });

  it('forwards a shortcut key to the operator window', () => {
    const t = setup();
    t.link.shortcut('draw');
    expect(t.posted.at(-1)).toEqual({
      message: createMessage({ type: 'shortcut', payload: { action: 'draw' } }),
      targetOrigin: ORIGIN,
    });
  });

  it('says bye when the window goes away', () => {
    const t = setup();
    t.link.goodbye();
    expect(t.posted.at(-1)).toEqual({
      message: createMessage({ type: 'bye', payload: {} }),
      targetOrigin: ORIGIN,
    });
  });

  it('says hello again on request', () => {
    const t = setup();
    t.link.hello();
    expect(t.posted).toHaveLength(2);
    expect(t.posted.at(-1)?.message).toEqual(createMessage({ type: 'hello', payload: {} }));
  });

  it.each([
    ['another origin', 'x', { origin: 'https://evil.test' }],
    ['another window', 'x', { source: {} }],
    ['garbage', 'garbage', {}],
    ['an operator-bound type', createMessage({ type: 'hello', payload: {} }), {}],
    [
      'an invalid game state',
      {
        ...createMessage({ type: 'hello', payload: {} }),
        type: 'state-sync',
        payload: { state: {} },
      },
      {},
    ],
  ])('ignores and logs %s, never throws', (_name, data, event) => {
    const t = setup();
    const message =
      data === 'x' ? createMessage({ type: 'display-mode', payload: { mode: 'board' } }) : data;
    expect(() => t.receive(message, event)).not.toThrow();
    expect(t.options.onMessage).not.toHaveBeenCalled();
    expect(t.options.logger.warn).toHaveBeenCalledOnce();
  });

  it('logs and sends nothing without an operator window', () => {
    const t = setup({ opener: null });
    expect(t.link.hasOperator).toBe(false);
    expect(t.posted).toEqual([]);
    expect(t.options.logger.warn).toHaveBeenCalledOnce();
    t.receive(createMessage({ type: 'display-mode', payload: { mode: 'board' } }), {
      source: null,
    });
    expect(t.options.onMessage).not.toHaveBeenCalled();
    expect(() => t.link.settle(1)).not.toThrow();
    expect(() => t.link.hello()).not.toThrow();
    expect(() => t.link.goodbye()).not.toThrow();
    expect(() => t.link.shortcut('mute')).not.toThrow();
    expect(() => t.link.visibility(true)).not.toThrow();
  });

  it('logs instead of throwing when the operator window cannot be reached', () => {
    const t = setup({
      opener: {
        closed: false,
        postMessage: () => {
          throw new Error('gone');
        },
      },
    });
    expect(t.options.logger.warn).toHaveBeenCalledOnce();
    expect(() => t.link.settle(1)).not.toThrow();
    expect(() => t.link.goodbye()).not.toThrow();
  });

  it('posts with "*" when the page has an opaque origin', () => {
    const t = setup({ origin: 'null' });
    expect(t.posted[0]?.targetOrigin).toBe('*');
  });

  it('reports once that the operator window was closed, and stops checking', () => {
    const t = setup();
    expect(t.options.setInterval).toHaveBeenCalledWith(expect.any(Function), CLOSED_POLL_MS);
    // A reload of the operator window keeps it open.
    t.tick();
    t.tick();
    expect(t.options.onOperatorClosed).not.toHaveBeenCalled();

    t.opener.closed = true;
    t.tick();
    t.tick();
    expect(t.options.onOperatorClosed).toHaveBeenCalledOnce();
    expect(t.options.clearInterval).toHaveBeenCalledExactlyOnceWith(7);
  });

  it('does not check for a closed operator window when there never was one', () => {
    const t = setup({ opener: null });
    expect(t.options.setInterval).not.toHaveBeenCalled();
    expect(t.options.onOperatorClosed).not.toHaveBeenCalled();
  });

  it('stops checking for a closed operator window on dispose', () => {
    const t = setup();
    t.link.dispose();
    expect(t.options.clearInterval).toHaveBeenCalledExactlyOnceWith(7);
  });

  it('stops listening on dispose', () => {
    const t = setup();
    t.link.dispose();
    expect(t.hasListener()).toBe(false);
  });
});
