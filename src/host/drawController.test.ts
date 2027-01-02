import { describe, expect, it } from 'vitest';
import {
  createGameState,
  type GameSettings,
  type GameState,
  recordDraw,
  setReachReserved,
} from '../core';
import type { EffectSounds } from '../effects';
import { createDrawController, SETTLE_TIMEOUT_MS, type DrawControllerDeps } from './drawController';
import type { ToProjectionMessage } from './protocol';

interface Harness {
  readonly controller: ReturnType<typeof createDrawController>;
  readonly sent: ToProjectionMessage[];
  readonly cues: string[];
  state(): GameState;
  advance(ms: number): void;
  /** Moves the wall clock by `deltaMs` (negative for a correction back) without moving the monotonic clock (#96). */
  moveWallClock(deltaMs: number): void;
  /** Moves the monotonic clock by `deltaMs` without moving the wall clock (#96). */
  moveMonotonicClock(deltaMs: number): void;
  setSendResult(ok: boolean): void;
  replace(state: GameState): void;
}

function harness(
  options: {
    settings?: Partial<GameSettings>;
    state?: GameState;
    sounds?: EffectSounds;
    onSend?: (message: ToProjectionMessage) => void;
    interrupted?: (round: number) => void;
  } = {},
): Harness {
  let state =
    options.state ??
    createGameState({ pool: { min: 1, max: 3 }, settings: options.settings ?? {} });
  let time = 1_000;
  // The monotonic clock (#96): it advances with the wall clock in `advance`, but a clock
  // correction moves one clock without the other.
  let monoTime = 0;
  let timers: { at: number; callback: () => void; id: number }[] = [];
  let nextId = 1;
  let sendResult = true;
  const sent: ToProjectionMessage[] = [];
  const cues: string[] = [];
  const sounds = options.sounds ?? { loop: 'roll', stop: 'hit', reveal: 'chime' };

  const deps: DrawControllerDeps = {
    getState: () => state,
    setState: (next) => {
      state = next;
    },
    random: { nextUint32: () => 0 },
    now: () => time,
    monotonicNow: () => monoTime,
    setTimeout: (callback, ms) => {
      const id = nextId++;
      timers.push({ at: time + ms, callback, id });
      return id;
    },
    clearTimeout: (id) => {
      timers = timers.filter((timer) => timer.id !== id);
    },
    sounds: {
      play: (id) => cues.push(`play:${id}`),
      loop: (id) => {
        cues.push(`loop:${id}`);
        return () => cues.push(`end:${id}`);
      },
    },
    soundsFor: () => sounds,
    send: (message) => {
      sent.push(message);
      options.onSend?.(message);
      return sendResult;
    },
    interrupted: (round) => options.interrupted?.(round),
  };
  const controller = createDrawController(deps);
  return {
    controller,
    sent,
    cues,
    state: () => state,
    advance(ms) {
      time += ms;
      monoTime += ms;
      const due = timers.filter((timer) => timer.at <= time);
      timers = timers.filter((timer) => timer.at > time);
      for (const timer of due) {
        timer.callback();
      }
    },
    moveWallClock(deltaMs) {
      time += deltaMs;
    },
    moveMonotonicClock(deltaMs) {
      monoTime += deltaMs;
    },
    setSendResult(ok) {
      sendResult = ok;
    },
    replace(next) {
      state = next;
    },
  };
}

