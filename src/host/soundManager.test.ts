import { describe, expect, it, vi } from 'vitest';
import {
  type AudioBufferSourceNodeLike,
  type AudioContextLike,
  type AudioNodeLike,
  createSoundManager,
  type GainNodeLike,
  type GestureEvent,
  type GestureTarget,
  type SoundManagerDeps,
  unlockOnFirstGesture,
} from './soundManager';

class FakeSource implements AudioBufferSourceNodeLike {
  buffer: object | null = null;
  loop = false;
  connectedTo: AudioNodeLike | null = null;
  started = 0;
  stopped = 0;
  startError: Error | null = null;
  connect(destination: AudioNodeLike): void {
    this.connectedTo = destination;
  }
  start(): void {
    if (this.startError) {
      throw this.startError;
    }
    this.started += 1;
  }
  stop(): void {
    this.stopped += 1;
  }
}

class FakeGain implements GainNodeLike {
  readonly gain = { value: 1 };
  connectedTo: AudioNodeLike | null = null;
  connect(destination: AudioNodeLike): void {
    this.connectedTo = destination;
  }
}

class FakeContext implements AudioContextLike {
  readonly destination: AudioNodeLike = { connect: () => undefined };
  readonly gains: FakeGain[] = [];
  readonly sources: FakeSource[] = [];
  readonly resume = vi.fn(() => Promise.resolve());
  readonly decodeAudioData = vi.fn((data: ArrayBuffer) => Promise.resolve({ decodedFrom: data }));
  nextStartError: Error | null = null;
  createGain(): FakeGain {
    const gain = new FakeGain();
    this.gains.push(gain);
    return gain;
  }
  createBufferSource(): FakeSource {
    const source = new FakeSource();
    source.startError = this.nextStartError;
    this.nextStartError = null;
    this.sources.push(source);
    return source;
  }
  get master(): FakeGain {
    const gain = this.gains[0];
    if (!gain) {
      throw new Error('no master gain');
    }
    return gain;
  }
}

const SOUNDS = { drum: 'drum.mp3', ding: 'ding.mp3' };

function setup(overrides: Partial<SoundManagerDeps> = {}) {
  const context = new FakeContext();
  const bytes = new Map<string, ArrayBuffer>();
  const deps: SoundManagerDeps = {
    sounds: SOUNDS,
    createContext: vi.fn(() => context),
    loadSound: vi.fn((url: string) => {
      const data = new ArrayBuffer(8);
      bytes.set(url, data);
      return Promise.resolve(data);
    }),
    logger: { warn: vi.fn() },
    ...overrides,
  };
  const manager = createSoundManager(deps);
  const warnings = () => vi.mocked(deps.logger.warn).mock.calls.map((call) => String(call[1]));
  return { manager, context, deps, bytes, warnings };
}

async function unlocked(overrides: Partial<SoundManagerDeps> = {}) {
  const env = setup(overrides);
  await env.manager.unlock();
  return env;
}

describe('before unlock', () => {
  it('creates no audio context and plays nothing', () => {
    const { manager, deps, warnings } = setup();
    manager.play('ding');
    const stop = manager.loop('drum');
    expect(deps.createContext).not.toHaveBeenCalled();
    expect(manager.isUnlocked()).toBe(false);
    expect(warnings()).toEqual([
      'sound "ding" skipped: audio is not unlocked yet',
      'sound "drum" skipped: audio is not unlocked yet',
    ]);
    expect(() => stop()).not.toThrow();
  });

  it('lets preload run without creating an audio context', async () => {
    const { manager, deps } = setup();
    await manager.preload();
    expect(deps.loadSound).toHaveBeenCalledTimes(2);
    expect(deps.createContext).not.toHaveBeenCalled();
  });
});

