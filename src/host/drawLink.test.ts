import { describe, expect, it, vi } from 'vitest';
import { createGameState, type GameState } from '../core';
import { en } from '../i18n/messages/en';
import { createDrawController } from './drawController';
import { bindDrawToLink, createDrawSender } from './drawLink';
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
 * window, a preview whose link settles a draw only when it alone received the stop.
 */
function setup() {
  let state: GameState = createGameState({ pool: { min: 1, max: 3 }, settings: { minSpinMs: 0 } });
  const queue: (() => void)[] = [];
  const projection = view(queue, () => state);
  const preview = view(queue, () => state);
  const link = projection.link;
  const played: string[] = [];
  const sender = createDrawSender(link, preview.link);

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
    sounds: { play: (id) => played.push(id), loop: () => () => undefined },
    soundsFor: () => ({ reveal: 'reveal' }),
    send: sender.send,
  });
  bindDrawToLink(controller, link);
  bindDrawToLink(controller, preview.link, { settles: sender.previewSettles });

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
    previewLink: preview.link,
    played,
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

  it('finishes a draw stopped while the projection window never says hello', () => {
    const t = setup();
    t.connectPreview();
    t.link.open();
    // The popup stays open on a failed load: it never says hello and drops what it is sent.
    t.controller.press();
    t.flush();
    expect(t.controller.phase).toBe('spinning');

    t.controller.press();
    t.flush();
    const drawn = t.state().history[0];
    const shown = { number: drawn?.number, label: drawn?.label };
    // The round settles here instead of waiting for a handshake that never comes.
    expect(t.controller.phase).toBe('waiting');
    expect(t.link.status).toBe('not-connected');
    expect(t.previewScreen()?.current).toEqual(shown);

    // The next draw works as usual.
    t.controller.press();
    expect(t.controller.phase).toBe('spinning');
    expect(t.state().history).toHaveLength(2);
  });

  it('shows the settled number when the projection window connects after the stop', () => {
    const t = setup();
    t.controller.press();
    t.link.open();
    // The window exists but has not loaded: the stop is lost, so the round settles here.
    t.controller.press();
    expect(t.controller.phase).toBe('waiting');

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

  it('keeps a stop waiting for the projection window once it is connected', () => {
    const t = setup();
    t.connect();
    t.controller.press();
    t.flush();
    t.controller.press();
    // The connected window settles the round; until its message arrives, the round is revealing.
    expect(t.controller.phase).toBe('revealing');
    t.flush();
    expect(t.controller.phase).toBe('waiting');
  });

  it('waits for the preview to land when it is the only display', () => {
    const t = setup();
    t.connectPreview();
    t.controller.press();
    t.flush();
    t.controller.press();
    // The preview is still landing: no reveal cue, and the next draw is not available yet.
    expect(t.controller.phase).toBe('revealing');
    expect(t.played).toEqual([]);
    t.controller.press();
    expect(t.state().history).toHaveLength(1);

    t.flush();
    const drawn = t.state().history[0];
    expect(t.previewScreen()?.current).toEqual({ number: drawn?.number, label: drawn?.label });
    expect(t.controller.phase).toBe('waiting');
    expect(t.played).toEqual(['reveal']);

    t.controller.press();
    expect(t.state().history).toHaveLength(2);
  });

  it('ends the round when the preview that settles it reloads before landing', () => {
    const t = setup();
    t.connectPreview();
    t.controller.press();
    t.flush();
    t.controller.press();
    expect(t.controller.phase).toBe('revealing');

    // The preview reloads: its new page says hello before the old one could settle.
    t.connectPreview();
    expect(t.controller.phase).toBe('waiting');
    t.controller.press();
    expect(t.state().history).toHaveLength(2);
  });

  it('does not let the preview end a spin when it reloads', () => {
    const t = setup();
    t.connectPreview();
    t.controller.press();
    t.flush();

    t.connectPreview();
    // Before the stop, the preview does not settle: the round keeps spinning.
    expect(t.controller.phase).toBe('spinning');
  });

  it('settles at once when neither display is connected', () => {
    const t = setup();
    t.controller.press();
    t.controller.press();
    expect(t.controller.phase).toBe('waiting');
    expect(t.played).toEqual(['reveal']);
  });
});

describe('createDrawSender', () => {
  type Status = 'connected' | 'not-connected';
  const links = (status: Status, sent: boolean, previewStatus: Status = 'not-connected') => ({
    projection: { status, send: vi.fn(() => sent) },
    preview: { status: previewStatus, send: vi.fn(() => true) },
  });
  const start = {
    type: 'effect-start',
    payload: { round: 1, number: 1, label: '1', effect: 'simple', reason: 'normal' },
  } as const;
  const message = { type: 'effect-stop-request', payload: { round: 1 } } as const;

  it('sends to the preview and the projection window', () => {
    const { projection, preview } = links('connected', true, 'connected');
    const sender = createDrawSender(projection, preview);
    expect(sender.send(message)).toBe(true);
    expect(preview.send).toHaveBeenCalledWith(message);
    expect(projection.send).toHaveBeenCalledWith(message);
    // The connected projection window settles the round, not the preview.
    expect(sender.previewSettles()).toBe(false);
  });

  it('reports a projection window that has not said hello as not reached', () => {
    const { projection, preview } = links('not-connected', true);
    const sender = createDrawSender(projection, preview);
    expect(sender.send(message)).toBe(false);
    expect(preview.send).toHaveBeenCalledWith(message);
    expect(sender.previewSettles()).toBe(false);
  });

  it('reports no projection window as not reached', () => {
    const { projection, preview } = links('connected', false);
    expect(createDrawSender(projection, preview).send(message)).toBe(false);
  });

  it('lets the connected preview settle a stop that no projection window receives', () => {
    const { projection, preview } = links('not-connected', false, 'connected');
    const sender = createDrawSender(projection, preview);
    expect(sender.send(message)).toBe(true);
    expect(sender.previewSettles()).toBe(true);
  });

  it('gives settling back to the projection window on the next round', () => {
    const { projection, preview } = links('not-connected', false, 'connected');
    const sender = createDrawSender(projection, preview);
    sender.send(message);
    projection.status = 'connected';
    projection.send.mockReturnValue(true);
    sender.send(start);
    expect(sender.previewSettles()).toBe(false);
    expect(sender.send({ type: 'effect-stop-request', payload: { round: 2 } })).toBe(true);
    expect(sender.previewSettles()).toBe(false);
  });
});