describe('createDrawController', () => {
  it('records the draw on the first press and starts the effect', () => {
    const h = harness({ settings: { minSpinMs: 0 } });
    h.controller.press();

    expect(h.controller.phase).toBe('spinning');
    expect(h.state().history).toHaveLength(1);
    const record = h.state().history[0];
    expect(record).toMatchObject({
      round: 1,
      effect: 'simple',
      reason: 'normal',
      timestamp: 1_000,
    });
    expect(h.sent).toEqual([
      {
        type: 'effect-start',
        payload: {
          round: 1,
          number: record?.number,
          label: null,
          effect: 'simple',
          reason: 'normal',
          remaining: [1, 2, 3],
        },
      },
    ]);
    expect(h.cues).toEqual(['loop:roll']);
  });

  it('sends the numbers still in the pool with the effect start', () => {
    // A pool of 1–5 with 2 and 4 already drawn. The next draw offers 1, 3, and 5, and the number
    // it draws (1, from the always-zero source) is still in the pool until the stop lands it.
    let state = createGameState({ pool: { min: 1, max: 5 }, settings: { minSpinMs: 0 } });
    state = recordDraw(state, {
      number: 2,
      label: null,
      timestamp: 500,
      effect: 'simple',
      reason: 'normal',
    });
    state = recordDraw(state, {
      number: 4,
      label: null,
      timestamp: 600,
      effect: 'simple',
      reason: 'normal',
    });
    const h = harness({ state });
    h.controller.press();

    const start = h.sent[0];
    expect(start?.type).toBe('effect-start');
    if (start?.type !== 'effect-start') {
      throw new Error('expected an effect-start message');
    }
    expect(start.payload.number).toBe(1);
    expect(start.payload.remaining).toEqual([1, 3, 5]);
  });

  it('records the column label of the drawn number', () => {
    const h = harness({ state: createGameState({ settings: { minSpinMs: 0 } }) });
    h.controller.press();
    // A source that always returns 0 draws the first remaining number: 1, in column B.
    expect(h.state().history[0]).toMatchObject({ number: 1, label: 'B' });
  });

  it('stops on the second press and ends the round when it settles', () => {
    const h = harness({ settings: { minSpinMs: 0 } });
    h.controller.press();
    h.controller.press();

    expect(h.controller.phase).toBe('revealing');
    expect(h.sent.at(-1)).toEqual({ type: 'effect-stop-request', payload: { round: 1 } });
    // A single stop sound plays at the stop, without waiting for the projection side.
    expect(h.cues).toEqual(['loop:roll', 'end:roll', 'play:hit']);

    h.controller.stopping(1);
    expect(h.cues).toEqual(['loop:roll', 'end:roll', 'play:hit']);

    h.controller.settled(1);
    expect(h.controller.phase).toBe('waiting');
    expect(h.cues).toEqual(['loop:roll', 'end:roll', 'play:hit', 'play:chime']);
  });

  it('waits for the minimum spin time before it sends the stop', () => {
    const h = harness({ settings: { minSpinMs: 2_000 } });
    h.controller.press();
    h.advance(500);
    h.controller.press();
    // Further presses while the stop waits change nothing.
    h.controller.press();

    expect(h.controller.phase).toBe('spinning');
    expect(h.sent).toHaveLength(1);

    h.advance(1_499);
    expect(h.sent).toHaveLength(1);
    h.advance(1);
    expect(h.controller.phase).toBe('revealing');
    expect(h.sent).toHaveLength(2);
  });

  it('uses the minimum spin time from the start of the round', () => {
    const h = harness({ settings: { minSpinMs: 1_000 } });
    h.controller.press();
    h.advance(1_000);
    h.controller.press();
    expect(h.controller.phase).toBe('revealing');
  });

  it('stops on time when the system clock goes back during the spin (#96)', () => {
    const h = harness({ settings: { minSpinMs: 2_000 } });
    h.controller.press();
    h.advance(500);
    // The wall clock is corrected an hour back; the monotonic clock keeps measuring the spin.
    h.moveWallClock(-3_600_000);
    h.controller.press();

    expect(h.controller.phase).toBe('spinning');
    h.advance(1_499);
    expect(h.controller.phase).toBe('spinning');
    h.advance(1);
    expect(h.controller.phase).toBe('revealing');
    // The record keeps the wall-clock timestamp of the round's start.
    expect(h.state().history[0]).toMatchObject({ timestamp: 1_000 });
  });

  it('keeps the full spin when the system clock jumps forward (#96)', () => {
    const h = harness({ settings: { minSpinMs: 2_000 } });
    h.controller.press();
    h.advance(500);
    h.moveWallClock(3_600_000);
    h.controller.press();

    expect(h.controller.phase).toBe('spinning');
    h.advance(1_499);
    expect(h.controller.phase).toBe('spinning');
    h.advance(1);
    expect(h.controller.phase).toBe('revealing');
  });

  it('caps the wait at the minimum spin time when the monotonic clock jumps backwards (#96)', () => {
    const h = harness({ settings: { minSpinMs: 2_000 } });
    h.controller.press();
    h.advance(500);
    // A backwards jump of the monotonic clock, for example across a system sleep, must not
    // schedule a wait longer than the minimum spin time.
    h.moveMonotonicClock(-10_000);
    h.controller.press();

    expect(h.controller.phase).toBe('spinning');
    h.advance(1_999);
    expect(h.controller.phase).toBe('spinning');
    h.advance(1);
    expect(h.controller.phase).toBe('revealing');
  });

  it('ignores presses while revealing and settles only its own round', () => {
    const h = harness({ settings: { minSpinMs: 0 } });
    h.controller.press();
    h.controller.press();
    h.controller.press();
    h.controller.settled(2);

    expect(h.controller.phase).toBe('revealing');
    expect(h.state().history).toHaveLength(1);
  });

  it('settles at once when the stop cannot be sent', () => {
    const h = harness({ settings: { minSpinMs: 0 } });
    h.setSendResult(false);
    h.controller.press();
    h.controller.press();

    expect(h.controller.phase).toBe('waiting');
    expect(h.cues).toEqual(['loop:roll', 'end:roll', 'play:hit', 'play:chime']);
  });

  it('settles a projection side that settles while it receives the stop', () => {
    let controller: ReturnType<typeof createDrawController> | null = null;
    const h = harness({
      settings: { minSpinMs: 0 },
      onSend: (message) => {
        if (message.type === 'effect-stop-request') {
          controller?.settled(message.payload.round);
        }
      },
    });
    controller = h.controller;
    h.controller.press();
    h.controller.press();

    expect(h.controller.phase).toBe('waiting');
    expect(h.cues.filter((cue) => cue === 'play:chime')).toHaveLength(1);
  });

  it('ends an interrupted round quietly', () => {
    const h = harness({ settings: { minSpinMs: 5_000 } });
    h.controller.press();
    h.controller.press();
    h.controller.settled(1);

    expect(h.controller.phase).toBe('waiting');
    expect(h.cues).toEqual(['loop:roll', 'end:roll']);
    // The pending stop was cancelled.
    h.advance(5_000);
    expect(h.sent).toHaveLength(1);
  });

  it('reports a round interrupted during the minimum spin time, after it has ended', () => {
    const interrupted: { round: number; phase: string }[] = [];
    let controller: ReturnType<typeof createDrawController> | null = null;
    const h = harness({
      settings: { minSpinMs: 5_000 },
      interrupted: (round) => interrupted.push({ round, phase: controller?.phase ?? '' }),
    });
    controller = h.controller;
    h.controller.press();
    h.advance(1_000);
    // The stop waits for the minimum spin time when the projection window goes away.
    h.controller.press();
    h.controller.settled(1);

    expect(interrupted).toEqual([{ round: 1, phase: 'waiting' }]);
    h.advance(5_000);
    expect(h.sent.map((message) => message.type)).toEqual(['effect-start']);
  });

  it('does not report a round that settles after its stop as interrupted', () => {
    const interrupted: number[] = [];
    const h = harness({
      settings: { minSpinMs: 0 },
      interrupted: (round) => interrupted.push(round),
    });
    h.controller.press();
    h.controller.press();
    h.controller.settled(1);
    // A stale or repeated settle changes nothing either.
    h.controller.settled(1);

    expect(h.controller.phase).toBe('waiting');
    expect(interrupted).toEqual([]);
  });

  it('gives a projection side that connects mid-round the running round to resume', () => {
    const h = harness({ settings: { minSpinMs: 0 } });
    expect(h.controller.resumeMessages()).toEqual([]);

    h.setSendResult(false);
    h.controller.press();
    const start = h.sent[0];
    expect(start?.type).toBe('effect-start');
    expect(h.controller.resumeMessages()).toEqual([start]);

    h.setSendResult(true);
    h.controller.press();
    expect(h.controller.phase).toBe('revealing');
    expect(h.controller.resumeMessages()).toEqual([
      start,
      { type: 'effect-stop-request', payload: { round: 1 } },
    ]);

    h.controller.settled(1);
    expect(h.controller.resumeMessages()).toEqual([]);
  });

  it('has nothing to resume after a reset', () => {
    const h = harness({ settings: { minSpinMs: 0 } });
    h.controller.press();
    h.controller.reset();
    expect(h.controller.resumeMessages()).toEqual([]);
  });

  it('never draws a number twice and stops when the pool is exhausted', () => {
    const h = harness({ settings: { minSpinMs: 0 } });
    for (let i = 0; i < 3; i++) {
      h.controller.press();
      h.controller.press();
      h.controller.settled(i + 1);
    }
    expect(new Set(h.state().history.map((d) => d.number)).size).toBe(3);
    expect(h.controller.canDraw).toBe(false);

    h.controller.press();
    expect(h.controller.phase).toBe('waiting');
    expect(h.state().history).toHaveLength(3);
  });

  it('resumes a game without drawing its numbers again', () => {
    let state = createGameState({ pool: { min: 1, max: 3 }, settings: { minSpinMs: 0 } });
    state = recordDraw(state, {
      number: 1,
      label: null,
      timestamp: 0,
      effect: 'simple',
      reason: 'normal',
    });
    const h = harness({ state });
    h.controller.press();
    expect(h.state().history[1]?.number).not.toBe(1);
  });

  it('uses the reach effect when it is reserved, and clears the reservation', () => {
    const state = setReachReserved(
      createGameState({
        pool: { min: 1, max: 3 },
        settings: { minSpinMs: 0, reachEffect: 'kusudama' },
      }),
      true,
    );
    const h = harness({ state });
    h.controller.press();

    expect(h.state().history[0]).toMatchObject({ effect: 'kusudama', reason: 'reach' });
    expect(h.state().reachReserved).toBe(false);
  });

  it('plays the reach call when a highlight reach round starts', () => {
    const state = setReachReserved(
      createGameState({
        pool: { min: 1, max: 3 },
        settings: { minSpinMs: 0, reachMode: 'highlight', reachEffect: 'kusudama' },
      }),
      true,
    );
    const h = harness({ state });
    h.controller.press();

    // The round plays the normal effect and keeps the reach reason (#120).
    expect(h.state().history[0]).toMatchObject({ effect: 'simple', reason: 'reach' });
    expect(h.cues).toContain('play:reach');
    expect(h.cues).toContain('loop:roll');
  });

  it('plays no reach call for a reserved round in effect mode', () => {
    const state = setReachReserved(
      createGameState({
        pool: { min: 1, max: 3 },
        settings: { minSpinMs: 0, reachEffect: 'kusudama' },
      }),
      true,
    );
    const h = harness({ state });
    h.controller.press();

    expect(h.state().history[0]).toMatchObject({ effect: 'kusudama', reason: 'reach' });
    expect(h.cues).not.toContain('play:reach');
  });

  it('plays no reach call for a normal round in highlight mode', () => {
    const h = harness({ settings: { minSpinMs: 0, reachMode: 'highlight' } });
    h.controller.press();

    expect(h.state().history[0]?.reason).toBe('normal');
    expect(h.cues).not.toContain('play:reach');
  });

  it('reads the settings at each press', () => {
    const h = harness({ settings: { minSpinMs: 0 } });
    h.controller.press();
    h.controller.press();
    h.controller.settled(1);

    // A settings change between rounds, as the operator screen makes it.
    h.replace({ ...h.state(), settings: { ...h.state().settings, fixedEffect: 'slot' } });
    h.controller.press();
    expect(h.state().history.at(-1)?.effect).toBe('slot');
  });

  it('plays no cue the effect does not declare', () => {
    const h = harness({ settings: { minSpinMs: 0 }, sounds: { reveal: 'chime' } });
    h.controller.press();
    h.controller.press();
    h.controller.settled(1);
    expect(h.cues).toEqual(['play:chime']);
  });

  it('reset ends a running round without sound and forgets the engine', () => {
    const h = harness({ settings: { minSpinMs: 0 } });
    let changes = 0;
    h.controller.onChange(() => changes++);
    h.controller.press();
    h.controller.reset();

    expect(h.controller.phase).toBe('waiting');
    expect(h.cues).toEqual(['loop:roll', 'end:roll']);
    expect(changes).toBe(2);
  });

  it('dispose stops the sounds and the pending stop', () => {
    const h = harness({ settings: { minSpinMs: 1_000 } });
    h.controller.press();
    h.controller.press();
    h.controller.dispose();
    h.advance(1_000);

    expect(h.cues).toEqual(['loop:roll', 'end:roll']);
    expect(h.sent).toHaveLength(1);
  });
});