describe('preload', () => {
  it('loads each bundled sound once', async () => {
    const { manager, deps } = setup();
    await manager.preload();
    await manager.preload();
    await manager.unlock();
    expect(vi.mocked(deps.loadSound).mock.calls.map((call) => call[0])).toEqual([
      'drum.mp3',
      'ding.mp3',
    ]);
  });

  it('never loads when a sound plays', async () => {
    const { manager, deps } = await unlocked();
    vi.mocked(deps.loadSound).mockClear();
    manager.play('ding');
    manager.loop('drum');
    manager.play('missing');
    expect(deps.loadSound).not.toHaveBeenCalled();
  });

  it('warns about a sound that cannot be loaded and still plays the others', async () => {
    const loadSound = vi.fn((url: string) =>
      url === 'drum.mp3' ? Promise.reject(new Error('404')) : Promise.resolve(new ArrayBuffer(8)),
    );
    const { manager, context, warnings } = setup({ loadSound });
    await expect(manager.preload()).resolves.toBeUndefined();
    await manager.unlock();
    manager.play('drum');
    manager.play('ding');
    expect(warnings()).toEqual(['could not load sound "drum"', 'sound "drum" skipped: not loaded']);
    expect(context.sources).toHaveLength(1);
    expect(context.sources[0]?.started).toBe(1);
  });

  it('warns about a loader that throws instead of rejecting', async () => {
    const loadSound = vi.fn((): Promise<ArrayBuffer> => {
      throw new Error('boom');
    });
    const { manager, warnings } = setup({ loadSound });
    await expect(manager.preload()).resolves.toBeUndefined();
    expect(warnings()).toEqual(['could not load sound "drum"', 'could not load sound "ding"']);
  });
});

describe('unlock', () => {
  it('creates one context, connects the master gain, resumes, and decodes every sound', async () => {
    const { manager, context, deps, bytes } = setup();
    const first = manager.unlock();
    // The context is created and resumed synchronously, inside the user gesture.
    expect(deps.createContext).toHaveBeenCalledTimes(1);
    expect(context.resume).toHaveBeenCalledTimes(1);
    expect(manager.isUnlocked()).toBe(true);
    expect(manager.unlock()).toBe(first);
    await first;
    expect(deps.createContext).toHaveBeenCalledTimes(1);
    expect(context.gains).toHaveLength(1);
    expect(context.master.connectedTo).toBe(context.destination);
    expect(context.decodeAudioData.mock.calls.map((call) => call[0])).toEqual([
      bytes.get('drum.mp3'),
      bytes.get('ding.mp3'),
    ]);
  });

  it('decodes each sound once, even when preload ran first', async () => {
    const { manager, context } = setup();
    await manager.preload();
    await manager.unlock();
    await manager.unlock();
    expect(context.decodeAudioData).toHaveBeenCalledTimes(2);
  });

  it('catches a rejected resume', async () => {
    const { manager, context, warnings } = setup();
    context.resume.mockReturnValueOnce(Promise.reject(new Error('not allowed')));
    await expect(manager.unlock()).resolves.toBeUndefined();
    expect(warnings()).toEqual(['could not resume audio']);
  });

  it('catches a resume that throws', async () => {
    const { manager, context, warnings } = setup();
    context.resume.mockImplementationOnce(() => {
      throw new Error('boom');
    });
    await expect(manager.unlock()).resolves.toBeUndefined();
    expect(warnings()).toEqual(['could not resume audio']);
  });

  it('warns about a sound that cannot be decoded and still plays the others', async () => {
    const { manager, context, warnings } = setup();
    context.decodeAudioData.mockReturnValueOnce(Promise.reject(new Error('bad data')));
    await manager.unlock();
    manager.play('drum');
    manager.play('ding');
    expect(warnings()).toEqual([
      'could not decode sound "drum"',
      'sound "drum" skipped: not loaded',
    ]);
    expect(context.sources).toHaveLength(1);
  });

  it('stays locked and quiet when the context cannot be created', async () => {
    const createContext = vi.fn((): AudioContextLike => {
      throw new Error('no audio');
    });
    const { manager, warnings } = setup({ createContext });
    await expect(manager.unlock()).resolves.toBeUndefined();
    expect(manager.isUnlocked()).toBe(false);
    manager.play('ding');
    expect(warnings()).toEqual([
      'could not start audio',
      'sound "ding" skipped: audio is not unlocked yet',
    ]);
  });

  it('skips a sound that is still decoding', () => {
    const { manager, context, warnings } = setup();
    void manager.unlock();
    manager.play('ding');
    expect(context.sources).toHaveLength(0);
    expect(warnings()).toEqual(['sound "ding" skipped: not loaded']);
  });
});

