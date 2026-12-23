import { describe, expect, it, vi } from 'vitest';
import { createGameState, type GameState } from '../core';
import { en } from '../i18n/messages/en';
import { createDrawController } from './drawController';
import { bindDrawToLink } from './drawLink';
import { createOperatorLink, type ProjectionWindowHandle } from './operatorLink';
import { createProjectionRenderer, type ProjectionScreen } from './projectionRenderer';
import { createMessage, parseMessage } from './protocol';
import type { MessageEventLike } from './windowMessaging';

const ORIGIN = 'https://example.test';

/**
 * The operator side (draw controller and link) and a projection window (renderer), joined by
 * queued messages like `postMessage`. Nothing is delivered until `flush()`, and a message posted
 * before the projection window has loaded (before `connect()`) is lost, as in a browser.
 */
function setup() {
  let state: GameState = createGameState({ pool: { min: 1, max: 3 }, settings: { minSpinMs: 0 } });
  let operatorListener: ((event: MessageEventLike) => void) | null = null;
  const queue: (() => void)[] = [];
  const screens: ProjectionScreen[] = [];
  let loaded = false;

  const projection: ProjectionWindowHandle = {
    closed: false,
    focus: vi.fn(),
    postMessage: (data) => {
      if (!loaded) {
        return;
      }
      queue.push(() => {
        const result = parseMessage(data, 'to-projection');
        if (result.ok) {
          renderer.render(result.message);
        }
      });
    },
  };
  const postToOperator = (data: unknown) => {
    queue.push(() => operatorListener?.({ data, origin: ORIGIN, source: projection }));
  };
  const renderer = createProjectionRenderer({
    messages: en,
    show: (screen) => screens.push(screen),
    settle: (round) =>
      postToOperator(createMessage({ type: 'effect-settled', payload: { round } })),
  });

  const link = createOperatorLink({
    origin: ORIGIN,
    projectionUrl: '?view=projection',
    openWindow: () => projection,
    addMessageListener: (listener) => {
      operatorListener = listener;
      return () => {
        operatorListener = null;
      };
    },
    getState: () => state,
    logger: { warn: vi.fn() },
    setInterval: () => 1,
    clearInterval: () => undefined,
  });
  const controller = createDrawController({
    getState: () => state,
    setState: (next) => {
      state = next;
      link.syncState();
    },
    random: { nextUint32: () => 0 },
    now: () => 1_000,
    setTimeout: () => 1,
    clearTimeout: () => undefined,
    sounds: { play: () => undefined, loop: () => () => undefined },
    soundsFor: () => ({}),
    send: (message) => link.send(message),
  });
  bindDrawToLink(controller, link);

  const flush = () => {
    while (queue.length > 0) {
      queue.shift()?.();
    }
  };
  /** The projection window loads and says hello. */
  const connect = () => {
    link.open();
    loaded = true;
    postToOperator(createMessage({ type: 'hello', payload: {} }));
    flush();
  };
  const screen = () => screens.at(-1);
  return { controller, link, flush, connect, screen, state: () => state };
}

describe('bindDrawToLink', () => {
  it('keeps a draw usable when the projection window first connects mid-spin', () => {
    const t = setup();
    t.controller.press();
    expect(t.controller.phase).toBe('spinning');

    t.connect();
    expect(t.link.status).toBe('connected');
    // The number stays hidden until the stop.
    expect(t.screen()?.current).toBeNull();
    expect(t.screen()?.message).toBe(en.projectionDrawing);

    t.controller.press();
    t.flush();
    const drawn = t.state().history[0];
    expect(t.screen()?.current).toEqual({ number: drawn?.number, label: drawn?.label });
    expect(t.controller.phase).toBe('waiting');
  });

  it('keeps a draw spinning when it starts while the projection window is still loading', () => {
    const t = setup();
    t.link.open();
    // The window exists but has not loaded: the effect-start is lost.
    t.controller.press();
    expect(t.controller.phase).toBe('spinning');

    t.connect();
    // The first hello is not a reload: the round keeps spinning with its number hidden.
    expect(t.controller.phase).toBe('spinning');
    expect(t.screen()?.current).toBeNull();
    expect(t.screen()?.message).toBe(en.projectionDrawing);

    t.controller.press();
    t.flush();
    const drawn = t.state().history[0];
    expect(t.screen()?.current).toEqual({ number: drawn?.number, label: drawn?.label });
    expect(t.controller.phase).toBe('waiting');
  });

  it('settles a stop that was sent before the projection window said hello', () => {
    const t = setup();
    t.controller.press();
    t.link.open();
    // The window exists but has not loaded: the stop is lost, and the round waits to settle.
    t.controller.press();
    expect(t.controller.phase).toBe('revealing');

    t.connect();
    expect(t.controller.phase).toBe('waiting');
    expect(t.screen()?.current).toEqual({
      number: t.state().history[0]?.number,
      label: t.state().history[0]?.label,
    });
  });

  it('sends nothing extra on hello while waiting', () => {
    const t = setup();
    const send = vi.spyOn(t.link, 'send');
    t.connect();
    expect(send).not.toHaveBeenCalled();
    expect(t.screen()?.current).toBeNull();
    expect(t.screen()?.message).toBe(en.projectionWaiting);
  });
});
