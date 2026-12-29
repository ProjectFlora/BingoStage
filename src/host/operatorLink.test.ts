import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createGameState } from '../core';
import {
  CLOSED_POLL_MS,
  createOperatorLink,
  type OperatorLinkOptions,
  PROJECTION_WINDOW_NAME,
  type ProjectionWindowHandle,
} from './operatorLink';
import { createMessage } from './protocol';
import type { MessageEventLike } from './windowMessaging';

const ORIGIN = 'https://example.test';

class FakeWindow implements ProjectionWindowHandle {
  closed = false;
  readonly posted: { message: unknown; targetOrigin: string }[] = [];
  readonly focus = vi.fn();
  postMessage(message: unknown, targetOrigin: string): void {
    this.posted.push({ message, targetOrigin });
  }
}

function setup(overrides: Partial<OperatorLinkOptions> = {}) {
  const projection = new FakeWindow();
  let listener: ((event: MessageEventLike) => void) | null = null;
  const timers = new Map<number, () => void>();
  let nextTimer = 1;
  const state = createGameState();
  const options: OperatorLinkOptions = {
    origin: ORIGIN,
    projectionUrl: '?view=projection',
    openWindow: vi.fn(() => projection),
    addMessageListener: (l) => {
      listener = l;
      return () => {
        listener = null;
      };
    },
    getState: () => state,
    logger: { warn: vi.fn() },
    setInterval: (callback) => {
      timers.set(nextTimer, callback);
      return nextTimer++;
    },
    clearInterval: (id) => timers.delete(id as number),
    ...overrides,
  };
  const link = createOperatorLink(options);
  const receive = (data: unknown, event: Partial<MessageEventLike> = {}) =>
    listener?.({ data, origin: ORIGIN, source: projection, ...event });
  const tick = () => [...timers.values()].forEach((callback) => callback());
  return {
    link,
    options,
    projection,
    state,
    receive,
    tick,
    timers,
    hasListener: () => listener !== null,
  };
}

const hello = createMessage({ type: 'hello', payload: {} });