describe('play', () => {
  it('starts the decoded sound once through the master gain', async () => {
    const { manager, context, bytes } = await unlocked();
    manager.play('ding');
    const [source] = context.sources;
    expect(source?.buffer).toEqual({ decodedFrom: bytes.get('ding.mp3') });
    expect(source?.loop).toBe(false);
    expect(source?.connectedTo).toBe(context.master);
    expect(source?.started).toBe(1);
  });

  it('plays overlapping sounds on separate sources', async () => {
    const { manager, context } = await unlocked();
    manager.play('ding');
    manager.play('ding');
    expect(context.sources).toHaveLength(2);
  });

  it('warns about an unknown sound', async () => {
    const { manager, context, warnings } = await unlocked();
    manager.play('missing');
    manager.play('toString');
    expect(context.sources).toHaveLength(0);
    expect(warnings()).toEqual(['unknown sound "missing"', 'unknown sound "toString"']);
  });

  it('warns about a sound that fails to start', async () => {
    const { manager, context, warnings } = await unlocked();
    context.nextStartError = new Error('invalid state');
    expect(() => manager.play('ding')).not.toThrow();
    expect(warnings()).toEqual(['could not play sound "ding"']);
  });
});

describe('loop', () => {
  it('repeats until stopped, and stops only once', async () => {
    const { manager, context } = await unlocked();
    const stop = manager.loop('drum');
    const [source] = context.sources;
    expect(source?.loop).toBe(true);
    expect(source?.started).toBe(1);
    stop();
    stop();
    expect(source?.stopped).toBe(1);
  });

  it('stops every loop with stopAll, leaving their stop functions harmless', async () => {
    const { manager, context } = await unlocked();
    const stopFirst = manager.loop('drum');
    manager.loop('ding');
    manager.stopAll();
    stopFirst();
    manager.stopAll();
    expect(context.sources.map((source) => source.stopped)).toEqual([1, 1]);
  });

  it('returns a harmless stop function when the sound cannot play', async () => {
    const { manager } = await unlocked();
    const stop = manager.loop('missing');
    expect(() => stop()).not.toThrow();
  });

  it('warns when a loop cannot be stopped', async () => {
    const { manager, context, warnings } = await unlocked();
    const stop = manager.loop('drum');
    const [source] = context.sources;
    if (source) {
      source.stop = () => {
        throw new Error('already stopped');
      };
    }
    expect(() => stop()).not.toThrow();
    expect(warnings()).toEqual(['could not stop a looping sound']);
  });
});

describe('volume and mute', () => {
  it('applies the volume and mute set before unlock', async () => {
    const { manager, context } = setup();
    manager.setVolume(0.4);
    await manager.unlock();
    expect(context.master.gain.value).toBe(0.4);

    const muted = setup();
    muted.manager.setMuted(true);
    await muted.manager.unlock();
    expect(muted.context.master.gain.value).toBe(0);
  });

  it('changes the master gain for sounds already playing', async () => {
    const { manager, context } = await unlocked();
    manager.loop('drum');
    manager.setVolume(0.25);
    expect(context.master.gain.value).toBe(0.25);
  });

  it('clamps the volume to 0–1 and ignores NaN', async () => {
    const { manager, context } = await unlocked();
    manager.setVolume(2);
    expect(context.master.gain.value).toBe(1);
    manager.setVolume(-1);
    expect(context.master.gain.value).toBe(0);
    manager.setVolume(0.5);
    manager.setVolume(Number.NaN);
    expect(context.master.gain.value).toBe(0.5);
  });

  it('silences with mute and restores the volume on unmute', async () => {
    const { manager, context } = await unlocked();
    manager.setVolume(0.7);
    manager.setMuted(true);
    expect(context.master.gain.value).toBe(0);
    manager.setVolume(0.3);
    expect(context.master.gain.value).toBe(0);
    manager.setMuted(false);
    expect(context.master.gain.value).toBe(0.3);
  });
});

