import { describe, expect, it, vi } from 'vitest';
import { createGameState, type GameState, undoLastDraw } from '../core';
import { en } from '../i18n/messages/en';
import type { EffectSounds } from '../effects';
import { createDrawController, SETTLE_TIMEOUT_MS } from './drawController';
import { bindDrawToLink, createDrawSender } from './drawLink';
import { createOperatorLink, type ProjectionWindowHandle } from './operatorLink';
import { createProjectionLink, type ProjectionLink } from './projectionLink';
import { createProjectionRenderer, type ProjectionScreen } from './projectionRenderer';
import type { MessageEventLike } from './windowMessaging';

const ORIGIN = 'https://example.test';

/**
 * A projection view (renderer and its link) and the operator link to it, joined by queued messages like
 * `postMessage`. Nothing is delivered until the queue is flushed, and a message posted before the
 * view has loaded (before `load()`) is lost, as in a browser.
 */
function view(queue: (() => void)[], getState: () => GameState, now: () => number) {
  let operatorListener: ((event: MessageEventLike) => void) | null = null;
  const screens: ProjectionScreen[] = [];
  // The view's side of the link, once its page has loaded.
  let page: ProjectionLink | null = null;
  let pageListener: ((event: MessageEventLike) => void) | null = null;

  const handle = {
    closed: false,
    focus: vi.fn(),
    postMessage: (data: unknown) => {
      if (page === null) {
        return;
      }
      queue.push(() => pageListener?.({ data, origin: ORIGIN, source: opener }));
    },
  };
  const window: ProjectionWindowHandle = handle;
  const opener = {
    closed: false,
    postMessage: (data: unknown) => {
      queue.push(() => operatorListener?.({ data, origin: ORIGIN, source: window }));
    },
  };
  const renderer = createProjectionRenderer({
    messages: en,
    show: (screen) => screens.push(screen),
    stopping: (round) => page?.stopping(round),
    settle: (round) => page?.settle(round),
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
    page = createProjectionLink({
      origin: ORIGIN,
      opener,
      addMessageListener: (listener) => {
        pageListener = listener;
        return () => undefined;
      },
      logger: { warn: vi.fn() },
      onMessage: (message) => renderer.render(message),
      onOperatorClosed: () => undefined,
      setInterval: () => 1,
      clearInterval: () => undefined,
      now,
    });
  };
  /** The view's window is closed without a `bye`; its link notices on its next send. */
  const close = () => {
    handle.closed = true;
  };
  /** The view's page goes away and says bye. */
  const bye = () => page?.goodbye();
  return { link, load, close, bye, screen: () => screens.at(-1) };
}

/**
 * The operator side (draw controller and links) with a projection window and, like the operator
 * window, a preview whose link settles a draw only when it alone received the stop.
 */
function setup(sounds: EffectSounds = { reveal: 'reveal' }) {
  let state: GameState = createGameState({ pool: { min: 1, max: 3 }, settings: { minSpinMs: 0 } });
  // The clock that both windows share, as they run on the same computer.
  let time = 1_000;
  const now = () => time;
  // Each view has its own queue, so that one can be held while the other is delivered.
  const projectionQueue: (() => void)[] = [];
  const previewQueue: (() => void)[] = [];
  const projection = view(projectionQueue, () => state, now);
  const preview = view(previewQueue, () => state, now);
  const link = projection.link;
  const played: string[] = [];
  const sender = createDrawSender(link, preview.link);

  const timers = new Map<number, { callback: () => void; ms: number }>();
  let nextTimer = 1;

  const controller = createDrawController({
    getState: () => state,
    setState: (next) => {
      state = next;
      preview.link.syncState();
      link.syncState();
    },
    random: { nextUint32: () => 0 },
    now,
    // The fake clock never moves in this test, so the same value serves as the monotonic clock.
    monotonicNow: now,
    setTimeout: (callback, ms) => {
      timers.set(nextTimer, { callback, ms });
      return nextTimer++;
    },
    clearTimeout: (id) => timers.delete(id as number),
    sounds: { play: (id) => played.push(id), loop: () => () => undefined },
    soundsFor: () => sounds,
    send: sender.send,
  });
  bindDrawToLink(controller, link, { settles: sender.projectionSettles });
  bindDrawToLink(controller, preview.link, { settles: sender.previewSettles });

  const drain = (queue: (() => void)[]) => {
    while (queue.length > 0) {
      queue.shift()?.();
    }
  };
  const flush = () => {
    while (projectionQueue.length > 0 || previewQueue.length > 0) {
      drain(projectionQueue);
      drain(previewQueue);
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
    /** Delivers only what is queued between the operator window and the projection window. */
    flushProjection: () => drain(projectionQueue),
    /** Delivers the next queued message between the operator and the projection window. */
    stepProjection: () => projectionQueue.shift()?.(),
    projection,
    connect,
    connectPreview,
    screen: projection.screen,
    previewScreen: preview.screen,
    state: () => state,
    /** Runs the timer that ends a round whose projection window does not settle in time. */
    settleTimeout: () => {
      for (const [id, timer] of [...timers]) {
        if (timer.ms === SETTLE_TIMEOUT_MS) {
          timers.delete(id);
          timer.callback();
        }
      }
    },
    /** Takes back the last draw, as the operator window does. */
    undo: () => {
      state = undoLastDraw(state);
      controller.reset();
      preview.link.syncState();
      link.syncState();
    },
    /** Moves the shared clock forward, without running any timer. */
    tick: (ms: number) => {
      time += ms;
    },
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

  it('starts the stop cue from the projection window, not the preview', () => {
    const t = setup();
    t.connectPreview();
    t.connect();
    t.controller.press();
    t.flush();
    const stopping = vi.spyOn(t.controller, 'stopping');
    t.controller.press();
    expect(stopping).not.toHaveBeenCalled();
    t.flush();
    // Both views report that they start landing; only the projection window's report counts.
    expect(stopping).toHaveBeenCalledTimes(1);
    expect(stopping).toHaveBeenCalledWith(1, 1_000);
  });

  it('passes on when the projection window started landing, however late the report arrives', () => {
    const t = setup();
    t.connect();
    t.controller.press();
    t.flush();
    const stopping = vi.spyOn(t.controller, 'stopping');
    t.controller.press();
    // The projection window handles the stop request 300 ms after the send and starts landing.
    t.tick(300);
    t.stepProjection();
    // Its report spends 400 ms on the way back (the operator window's event loop is busy).
    t.tick(400);
    t.stepProjection();
    expect(stopping).toHaveBeenCalledWith(1, 1_300);
  });

  it('plays a single stop sound at the stop, even before a slow projection window handles it', () => {
    const t = setup({ stop: 'stop', reveal: 'reveal' });
    t.connectPreview();
    t.connect();
    t.controller.press();
    t.flush();
    t.controller.press();
    // The projection window has not handled the stop request yet (its event loop is busy).
    expect(t.played).toEqual(['stop']);
    t.stepProjection();
    t.stepProjection();
    expect(t.played).toEqual(['stop']);
    t.flush();
    expect(t.played).toEqual(['stop', 'reveal']);
  });

  it('starts the stop cue from the preview when it is the only display', () => {
    const t = setup();
    t.connectPreview();
    t.controller.press();
    t.flush();
    const stopping = vi.spyOn(t.controller, 'stopping');
    t.controller.press();
    t.flush();
    expect(stopping).toHaveBeenCalledTimes(1);
    expect(stopping).toHaveBeenCalledWith(1, 1_000);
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

  it('keeps a preview-settled round when the projection window connects and leaves', () => {
    const t = setup();
    t.connectPreview();
    t.controller.press();
    t.flush();
    // Only the preview receives the stop; its landing is held.
    t.controller.press();
    expect(t.controller.phase).toBe('revealing');

    // The projection window connects: its hello replays the start and the stop of the round.
    t.projection.load();
    t.stepProjection();
    expect(t.link.status).toBe('connected');
    // It goes away before landing, so its link reports the round as settled.
    t.projection.bye();
    t.flushProjection();
    expect(t.link.status).toBe('not-connected');
    // The preview is still landing: no reveal cue, and the next draw is not available yet.
    expect(t.controller.phase).toBe('revealing');
    expect(t.played).toEqual([]);
    t.controller.press();
    expect(t.state().history).toHaveLength(1);

    // Only the preview's landing ends the round.
    t.flush();
    expect(t.controller.phase).toBe('waiting');
    expect(t.played).toEqual(['reveal']);
    t.controller.press();
    expect(t.state().history).toHaveLength(2);
  });

  it('keeps a stop for the preview when the projection window is found closed while sending it', () => {
    const t = setup();
    t.connectPreview();
    t.connect();
    t.controller.press();
    t.flush();
    // The window closes without a bye; the link notices when the stop is sent to it, and reports
    // its interrupted round as settled at once.
    t.projection.close();
    t.controller.press();
    expect(t.link.status).toBe('not-connected');
    expect(t.controller.phase).toBe('revealing');
    expect(t.played).toEqual([]);

    t.flush();
    expect(t.controller.phase).toBe('waiting');
    expect(t.played).toEqual(['reveal']);
  });

  it('lets the projection window end a spin it interrupts while the preview is connected', () => {
    const t = setup();
    const interrupted = vi.spyOn(t.controller, 'settled');
    t.connectPreview();
    t.connect();
    t.controller.press();
    t.flush();
    t.projection.bye();
    t.flush();
    expect(interrupted).toHaveBeenCalledTimes(1);
    expect(t.controller.phase).toBe('waiting');
    expect(t.played).toEqual([]);
  });

  describe('a round used again after an undo (#33)', () => {
    /** Round 1 timed out with its stop still unhandled by the projection window, then undone. */
    const timedOutAndUndone = () => {
      const t = setup();
      t.connectPreview();
      t.connect();
      t.controller.press();
      t.flush();
      t.controller.press();
      expect(t.controller.phase).toBe('revealing');
      t.settleTimeout();
      expect(t.controller.phase).toBe('waiting');
      t.played.length = 0;
      return t;
    };

    it('keeps spinning when the window of the old draw is found closed on the start', () => {
      const t = timedOutAndUndone();
      t.undo();
      t.projection.close();
      t.controller.press();
      expect(t.state().history.map((draw) => draw.round)).toEqual([1]);
      expect(t.link.status).toBe('not-connected');
      expect(t.controller.phase).toBe('spinning');

      // The preview, now the only display, lands the draw on the operator's stop.
      t.controller.press();
      expect(t.controller.phase).toBe('revealing');
      t.flush();
      expect(t.controller.phase).toBe('waiting');
      expect(t.played).toEqual(['reveal']);
    });

    it('ignores the late reports of the old draw, while spinning and while revealing', () => {
      for (const stopFirst of [false, true]) {
        const t = timedOutAndUndone();
        // The projection window handles the old stop: its two reports are now on the way.
        t.stepProjection();
        t.undo();
        const stopping = vi.spyOn(t.controller, 'stopping');
        t.controller.press();
        if (stopFirst) {
          t.controller.press();
        }
        const phase = stopFirst ? 'revealing' : 'spinning';
        t.stepProjection();
        t.stepProjection();
        expect(stopping).not.toHaveBeenCalled();
        expect(t.controller.phase).toBe(phase);

        // The new draw still settles by its own reports.
        if (!stopFirst) {
          t.controller.press();
        }
        t.flush();
        expect(stopping).toHaveBeenCalledTimes(1);
        expect(t.controller.phase).toBe('waiting');
        expect(t.played).toEqual(['reveal']);
      }
    });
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
    expect(sender.projectionSettles()).toBe(true);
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
    expect(sender.projectionSettles()).toBe(false);
  });

  it('decides the settler before the projection window reports a closed window', () => {
    const { projection, preview } = links('connected', false, 'connected');
    const sender = createDrawSender(projection, preview);
    const seen: boolean[] = [];
    // A closed window is noticed in `send`, which reports its interrupted round at once.
    projection.send.mockImplementation(() => {
      projection.status = 'not-connected';
      seen.push(sender.projectionSettles());
      return false;
    });
    expect(sender.send(message)).toBe(true);
    expect(seen).toEqual([false]);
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
    expect(sender.projectionSettles()).toBe(true);
    expect(sender.send({ type: 'effect-stop-request', payload: { round: 2 } })).toBe(true);
    expect(sender.previewSettles()).toBe(false);
  });
});
