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
 * A projection view (renderer) and the operator link to it, joined by queued messages like
 * `postMessage`. Nothing is delivered until the queue is flushed, and a message posted before the
 * view has loaded (before `load()`) is lost, as in a browser.
 */
function view(queue: (() => void)[], getState: () => GameState) {
  let operatorListener: ((event: MessageEventLike) => void) | null = null;
  const screens: ProjectionScreen[] = [];
  let loaded = false;

  const window: ProjectionWindowHandle = {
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
    queue.push(() => operatorListener?.({ data, origin: ORIGIN, source: window }));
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
    openWindow: () => window,
    addMessageListener: (listener) => {
      operatorListener = listener;
      return () => {
        operatorListener = null;
      };
    },
    getState,
    logger: { warn: vi.fn() },
    setInterval: () => 1,
    clearInterval: () => undefined,
  });

  /** The view loads and says hello. */
  const load = () => {
    link.open();
    loaded = true;
    postToOperator(createMessage({ type: 'hello', payload: {} }));
  };
  return { link, load, screen: () => screens.at(-1) };
}

/**
 * The operator side (draw controller and links) with a projection window and, like the operator
 * window, a preview whose link does not settle draws.
 */
function setup() {
  let state: GameState = createGameState({ pool: { min: 1, max: 3 }, settings: { minSpinMs: 0 } });
  const queue: (() => void)[] = [];
  const projection = view(queue, () => state);
  const preview = view(queue, () => state);
  const link = projection.link;

  const controller = createDrawController({
    getState: () => state,
    setState: (next) => {
      state = next;
      preview.link.syncState();
      link.syncState();
    },
    random: { nextUint32: () => 0 },
    now: () => 1_000,
    setTimeout: () => 1,
    clearTimeout: () => undefined,
    sounds: { play: () => undefined, loop: () => () => undefined },
    soundsFor: () => ({}),
    send: (message) => {
      preview.link.send(message);
      return link.send(message);
    },
  });
  bindDrawToLink(controller, link);
  bindDrawToLink(controller, preview.link, { settles: false });

  const flush = () => {
    while (queue.length > 0) {
      queue.shift()?.();
    }
  };
  /** The projection window loads and says hello. */
  const connect = () => {
    projection.load();
    flush();
  };
  /** The preview loads and says hello. */
  const connectPreview = () => {
    preview.load();
    flush();
  };
  return {
    controller,
    link,
    flush,
    connect,
    connectPreview,
    screen: projection.screen,
    previewScreen: preview.screen,
    state: () => state,
  };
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

  it('keeps the preview drawing until Stop when it first connects mid-spin', () => {
    const t = setup();
    t.connect();
    // The preview has not loaded yet: its effect-start is lost.
    t.controller.press();
    t.flush();
    expect(t.controller.phase).toBe('spinning');

    t.connectPreview();
    expect(t.previewScreen()?.current).toBeNull();
    expect(t.previewScreen()?.message).toBe(en.projectionDrawing);
    expect(t.controller.phase).toBe('spinning');

    t.controller.press();
    t.flush();
    const drawn = t.state().history[0];
    const shown = { number: drawn?.number, label: drawn?.label };
    expect(t.previewScreen()?.current).toEqual(shown);
    expect(t.screen()?.current).toEqual(shown);
    expect(t.controller.phase).toBe('waiting');
  });

  it('leaves settling to the projection window, not the preview', () => {
    const t = setup();
    t.connectPreview();
    t.connect();
    t.controller.press();
    t.flush();
    const settled = vi.spyOn(t.controller, 'settled');
    t.controller.press();
    t.flush();
    // Both views settle the round, but only the projection window's message reaches the controller.
    expect(settled).toHaveBeenCalledTimes(1);
    expect(t.controller.phase).toBe('waiting');
  });
});
