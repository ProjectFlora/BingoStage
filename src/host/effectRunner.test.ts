import { describe, expect, it, vi } from 'vitest';
import {
  createTestDoubleEffect,
  type EffectContext,
  type EffectDefinition,
  type EffectResult,
  type EffectSounds,
} from '../effects';
import { getMessages } from '../i18n';
import { createEffectRunner, SILENT_SOUND_PLAYER, type StopOutcome } from './effectRunner';

const RESULT: EffectResult = { number: 47, label: 'G', reason: 'normal' };
const MIN_SPIN_MS = 2000;

/** A clock and timers the test moves by hand. */
function createFakeClock() {
  let time = 1000;
  let nextId = 1;
  const timers = new Map<number, { at: number; callback: () => void }>();
  return {
    now: () => time,
    setTimeout: (callback: () => void, ms: number) => {
      const id = nextId++;
      timers.set(id, { at: time + ms, callback });
      return id;
    },
    clearTimeout: (id: unknown) => {
      timers.delete(id as number);
    },
    get pending() {
      return timers.size;
    },
    /** Moves the clock forward and runs the timers that are due, in order. */
    advance(ms: number) {
      const end = time + ms;
      for (;;) {
        const due = [...timers.entries()]
          .filter(([, timer]) => timer.at <= end)
          .sort((a, b) => a[1].at - b[1].at)[0];
        if (due === undefined) {
          break;
        }
        timers.delete(due[0]);
        time = due[1].at;
        due[1].callback();
      }
      time = end;
    },
  };
}

function createSoundLog() {
  const events: string[] = [];
  return {
    events,
    player: {
      play: (id: string) => {
        events.push(`play ${id}`);
      },
      loop: (id: string) => {
        events.push(`loop ${id}`);
        return () => {
          events.push(`end ${id}`);
        };
      },
    },
  };
}

/** Lets promise callbacks run. */
const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function setup(
  options: { sounds?: EffectSounds; reducedMotion?: boolean; minSpinMs?: number } = {},
) {
  const clock = createFakeClock();
  const sound = createSoundLog();
  const logger = { warn: vi.fn() };
  const double = createTestDoubleEffect({ sounds: options.sounds });
  const runner = createEffectRunner({ ...clock, sounds: sound.player, logger });
  const context: EffectContext = {
    container: {} as HTMLElement,
    messages: getMessages('en'),
    reducedMotion: options.reducedMotion ?? false,
  };
  const running = runner.run(double.definition, context, {
    minSpinMs: options.minSpinMs ?? MIN_SPIN_MS,
  });
  const methods = () => double.calls.map((call) => call.method);
  /** Records the outcome of a stop request once its promise resolves. */
  const track = (promise: Promise<StopOutcome>) => {
    const box: { outcome: StopOutcome | null } = { outcome: null };
    void promise.then((outcome) => {
      box.outcome = outcome;
    });
    return box;
  };
  return { clock, sound, logger, double, context, running, methods, track };
}