describe('createOperatorLink', () => {
  let t: ReturnType<typeof setup>;
  beforeEach(() => {
    t = setup();
  });

  it('starts not connected', () => {
    expect(t.link.status).toBe('not-connected');
  });

  it('opens the projection window by name and polls whether it was closed', () => {
    expect(t.link.open()).toBe('opened');
    expect(t.options.openWindow).toHaveBeenCalledWith('?view=projection', PROJECTION_WINDOW_NAME);
    expect(t.timers.size).toBe(1);
    // Opening alone does not connect: the projection has not said hello yet.
    expect(t.link.status).toBe('not-connected');
  });

  it('focuses the open projection window instead of opening another', () => {
    t.link.open();
    expect(t.link.open()).toBe('focused');
    expect(t.projection.focus).toHaveBeenCalledOnce();
    expect(t.options.openWindow).toHaveBeenCalledOnce();
  });

  it('reports a blocked popup', () => {
    t = setup({ openWindow: () => null });
    expect(t.link.open()).toBe('blocked');
    expect(t.link.status).toBe('not-connected');
    expect(t.link.send({ type: 'display-mode', payload: { mode: 'board' } })).toBe(false);
  });

  it('connects on hello and answers with the current state', () => {
    const statuses: string[] = [];
    t.link.onStatusChange((s) => statuses.push(s));
    t.link.open();
    t.receive(hello);
    expect(t.link.status).toBe('connected');
    expect(statuses).toEqual(['connected']);
    expect(t.projection.posted).toEqual([
      {
        message: createMessage({ type: 'state-sync', payload: { state: t.state } }),
        targetOrigin: ORIGIN,
      },
    ]);
  });

  it('passes hello to listeners before it answers with the state', () => {
    t.link.onMessage((message) => {
      if (message.type === 'hello') {
        t.link.send({ type: 'display-mode', payload: { mode: 'board' } });
      }
    });
    t.link.open();
    t.receive(hello);
    expect(t.projection.posted.map((p) => (p.message as { type: string }).type)).toEqual([
      'display-mode',
      'state-sync',
    ]);
  });

  it('answers every hello, so a reloaded projection gets the state again', () => {
    t.link.open();
    t.receive(hello);
    t.receive(hello);
    expect(t.projection.posted).toHaveLength(2);
  });

  it('sends commands to the projection window', () => {
    t.link.open();
    expect(t.link.send({ type: 'effect-stop-request', payload: { round: 1 } })).toBe(true);
    expect(t.projection.posted.at(-1)).toEqual({
      message: createMessage({ type: 'effect-stop-request', payload: { round: 1 } }),
      targetOrigin: ORIGIN,
    });
  });

  it('reads the state from a new source once it is handed to a new owner', () => {
    // The single-screen mode opens the link with its own state and hands it to the operator
    // window, which keeps the game from then on.
    const handedOver = {
      ...createGameState(),
      history: [
        { number: 7, label: null, round: 1, timestamp: 1, effect: 'basic', reason: 'normal' },
      ],
    } as const;
    const syncOf = (state: unknown) => ({
      message: createMessage({ type: 'state-sync', payload: { state } as never }),
      targetOrigin: ORIGIN,
    });
    t.link.open();
    t.link.setStateSource(() => handedOver);

    t.link.syncState();
    expect(t.projection.posted.at(-1)).toEqual(syncOf(handedOver));
    // A reloaded projection window gets the new owner's state too.
    t.receive(hello);
    expect(t.projection.posted.at(-1)).toEqual(syncOf(handedOver));
    expect(t.projection.posted).not.toContainEqual(syncOf(t.state));
  });

  it('passes valid projection messages to listeners', () => {
    const received: unknown[] = [];
    t.link.onMessage((m) => received.push(m));
    t.link.open();
    t.receive(createMessage({ type: 'effect-settled', payload: { round: 2 } }));
    expect(received).toEqual([{ type: 'effect-settled', payload: { round: 2 } }]);
  });

  it('becomes not connected once the projection window is closed', () => {
    const statuses: string[] = [];
    t.link.onStatusChange((s) => statuses.push(s));
    t.link.open();
    t.receive(hello);
    t.projection.closed = true;
    t.tick();
    expect(t.link.status).toBe('not-connected');
    expect(statuses).toEqual(['connected', 'not-connected']);
    expect(t.timers.size).toBe(0);
    expect(t.link.send({ type: 'display-mode', payload: { mode: 'board' } })).toBe(false);
  });

  it('opens a new window after the previous one was closed', () => {
    t.link.open();
    t.projection.closed = true;
    expect(t.link.open()).toBe('opened');
    expect(t.options.openWindow).toHaveBeenCalledTimes(2);
  });

  it('polls at the documented interval', () => {
    const setIntervalSpy = vi.fn(() => 1);
    t = setup({ setInterval: setIntervalSpy });
    t.link.open();
    expect(setIntervalSpy).toHaveBeenCalledWith(expect.any(Function), CLOSED_POLL_MS);
  });

  describe('recovers when the projection window closes or reloads', () => {
    const bye = createMessage({ type: 'bye', payload: {} });
    const effectStart = {
      type: 'effect-start',
      payload: { round: 3, number: 42, label: null, effect: 'basic', reason: 'normal' },
    } as const;
    let received: unknown[];
    let statuses: string[];

    beforeEach(() => {
      received = [];
      statuses = [];
      t.link.onMessage((m) => received.push(m));
      t.link.onStatusChange((s) => statuses.push(s));
      t.link.open();
      t.receive(hello);
    });

    const settledReports = () =>
      received.filter((m) => (m as { type: string }).type === 'effect-settled');

    it('becomes not connected on bye, and connected again with the state on the next hello', () => {
      t.receive(bye);
      expect(t.link.status).toBe('not-connected');
      t.receive(hello);
      expect(t.link.status).toBe('connected');
      expect(statuses).toEqual(['connected', 'not-connected', 'connected']);
      expect(t.projection.posted.at(-1)).toEqual({
        message: createMessage({ type: 'state-sync', payload: { state: t.state } }),
        targetOrigin: ORIGIN,
      });
      // The window was only reloaded: it is still the one the link talks to and polls.
      expect(t.timers.size).toBe(1);
    });

    it.each([
      ['bye', () => t.receive(bye)],
      [
        'a detected close',
        () => {
          t.projection.closed = true;
          t.tick();
        },
      ],
      ['a hello from a reloaded page whose bye was lost', () => t.receive(hello)],
    ])('reports an effect interrupted by %s as settled, once', (_name, interrupt) => {
      t.link.send(effectStart);
      interrupt();
      expect(settledReports()).toEqual([{ type: 'effect-settled', payload: { round: 3 } }]);
      t.receive(bye);
      t.receive(hello);
      expect(settledReports()).toHaveLength(1);
    });

    it('does not report an effect sent while not connected as settled on the next hello', () => {
      t.receive(bye);
      // The page is reloading: the effect is lost before it starts, and the round still runs.
      t.link.send(effectStart);
      t.receive(hello);
      expect(settledReports()).toEqual([]);
      // Nothing stays pending for it either: only an effect sent again can be interrupted.
      t.receive(bye);
      expect(settledReports()).toEqual([]);
    });

    it('reports nothing extra after the effect settled normally', () => {
      t.link.send(effectStart);
      t.receive(createMessage({ type: 'effect-settled', payload: { round: 3 } }));
      t.receive(bye);
      t.receive(hello);
      expect(settledReports()).toEqual([{ type: 'effect-settled', payload: { round: 3 } }]);
    });

    it('keeps an effect pending when another round settles', () => {
      t.link.send(effectStart);
      t.receive(createMessage({ type: 'effect-settled', payload: { round: 2 } }));
      t.receive(bye);
      expect(settledReports()).toEqual([
        { type: 'effect-settled', payload: { round: 2 } },
        { type: 'effect-settled', payload: { round: 3 } },
      ]);
    });

    it('numbers every effect it sends', () => {
      t.link.send(effectStart);
      t.link.send(effectStart);
      const starts = t.projection.posted
        .map(({ message }) => message as { type: string; payload: unknown })
        .filter((message) => message.type === 'effect-start');
      expect(starts.map((message) => message.payload)).toEqual([
        { ...effectStart.payload, attempt: 1 },
        { ...effectStart.payload, attempt: 2 },
      ]);
    });

    it('drops the reports of an earlier effect with the same round (#33)', () => {
      t.link.send(effectStart);
      t.link.send(effectStart);
      received = [];
      const stopping = (attempt: number) =>
        createMessage({ type: 'effect-stopping', payload: { round: 3, attempt, at: 0 } });
      const settled = (attempt: number) =>
        createMessage({ type: 'effect-settled', payload: { round: 3, attempt } });
      t.receive(stopping(1));
      t.receive(settled(1));
      expect(received).toEqual([]);
      t.receive(stopping(2));
      t.receive(settled(2));
      expect(received).toEqual([
        { type: 'effect-stopping', payload: { round: 3, attempt: 2, at: 0 } },
        { type: 'effect-settled', payload: { round: 3, attempt: 2 } },
      ]);
    });

    it('does not report a replaced effect when the next one finds the window closed (#33)', () => {
      t.link.send(effectStart);
      t.projection.closed = true;
      expect(t.link.send(effectStart)).toBe(false);
      expect(t.link.status).toBe('not-connected');
      expect(settledReports()).toEqual([]);
    });

    it('leaves nothing pending when the effect could not be sent', () => {
      t.projection.closed = true;
      expect(t.link.send(effectStart)).toBe(false);
      t.link.open();
      t.receive(hello);
      expect(settledReports()).toEqual([]);
    });

    it('sends the current state to a window reopened mid-game', () => {
      const midGame = {
        ...createGameState(),
        history: [
          { number: 42, label: null, round: 1, timestamp: 1, effect: 'basic', reason: 'normal' },
        ],
        displayMode: 'board',
      } as const;
      const reopened = new FakeWindow();
      t = setup({ getState: () => midGame });
      vi.mocked(t.options.openWindow)
        .mockReturnValueOnce(t.projection)
        .mockReturnValueOnce(reopened);
      t.link.open();
      t.receive(hello);
      t.projection.closed = true;
      t.tick();
      expect(t.link.status).toBe('not-connected');
      expect(t.link.open()).toBe('opened');
      t.receive(hello, { source: reopened });
      expect(t.link.status).toBe('connected');
      expect(reopened.posted).toEqual([
        {
          message: createMessage({ type: 'state-sync', payload: { state: midGame } }),
          targetOrigin: ORIGIN,
        },
      ]);
    });
  });

  describe('ignores and logs, never throws', () => {
    beforeEach(() => {
      t.link.open();
    });

    it.each([
      ['another origin', { origin: 'https://evil.test' }],
      ['another window', { source: {} }],
      ['no source', { source: null }],
    ])('a message from %s', (_name, event) => {
      expect(() => t.receive(hello, event)).not.toThrow();
      expect(t.link.status).toBe('not-connected');
      expect(t.projection.posted).toHaveLength(0);
      expect(t.options.logger.warn).toHaveBeenCalledOnce();
    });

    it.each([
      ['garbage', 'garbage'],
      ['an unknown type', { ...hello, type: 'goodbye' }],
      ['a wrong version', { ...hello, version: 99 }],
      [
        'a projection-bound type',
        createMessage({ type: 'display-mode', payload: { mode: 'board' } }),
      ],
    ])('%s', (_name, data) => {
      const received: unknown[] = [];
      t.link.onMessage((m) => received.push(m));
      expect(() => t.receive(data)).not.toThrow();
      expect(received).toEqual([]);
      expect(t.link.status).toBe('not-connected');
      expect(t.options.logger.warn).toHaveBeenCalledOnce();
    });

    it('a hello that arrives before any window was opened', () => {
      t = setup();
      expect(() => t.receive(hello)).not.toThrow();
      expect(t.link.status).toBe('not-connected');
    });
  });

  it('posts with "*" when the page has an opaque origin', () => {
    t = setup({ origin: 'null' });
    t.link.open();
    t.receive(hello, { origin: 'null' });
    expect(t.link.status).toBe('connected');
    expect(t.projection.posted[0]?.targetOrigin).toBe('*');
  });

  it('stops listening and polling on dispose', () => {
    t.link.open();
    t.link.dispose();
    expect(t.hasListener()).toBe(false);
    expect(t.timers.size).toBe(0);
  });

  describe('projection hidden tracking (#105)', () => {
    const hidden = (value: boolean) =>
      createMessage({ type: 'visibility', payload: { hidden: value } });

    it('starts not hidden', () => {
      expect(t.link.projectionHidden).toBe(false);
    });

    it('tracks the hidden flag from visibility reports and notifies listeners', () => {
      t.link.open();
      t.receive(hello);
      const changes: boolean[] = [];
      t.link.onProjectionHiddenChange((value) => changes.push(value));
      t.receive(hidden(true));
      expect(t.link.projectionHidden).toBe(true);
      // A repeated report changes nothing.
      t.receive(hidden(true));
      t.receive(hidden(false));
      expect(t.link.projectionHidden).toBe(false);
      expect(changes).toEqual([true, false]);
    });

    it('resets the flag when the window says bye', () => {
      t.link.open();
      t.receive(hello);
      t.receive(hidden(true));
      expect(t.link.projectionHidden).toBe(true);
      t.receive(createMessage({ type: 'bye', payload: {} }));
      expect(t.link.projectionHidden).toBe(false);
      expect(t.link.status).toBe('not-connected');
    });

    it('resets the flag when the window is found closed', () => {
      t.link.open();
      t.receive(hello);
      t.receive(hidden(true));
      t.projection.closed = true;
      t.tick();
      expect(t.link.projectionHidden).toBe(false);
      expect(t.link.status).toBe('not-connected');
    });

    it('does not track a report from another window', () => {
      t.link.open();
      t.receive(hello);
      t.receive(hidden(true), { source: {} });
      expect(t.link.projectionHidden).toBe(false);
    });
  });
});