describe('createDrawController timed stop sounds', () => {
  const sounds: EffectSounds = {
    loop: 'roll',
    stop: [
      { sound: 'clack-1', atMs: 1_000 },
      { sound: 'clack-2', atMs: 1_200 },
    ],
    reveal: 'chime',
  };

  /** A round that has just sent its stop request, which the projection side starts landing. */
  const stopped = (options: { sendOk?: boolean } = {}) => {
    const h = harness({ settings: { minSpinMs: 0 }, sounds });
    h.setSendResult(options.sendOk ?? true);
    h.controller.press();
    h.controller.press();
    h.controller.stopping(1);
    return h;
  };

  it('plays each sound at its time after the projection side starts landing, then the reveal', () => {
    const h = stopped();
    expect(h.cues).toEqual(['loop:roll', 'end:roll']);
    h.advance(999);
    expect(h.cues).toEqual(['loop:roll', 'end:roll']);
    h.advance(1);
    expect(h.cues).toEqual(['loop:roll', 'end:roll', 'play:clack-1']);
    h.advance(200);
    expect(h.cues).toEqual(['loop:roll', 'end:roll', 'play:clack-1', 'play:clack-2']);
    h.controller.settled(1);
    expect(h.cues).toEqual(['loop:roll', 'end:roll', 'play:clack-1', 'play:clack-2', 'play:chime']);
  });

  it('times the sounds from the stop request, after the minimum spin time', () => {
    const h = harness({
      settings: { minSpinMs: 500 },
      sounds,
      // A projection side in the same window starts landing while it receives the stop.
      onSend: (message) => {
        if (message.type === 'effect-stop-request') {
          h.controller.stopping(message.payload.round);
        }
      },
    });
    h.controller.press();
    h.controller.press();
    h.advance(500);
    expect(h.cues).toEqual(['loop:roll', 'end:roll']);
    h.advance(1_000);
    expect(h.cues).toEqual(['loop:roll', 'end:roll', 'play:clack-1']);
  });

  it('times the sounds from a stop that the projection side handles late', () => {
    const h = harness({ settings: { minSpinMs: 0 }, sounds });
    h.controller.press();
    h.controller.press();
    // The projection window's event loop is busy: it starts landing 250 ms after the send.
    h.advance(250);
    expect(h.cues).toEqual(['loop:roll', 'end:roll']);
    h.controller.stopping(1);
    h.advance(999);
    expect(h.cues).toEqual(['loop:roll', 'end:roll']);
    h.advance(1);
    expect(h.cues).toEqual(['loop:roll', 'end:roll', 'play:clack-1']);
    h.advance(200);
    expect(h.cues).toEqual(['loop:roll', 'end:roll', 'play:clack-1', 'play:clack-2']);
  });

  it('subtracts the time a late report spent on the way, so an on-time settle keeps both sounds', () => {
    const h = harness({ settings: { minSpinMs: 0 }, sounds });
    h.controller.press();
    h.controller.press();
    // The projection side starts landing at 1,000 (its own clock, which this window shares), but
    // the report arrives 400 ms later.
    h.advance(400);
    h.controller.stopping(1, 1_000);
    h.advance(599);
    expect(h.cues).toEqual(['loop:roll', 'end:roll']);
    h.advance(1);
    expect(h.cues).toEqual(['loop:roll', 'end:roll', 'play:clack-1']);
    h.advance(200);
    expect(h.cues).toEqual(['loop:roll', 'end:roll', 'play:clack-1', 'play:clack-2']);
    // The effect settles on time, 1,500 ms after it started landing.
    h.advance(300);
    h.controller.settled(1);
    expect(h.cues).toEqual(['loop:roll', 'end:roll', 'play:clack-1', 'play:clack-2', 'play:chime']);
  });

  it('skips the sounds already due when the report arrives after them', () => {
    const h = harness({ settings: { minSpinMs: 0 }, sounds });
    h.controller.press();
    h.controller.press();
    h.advance(1_100);
    h.controller.stopping(1, 1_000);
    expect(h.cues).toEqual(['loop:roll', 'end:roll']);
    h.advance(100);
    expect(h.cues).toEqual(['loop:roll', 'end:roll', 'play:clack-2']);
  });

  it('plays only the reveal for a result shown at once whose reports are read late', () => {
    const h = harness({ settings: { minSpinMs: 0 }, sounds });
    h.controller.press();
    h.controller.press();
    // The projection side shows the result at once (reduced motion, or a number the effect cannot
    // animate) and sends `effect-stopping` then `effect-settled` at 1,000, but this window only
    // reads them 1,300 ms later, past both sound times.
    h.advance(1_300);
    h.controller.stopping(1, 1_000);
    h.controller.settled(1);
    h.advance(10_000);
    expect(h.cues).toEqual(['loop:roll', 'end:roll', 'play:chime']);
  });

  it('counts a reported time ahead of this clock as no delay', () => {
    const h = harness({ settings: { minSpinMs: 0 }, sounds });
    h.controller.press();
    h.controller.press();
    h.controller.stopping(1, 5_000);
    h.advance(999);
    expect(h.cues).toEqual(['loop:roll', 'end:roll']);
    h.advance(1);
    expect(h.cues).toEqual(['loop:roll', 'end:roll', 'play:clack-1']);
  });

  it('plays a single stop sound at the stop, before a slow projection side starts landing', () => {
    const h = harness({ settings: { minSpinMs: 0 } });
    h.controller.press();
    h.controller.press();
    expect(h.cues).toEqual(['loop:roll', 'end:roll', 'play:hit']);
    h.advance(250);
    h.controller.stopping(1, 1_250);
    h.controller.settled(1);
    expect(h.cues).toEqual(['loop:roll', 'end:roll', 'play:hit', 'play:chime']);
  });

  it('plays a single stop sound when the minimum spin time ends', () => {
    const h = harness({ settings: { minSpinMs: 500 } });
    h.controller.press();
    h.controller.press();
    expect(h.cues).toEqual(['loop:roll']);
    h.advance(500);
    expect(h.cues).toEqual(['loop:roll', 'end:roll', 'play:hit']);
  });

  it('plays no sound before the projection side starts landing', () => {
    const h = harness({ settings: { minSpinMs: 0 }, sounds });
    h.controller.press();
    h.controller.press();
    // Less than the settle timeout (#105): the round is still revealing, and no landing report
    // has come, so no timed sound has started.
    h.advance(5_000);
    expect(h.cues).toEqual(['loop:roll', 'end:roll']);
  });

  it('starts the sounds only once for a round', () => {
    const h = stopped();
    h.advance(500);
    // A second report, for example from a projection view that replayed the round.
    h.controller.stopping(1);
    h.advance(500);
    h.advance(500);
    expect(h.cues).toEqual(['loop:roll', 'end:roll', 'play:clack-1', 'play:clack-2']);
  });

  it('ignores a report for another round, while spinning, or after the round', () => {
    const h = harness({ settings: { minSpinMs: 0 }, sounds });
    h.controller.press();
    h.controller.stopping(1);
    h.controller.press();
    h.controller.stopping(2);
    h.advance(5_000);
    expect(h.cues).toEqual(['loop:roll', 'end:roll']);
    h.controller.settled(1);
    h.controller.stopping(1);
    h.advance(10_000);
    expect(h.cues).toEqual(['loop:roll', 'end:roll', 'play:chime']);
  });

  it('drops the sounds that have not started when the round settles', () => {
    const h = stopped();
    h.advance(1_000);
    h.controller.settled(1);
    h.advance(10_000);
    expect(h.cues).toEqual(['loop:roll', 'end:roll', 'play:clack-1', 'play:chime']);
  });

  it('plays no sound after a result that settles at once', () => {
    const h = stopped();
    h.controller.settled(1);
    h.advance(10_000);
    expect(h.cues).toEqual(['loop:roll', 'end:roll', 'play:chime']);
  });

  it('plays no sound after a stop that cannot be sent', () => {
    const h = stopped({ sendOk: false });
    expect(h.controller.phase).toBe('waiting');
    h.advance(10_000);
    expect(h.cues).toEqual(['loop:roll', 'end:roll', 'play:chime']);
  });

  it('drops the sounds on reset', () => {
    const h = stopped();
    h.controller.reset();
    h.advance(10_000);
    expect(h.cues).toEqual(['loop:roll', 'end:roll']);
  });

  it('plays a single stop sound at once when the stop cannot be sent', () => {
    const h = harness({ settings: { minSpinMs: 0 } });
    h.setSendResult(false);
    h.controller.press();
    h.controller.press();
    expect(h.controller.phase).toBe('waiting');
    expect(h.cues).toEqual(['loop:roll', 'end:roll', 'play:hit', 'play:chime']);
  });

  it('drops the sounds on dispose', () => {
    const h = stopped();
    h.advance(1_000);
    h.controller.dispose();
    h.advance(10_000);
    expect(h.cues).toEqual(['loop:roll', 'end:roll', 'play:clack-1']);
  });

  it('does not carry sounds of one round into the next', () => {
    const h = stopped();
    h.controller.settled(1);
    h.controller.press();
    h.advance(10_000);
    expect(h.cues).toEqual(['loop:roll', 'end:roll', 'play:chime', 'loop:roll']);
  });
});