describe('createEffectRunner', () => {
  it('creates the effect with the given context and starts it', () => {
    const { double, context, methods } = setup();
    expect(methods()).toEqual(['create', 'start']);
    expect(double.calls[0]).toEqual({ method: 'create', context });
  });

  describe('minimum spin time', () => {
    it('holds a stop requested early until the minimum spin time has elapsed since start', () => {
      const { clock, running, methods } = setup();
      clock.advance(500);
      void running.requestStop(RESULT);
      expect(methods()).toEqual(['create', 'start']);
      clock.advance(MIN_SPIN_MS - 500 - 1);
      expect(methods()).toEqual(['create', 'start']);
      clock.advance(1);
      expect(methods()).toEqual(['create', 'start', 'requestStop']);
    });

    it('forwards a stop at once when the minimum spin time has already elapsed', () => {
      const { clock, running, methods } = setup();
      clock.advance(MIN_SPIN_MS);
      void running.requestStop(RESULT);
      expect(methods()).toEqual(['create', 'start', 'requestStop']);
      expect(clock.pending).toBe(0);
    });

    it('forwards a stop at once when the minimum spin time is zero', () => {
      const { running, methods } = setup({ minSpinMs: 0 });
      void running.requestStop(RESULT);
      expect(methods()).toEqual(['create', 'start', 'requestStop']);
    });

    it('still applies with reduced motion', () => {
      const { clock, double, running, methods } = setup({ reducedMotion: true });
      void running.requestStop(RESULT);
      expect(methods()).toEqual(['create', 'start']);
      clock.advance(MIN_SPIN_MS);
      expect(methods()).toEqual(['create', 'start', 'requestStop']);
      // The double shows the result at once in reduced motion.
      expect(double.shown).toEqual(RESULT);
    });
  });

  describe('stop and settle', () => {
    it('passes the exact result to the effect', () => {
      const { clock, double, running } = setup();
      void running.requestStop(RESULT);
      clock.advance(MIN_SPIN_MS);
      expect(double.calls.at(-1)).toEqual({ method: 'requestStop', result: RESULT });
    });

    it('resolves with settled only once the effect has settled', async () => {
      const { clock, double, running, track } = setup();
      const stop = track(running.requestStop(RESULT));
      clock.advance(MIN_SPIN_MS);
      await flush();
      expect(stop.outcome).toBeNull();
      double.settle();
      await flush();
      expect(stop.outcome).toBe('settled');
      expect(double.shown).toEqual(RESULT);
    });

    it('returns the same promise for a second stop request and asks the effect once', () => {
      const { clock, running, methods } = setup();
      const first = running.requestStop(RESULT);
      const second = running.requestStop({ number: 1, label: 'B', reason: 'normal' });
      expect(second).toBe(first);
      clock.advance(MIN_SPIN_MS);
      expect(methods().filter((method) => method === 'requestStop')).toHaveLength(1);
    });

    it('ends as failed and logs a warning when the effect fails to stop', async () => {
      const { clock, sound, logger, running, track } = setup();
      const failing: EffectDefinition = {
        id: 'failing',
        rendering: 'dom',
        sounds: { reveal: 'chime' },
        create: () => ({
          start() {},
          requestStop: () => Promise.reject(new Error('broken')),
          dispose() {},
        }),
      };
      running.dispose();
      const runner = createEffectRunner({ ...clock, sounds: sound.player, logger });
      const stop = track(
        runner
          .run(
            failing,
            { container: {} as HTMLElement, messages: getMessages('en'), reducedMotion: false },
            { minSpinMs: 0 },
          )
          .requestStop(RESULT),
      );
      await flush();
      expect(stop.outcome).toBe('failed');
      expect(logger.warn).toHaveBeenCalledOnce();
      expect(sound.events).not.toContain('play chime');
    });

    describe('when the effect throws instead of returning a promise', () => {
      const throwing: EffectDefinition = {
        id: 'throwing',
        rendering: 'dom',
        sounds: { reveal: 'chime' },
        create: () => ({
          start() {},
          requestStop: () => {
            throw new Error('broken');
          },
          dispose() {},
        }),
      };

      function runThrowing(minSpinMs: number) {
        const clock = createFakeClock();
        const sound = createSoundLog();
        const logger = { warn: vi.fn() };
        const runner = createEffectRunner({ ...clock, sounds: sound.player, logger });
        const running = runner.run(
          throwing,
          { container: {} as HTMLElement, messages: getMessages('en'), reducedMotion: false },
          { minSpinMs },
        );
        return { clock, sound, logger, running };
      }

      it('ends a stop forwarded at once as failed, without throwing to the caller', async () => {
        const { sound, logger, running } = runThrowing(0);
        let first: Promise<StopOutcome> | null = null;
        expect(() => {
          first = running.requestStop(RESULT);
        }).not.toThrow();
        await expect(first).resolves.toBe('failed');
        expect(running.requestStop(RESULT)).toBe(first);
        expect(logger.warn).toHaveBeenCalledOnce();
        expect(sound.events).not.toContain('play chime');
      });

      it('ends a stop forwarded by the timer after the minimum spin time as failed', async () => {
        const { clock, sound, logger, running } = runThrowing(MIN_SPIN_MS);
        const stop = running.requestStop(RESULT);
        expect(() => clock.advance(MIN_SPIN_MS)).not.toThrow();
        await expect(stop).resolves.toBe('failed');
        expect(logger.warn).toHaveBeenCalledOnce();
        expect(sound.events).not.toContain('play chime');
      });
    });
  });

  describe('sound cues', () => {
    const sounds: EffectSounds = { loop: 'drumroll', stop: 'hit', reveal: 'chime' };

    it('loops from start, plays stop when the stop is forwarded, and reveal once settled', async () => {
      const { clock, sound, double, running } = setup({ sounds });
      expect(sound.events).toEqual(['loop drumroll']);
      void running.requestStop(RESULT);
      clock.advance(MIN_SPIN_MS - 1);
      expect(sound.events).toEqual(['loop drumroll']);
      clock.advance(1);
      expect(sound.events).toEqual(['loop drumroll', 'end drumroll', 'play hit']);
      double.settle();
      await flush();
      expect(sound.events).toEqual(['loop drumroll', 'end drumroll', 'play hit', 'play chime']);
    });

    it('plays nothing for cues the effect does not declare', async () => {
      const { clock, sound, double, running } = setup({ sounds: { reveal: 'chime' } });
      void running.requestStop(RESULT);
      clock.advance(MIN_SPIN_MS);
      double.settle();
      await flush();
      expect(sound.events).toEqual(['play chime']);
    });

    it('works with the silent sound player', async () => {
      const clock = createFakeClock();
      const double = createTestDoubleEffect({ sounds });
      const runner = createEffectRunner({
        ...clock,
        sounds: SILENT_SOUND_PLAYER,
        logger: { warn: vi.fn() },
      });
      const running = runner.run(
        double.definition,
        { container: {} as HTMLElement, messages: getMessages('en'), reducedMotion: false },
        { minSpinMs: 0 },
      );
      const stop = running.requestStop(RESULT);
      double.settle();
      await expect(stop).resolves.toBe('settled');
    });
  });

  describe('timed stop sounds', () => {
    const sounds: EffectSounds = {
      loop: 'drumroll',
      stop: [
        { sound: 'clack-1', atMs: 1000 },
        { sound: 'clack-2', atMs: 1200 },
      ],
      reveal: 'chime',
    };

    it('plays each sound at its time after the stop is forwarded, then the reveal', async () => {
      const { clock, sound, double, running } = setup({ sounds });
      void running.requestStop(RESULT);
      clock.advance(MIN_SPIN_MS);
      expect(sound.events).toEqual(['loop drumroll', 'end drumroll']);
      clock.advance(999);
      expect(sound.events).toEqual(['loop drumroll', 'end drumroll']);
      clock.advance(1);
      expect(sound.events).toEqual(['loop drumroll', 'end drumroll', 'play clack-1']);
      clock.advance(200);
      double.settle();
      await flush();
      expect(sound.events).toEqual([
        'loop drumroll',
        'end drumroll',
        'play clack-1',
        'play clack-2',
        'play chime',
      ]);
      expect(clock.pending).toBe(0);
    });

    it('drops the sounds that have not started when the effect settles', async () => {
      const { clock, sound, double, running } = setup({ sounds, minSpinMs: 0 });
      void running.requestStop(RESULT);
      clock.advance(1000);
      double.settle();
      await flush();
      clock.advance(10_000);
      expect(sound.events).toEqual(['loop drumroll', 'end drumroll', 'play clack-1', 'play chime']);
      expect(clock.pending).toBe(0);
    });

    it('plays no sound after a result shown at once', async () => {
      const { clock, sound, double, running, track } = setup({
        sounds,
        minSpinMs: 0,
        reducedMotion: true,
      });
      // The test double settles at once with reduced motion.
      const stop = track(running.requestStop(RESULT));
      await flush();
      expect(stop.outcome).toBe('settled');
      expect(double.stopping).toBe(false);
      clock.advance(10_000);
      expect(sound.events).toEqual(['loop drumroll', 'end drumroll', 'play chime']);
    });

    it('drops the sounds when the effect fails to stop', async () => {
      const clock = createFakeClock();
      const sound = createSoundLog();
      const logger = { warn: vi.fn() };
      const failing: EffectDefinition = {
        id: 'failing',
        rendering: 'dom',
        sounds,
        create: () => ({
          start() {},
          requestStop: () => Promise.reject(new Error('broken')),
          dispose() {},
        }),
      };
      const runner = createEffectRunner({ ...clock, sounds: sound.player, logger });
      void runner
        .run(
          failing,
          { container: {} as HTMLElement, messages: getMessages('en'), reducedMotion: false },
          { minSpinMs: 0 },
        )
        .requestStop(RESULT);
      await flush();
      clock.advance(10_000);
      expect(logger.warn).toHaveBeenCalledOnce();
      expect(sound.events).toEqual(['loop drumroll', 'end drumroll']);
      expect(clock.pending).toBe(0);
    });

    it('drops the sounds on dispose', () => {
      const { clock, sound, running } = setup({ sounds, minSpinMs: 0 });
      void running.requestStop(RESULT);
      clock.advance(1000);
      running.dispose();
      clock.advance(10_000);
      expect(sound.events).toEqual(['loop drumroll', 'end drumroll', 'play clack-1']);
      expect(clock.pending).toBe(0);
    });
  });

  describe('pool-dependent sound cues', () => {
    it('resolves a function sounds source with the run context and plays its cues', async () => {
      const clock = createFakeClock();
      const sound = createSoundLog();
      const logger = { warn: vi.fn() };
      const double = createTestDoubleEffect();
      // The cue depends on the pool: with poolMax 300 the clack lands at 300 ms, not at the
      // fallback's 1000 ms.
      const definition: EffectDefinition = {
        ...double.definition,
        sounds: (pool) => ({
          stop: [{ sound: 'clack', atMs: pool.poolMax ?? 1000 }],
          reveal: 'chime',
        }),
      };
      const runner = createEffectRunner({ ...clock, sounds: sound.player, logger });
      const running = runner.run(
        definition,
        {
          container: {} as HTMLElement,
          messages: getMessages('en'),
          reducedMotion: false,
          poolMax: 300,
        },
        { minSpinMs: 0 },
      );
      void running.requestStop(RESULT);
      clock.advance(299);
      expect(sound.events).toEqual([]);
      clock.advance(1);
      expect(sound.events).toEqual(['play clack']);
      double.settle();
      await flush();
      expect(sound.events).toEqual(['play clack', 'play chime']);
      expect(clock.pending).toBe(0);
    });
  });

  describe('dispose', () => {
    it('cancels a waiting stop, ends the loop, disposes the effect, and resolves disposed', async () => {
      const { clock, sound, running, methods, track } = setup({ sounds: { loop: 'drumroll' } });
      const stop = track(running.requestStop(RESULT));
      running.dispose();
      clock.advance(MIN_SPIN_MS);
      await flush();
      expect(methods()).toEqual(['create', 'start', 'dispose']);
      expect(sound.events).toEqual(['loop drumroll', 'end drumroll']);
      expect(stop.outcome).toBe('disposed');
      expect(clock.pending).toBe(0);
    });

    it('resolves disposed when disposed while the effect is landing, and plays no reveal', async () => {
      const { clock, sound, double, running, track } = setup({ sounds: { reveal: 'chime' } });
      const stop = track(running.requestStop(RESULT));
      clock.advance(MIN_SPIN_MS);
      running.dispose();
      await flush();
      expect(stop.outcome).toBe('disposed');
      expect(double.stopping).toBe(false);
      expect(sound.events).toEqual([]);
    });

    it('is idempotent', () => {
      const { running, methods } = setup();
      running.dispose();
      running.dispose();
      expect(methods().filter((method) => method === 'dispose')).toHaveLength(1);
    });

    it('resolves a stop requested after dispose with disposed, without asking the effect', async () => {
      const { running, methods } = setup({ minSpinMs: 0 });
      running.dispose();
      await expect(running.requestStop(RESULT)).resolves.toBe('disposed');
      expect(methods()).toEqual(['create', 'start', 'dispose']);
    });
  });
});