describe('unlockOnFirstGesture', () => {
  function fakeTarget() {
    const listeners = new Map<string, Set<(event: GestureEvent) => void>>();
    const target: GestureTarget = {
      addEventListener(type, listener) {
        const set = listeners.get(type) ?? new Set();
        set.add(listener);
        listeners.set(type, set);
      },
      removeEventListener(type, listener) {
        listeners.get(type)?.delete(listener);
      },
    };
    const fire = (type: string, fields: Partial<Omit<GestureEvent, 'type'>> = {}) => {
      for (const listener of [...(listeners.get(type) ?? [])]) {
        listener({ type, isTrusted: true, ...fields });
      }
    };
    const count = () => [...listeners.values()].reduce((sum, set) => sum + set.size, 0);
    return { target, fire, count };
  }

  it.each<[string, Partial<Omit<GestureEvent, 'type'>>]>([
    ['pointerdown', { pointerType: 'mouse' }],
    ['pointerup', { pointerType: 'touch' }],
    ['pointerup', { pointerType: 'pen' }],
    ['keydown', { key: 'Enter' }],
  ])('unlocks once on the first %s %o', (type, fields) => {
    const { target, fire, count } = fakeTarget();
    const unlock = vi.fn(() => Promise.resolve());
    unlockOnFirstGesture(target, { unlock });
    expect(count()).toBe(3);
    fire(type, fields);
    fire('pointerdown', { pointerType: 'mouse' });
    fire('keydown', { key: ' ' });
    expect(unlock).toHaveBeenCalledTimes(1);
    expect(count()).toBe(0);
  });

  it.each<[string, Partial<Omit<GestureEvent, 'type'>>]>([
    ['pointerdown', { pointerType: 'touch' }],
    ['pointerdown', { pointerType: 'pen' }],
    ['pointerup', { pointerType: 'mouse' }],
    ['keydown', { key: 'Escape' }],
  ])('keeps listening after a %s %o, which grants no user activation', (type, fields) => {
    const { target, fire, count } = fakeTarget();
    const unlock = vi.fn(() => Promise.resolve());
    unlockOnFirstGesture(target, { unlock });
    fire(type, fields);
    expect(unlock).not.toHaveBeenCalled();
    expect(count()).toBe(3);
  });

  it('unlocks on the pointerup of a touch, not on its pointerdown', () => {
    const { target, fire, count } = fakeTarget();
    const unlock = vi.fn(() => Promise.resolve());
    unlockOnFirstGesture(target, { unlock });
    fire('pointerdown', { pointerType: 'touch' });
    expect(unlock).not.toHaveBeenCalled();
    fire('pointerup', { pointerType: 'touch' });
    expect(unlock).toHaveBeenCalledTimes(1);
    expect(count()).toBe(0);
  });

  it('ignores a synthetic event and unlocks on the next real gesture', () => {
    const { target, fire, count } = fakeTarget();
    const unlock = vi.fn(() => Promise.resolve());
    unlockOnFirstGesture(target, { unlock });
    fire('pointerdown', { pointerType: 'mouse', isTrusted: false });
    fire('keydown', { key: 'Enter', isTrusted: false });
    expect(unlock).not.toHaveBeenCalled();
    expect(count()).toBe(3);
    fire('pointerdown', { pointerType: 'mouse' });
    expect(unlock).toHaveBeenCalledTimes(1);
    expect(count()).toBe(0);
  });

  it('keeps listening while the page has no user activation', () => {
    const { target, fire, count } = fakeTarget();
    const unlock = vi.fn(() => Promise.resolve());
    let active = false;
    unlockOnFirstGesture(target, { unlock }, () => active);
    fire('keydown', { key: 'Enter' });
    expect(unlock).not.toHaveBeenCalled();
    expect(count()).toBe(3);
    active = true;
    fire('keydown', { key: 'Enter' });
    expect(unlock).toHaveBeenCalledTimes(1);
    expect(count()).toBe(0);
  });

  it('stops listening without unlocking when removed', () => {
    const { target, fire, count } = fakeTarget();
    const unlock = vi.fn(() => Promise.resolve());
    const remove = unlockOnFirstGesture(target, { unlock });
    remove();
    fire('pointerdown', { pointerType: 'mouse' });
    expect(unlock).not.toHaveBeenCalled();
    expect(count()).toBe(0);
  });

  it('makes no sound until the gesture unlocks a real manager', async () => {
    const { target, fire } = fakeTarget();
    const { manager, context } = setup();
    unlockOnFirstGesture(target, manager);
    manager.play('ding');
    expect(context.sources).toHaveLength(0);
    fire('pointerdown', { pointerType: 'mouse' });
    await manager.unlock();
    manager.play('ding');
    expect(context.sources).toHaveLength(1);
  });
});