describe('createDrawController ordering', () => {
  it('sends effect-start before it stores the new state', () => {
    const order: string[] = [];
    let state = createGameState({ pool: { min: 1, max: 3 } });
    const controller = createDrawController({
      getState: () => state,
      setState: (next) => {
        order.push('state');
        state = next;
      },
      random: { nextUint32: () => 0 },
      now: () => 0,
      monotonicNow: () => 0,
      setTimeout: () => 0,
      clearTimeout: () => {},
      sounds: { play: () => {}, loop: () => () => {} },
      soundsFor: () => ({}),
      send: (message) => {
        order.push(message.type);
        return true;
      },
    });
    controller.press();
    expect(order).toEqual(['effect-start', 'state']);
  });
});

describe('createDrawController settle timeout (#105)', () => {
  it('ends a revealing round by itself when the settle never arrives', () => {
    const h = harness({ settings: { minSpinMs: 0 } });
    h.controller.press();
    h.controller.press();
    expect(h.controller.phase).toBe('revealing');
    h.advance(SETTLE_TIMEOUT_MS - 1);
    expect(h.controller.phase).toBe('revealing');
    h.advance(1);
    expect(h.controller.phase).toBe('waiting');
    // The forced end plays the reveal cue, like a normal settle.
    expect(h.cues).toEqual(['loop:roll', 'end:roll', 'play:hit', 'play:chime']);
  });

  it('ignores a late settle for a round it has already ended', () => {
    const h = harness({ settings: { minSpinMs: 0 } });
    h.controller.press();
    h.controller.press();
    h.advance(SETTLE_TIMEOUT_MS);
    expect(h.controller.phase).toBe('waiting');
    h.controller.settled(1);
    expect(h.cues).toEqual(['loop:roll', 'end:roll', 'play:hit', 'play:chime']);
  });

  it('does not force an end after the round settled in time', () => {
    const h = harness({ settings: { minSpinMs: 0 } });
    h.controller.press();
    h.controller.press();
    h.controller.settled(1);
    expect(h.controller.phase).toBe('waiting');
    h.advance(SETTLE_TIMEOUT_MS);
    expect(h.cues).toEqual(['loop:roll', 'end:roll', 'play:hit', 'play:chime']);
  });

  it('cancels the timeout on reset', () => {
    const h = harness({ settings: { minSpinMs: 0 } });
    h.controller.press();
    h.controller.press();
    h.controller.reset();
    expect(h.controller.phase).toBe('waiting');
    h.advance(SETTLE_TIMEOUT_MS);
    expect(h.cues).toEqual(['loop:roll', 'end:roll', 'play:hit']);
  });

  it('cancels the timeout on dispose', () => {
    const h = harness({ settings: { minSpinMs: 0 } });
    h.controller.press();
    h.controller.press();
    h.controller.dispose();
    h.advance(SETTLE_TIMEOUT_MS);
    expect(h.cues).toEqual(['loop:roll', 'end:roll', 'play:hit']);
  });

  it('does not start the timeout while spinning', () => {
    const h = harness({ settings: { minSpinMs: 60_000 } });
    h.controller.press();
    h.advance(SETTLE_TIMEOUT_MS);
    expect(h.controller.phase).toBe('spinning');
    expect(h.sent).toHaveLength(1);
  });

  it('does not arm the timeout when send settles the round synchronously', () => {
    // The single-screen renderer settles a round whose effect could not play right away, inside
    // `send`, before it returns. Only the first draw's effect fails; later ones play normally.
    let controller: ReturnType<typeof createDrawController> | null = null;
    let failedEffect = true;
    const h = harness({
      settings: { minSpinMs: 0 },
      onSend: (message) => {
        if (message.type === 'effect-stop-request' && failedEffect) {
          failedEffect = false;
          controller?.settled(message.payload.round);
        }
      },
    });
    controller = h.controller;
    h.controller.press();
    h.controller.press();
    // The round ended inside `send`: no timeout may be armed for it.
    expect(h.controller.phase).toBe('waiting');
    // A new game reuses the round numbers. Move past the old deadline before it can matter, so
    // an orphaned timer would fire while the new game's first round is revealing.
    h.advance(SETTLE_TIMEOUT_MS - 500);
    h.replace(createGameState({ pool: { min: 1, max: 3 }, settings: { minSpinMs: 0 } }));
    h.controller.reset();
    h.controller.press();
    h.controller.press();
    expect(h.controller.phase).toBe('revealing');
    // The old deadline has no effect on the new round; only its own timeout ends it.
    h.advance(500);
    expect(h.controller.phase).toBe('revealing');
    h.advance(SETTLE_TIMEOUT_MS);
    expect(h.controller.phase).toBe('waiting');
    expect(h.cues).toEqual([
      'loop:roll',
      'end:roll',
      'play:hit',
      'play:chime',
      'loop:roll',
      'end:roll',
      'play:hit',
      'play:chime',
    ]);
  });
});
