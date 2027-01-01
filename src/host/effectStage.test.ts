import { describe, expect, it, vi } from 'vitest';
import { createTestDoubleEffect, type EffectDefinition } from '../effects';
import { en } from '../i18n/messages/en';
import { SILENT_SOUND_PLAYER } from './effectRunner';
import { createEffectStage } from './effectStage';
import type { EffectStartPayload } from './protocol';

const DRAW: EffectStartPayload = {
  round: 3,
  number: 47,
  label: 'G',
  effect: 'test-double',
  reason: 'reach',
  remaining: [12, 23, 47, 58, 71],
};

/** Lets promise callbacks run. */
const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function setup(
  effects: readonly EffectDefinition[] = [],
  { reducedMotion = false }: { reducedMotion?: boolean } = {},
) {
  const container = { replaceChildren: vi.fn() } as unknown as HTMLElement;
  const logger = { warn: vi.fn(), error: vi.fn() };
  const stage = createEffectStage({
    effects,
    now: () => 0,
    setTimeout: (callback, ms) => setTimeout(callback, ms),
    clearTimeout: (id) => clearTimeout(id as ReturnType<typeof setTimeout>),
    container,
    messages: en,
    reducedMotion,
    logger,
  });
  return { stage, container, logger };
}

describe('createEffectStage', () => {
  it('mounts and starts a registered effect in the container', () => {
    const double = createTestDoubleEffect();
    const t = setup([double.definition]);
    expect(t.stage.play(DRAW)).toBe(true);
    expect(double.calls.map((call) => call.method)).toEqual(['create', 'start']);
    const create = double.calls[0];
    expect(create?.method === 'create' && create.context).toEqual({
      container: t.container,
      messages: en,
      reducedMotion: false,
      remaining: [12, 23, 47, 58, 71],
    });
  });

  it('passes the pool numbers of the draw to the effect', () => {
    const double = createTestDoubleEffect();
    const t = setup([double.definition]);
    t.stage.play({ ...DRAW, remaining: [4, 9, 47] });
    const create = double.calls[0];
    expect(create?.method === 'create' && create.context.remaining).toEqual([4, 9, 47]);
  });

  it('passes the pool max of the draw to the effect', () => {
    const double = createTestDoubleEffect();
    const t = setup([double.definition]);
    t.stage.play({ ...DRAW, poolMax: 999 });
    const create = double.calls[0];
    expect(create?.method === 'create' && create.context.poolMax).toBe(999);
  });

  it('passes reduced motion to the effect', () => {
    const double = createTestDoubleEffect();
    const t = setup([double.definition], { reducedMotion: true });
    t.stage.play(DRAW);
    const create = double.calls[0];
    expect(create?.method === 'create' && create.context.reducedMotion).toBe(true);
  });

  it('does not play an effect that is not registered', () => {
    const t = setup([createTestDoubleEffect({ id: 'other' }).definition]);
    expect(t.stage.play(DRAW)).toBe(false);
  });

  it('does not play an effect that throws while starting, and clears what it added', () => {
    const failing: EffectDefinition = {
      id: 'test-double',
      rendering: 'dom',
      sounds: {},
      create: () => {
        throw new Error('broken');
      },
    };
    const t = setup([failing]);
    expect(t.stage.play(DRAW)).toBe(false);
    expect(t.container.replaceChildren).toHaveBeenCalled();
    expect(t.logger.warn).toHaveBeenCalled();
  });

  it('lands on the draw at once and settles when the effect has landed', async () => {
    const double = createTestDoubleEffect();
    const t = setup([double.definition]);
    t.stage.play(DRAW);
    const outcome = vi.fn();
    void t.stage.stop().then(outcome);
    await flush();
    expect(double.stopping).toBe(true);
    expect(outcome).not.toHaveBeenCalled();

    double.settle();
    await flush();
    expect(double.shown).toEqual({ number: 47, label: 'G', reason: 'reach' });
    expect(outcome).toHaveBeenCalledWith('settled');
  });

  it('ends as failed when the effect fails to land', async () => {
    const failing: EffectDefinition = {
      id: 'test-double',
      rendering: 'dom',
      sounds: {},
      create: () => ({
        start() {},
        requestStop: () => Promise.reject(new Error('broken')),
        dispose() {},
      }),
    };
    const t = setup([failing]);
    t.stage.play(DRAW);
    await expect(t.stage.stop()).resolves.toBe('failed');
  });

  it('plays no sound, whatever cues the effect declares', async () => {
    const play = vi.spyOn(SILENT_SOUND_PLAYER, 'play');
    const loop = vi.spyOn(SILENT_SOUND_PLAYER, 'loop');
    try {
      const double = createTestDoubleEffect({
        sounds: { loop: 'roll', stop: 'hit', reveal: 'chime' },
      });
      const t = setup([double.definition]);
      t.stage.play(DRAW);
      const stopped = t.stage.stop();
      await flush();
      double.settle();
      await stopped;
      // The cues go to the silent player only.
      expect(loop.mock.calls).toEqual([['roll']]);
      expect(play.mock.calls).toEqual([['hit'], ['chime']]);
    } finally {
      play.mockRestore();
      loop.mockRestore();
    }
  });

  it('removes the effect on clear, and a pending stop resolves as disposed', async () => {
    const double = createTestDoubleEffect();
    const t = setup([double.definition]);
    t.stage.play(DRAW);
    const stopped = t.stage.stop();
    t.stage.clear();
    await expect(stopped).resolves.toBe('disposed');
    expect(double.calls.at(-1)?.method).toBe('dispose');
    await expect(t.stage.stop()).resolves.toBe('disposed');
  });

  it('removes the previous effect before playing the next one', () => {
    const double = createTestDoubleEffect();
    const t = setup([double.definition]);
    t.stage.play(DRAW);
    t.stage.play({ ...DRAW, round: 4 });
    expect(double.calls.map((call) => call.method)).toEqual([
      'create',
      'start',
      'dispose',
      'create',
      'start',
    ]);
  });

  it('removes the previous effect even when the next one is not registered', () => {
    const double = createTestDoubleEffect();
    const t = setup([double.definition]);
    t.stage.play(DRAW);
    expect(t.stage.play({ ...DRAW, effect: 'unknown' })).toBe(false);
    expect(double.calls.at(-1)?.method).toBe('dispose');
  });

  it('resolves a stop with nothing playing as disposed', async () => {
    const t = setup();
    await expect(t.stage.stop()).resolves.toBe('disposed');
  });
});
