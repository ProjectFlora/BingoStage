import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NOTHING_SCHEDULED, scheduleSounds, type SoundScheduleDeps } from './soundSchedule';

function setup() {
  const played: { id: string; at: number }[] = [];
  const start = Date.now();
  const deps: SoundScheduleDeps = {
    play: (id) => {
      played.push({ id, at: Date.now() - start });
    },
    setTimeout: (callback, ms) => setTimeout(callback, ms),
    clearTimeout: (id) => {
      clearTimeout(id as ReturnType<typeof setTimeout>);
    },
  };
  return { played, deps };
}

describe('scheduleSounds', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('plays a plain sound id at once and schedules nothing', () => {
    const { played, deps } = setup();
    const cancel = scheduleSounds('hit', deps);
    expect(played).toEqual([{ id: 'hit', at: 0 }]);
    expect(cancel).toBe(NOTHING_SCHEDULED);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('plays each timed sound at its time, in time order', () => {
    const { played, deps } = setup();
    scheduleSounds(
      [
        { sound: 'late', atMs: 1200 },
        { sound: 'early', atMs: 1000 },
      ],
      deps,
    );
    expect(played).toEqual([]);
    vi.advanceTimersByTime(999);
    expect(played).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(played).toEqual([{ id: 'early', at: 1000 }]);
    vi.advanceTimersByTime(200);
    expect(played).toEqual([
      { id: 'early', at: 1000 },
      { id: 'late', at: 1200 },
    ]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('plays sounds at 0 ms or earlier at once, without a timer', () => {
    const { played, deps } = setup();
    scheduleSounds(
      [
        { sound: 'now', atMs: 0 },
        { sound: 'negative', atMs: -5 },
      ],
      deps,
    );
    expect(played.map((entry) => entry.id)).toEqual(['now', 'negative']);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('counts the time from a start that was elapsedMs ago, skipping what is already due', () => {
    const { played, deps } = setup();
    scheduleSounds(
      [
        { sound: 'immediate', atMs: 0 },
        { sound: 'past', atMs: 300 },
        { sound: 'due-now', atMs: 400 },
        { sound: 'early', atMs: 1000 },
        { sound: 'late', atMs: 1200 },
      ],
      deps,
      400,
    );
    expect(played).toEqual([]);
    vi.advanceTimersByTime(599);
    expect(played).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(played).toEqual([{ id: 'early', at: 600 }]);
    vi.advanceTimersByTime(200);
    expect(played).toEqual([
      { id: 'early', at: 600 },
      { id: 'late', at: 800 },
    ]);
  });

  it('schedules nothing when every timed sound is already due', () => {
    const { played, deps } = setup();
    const cancel = scheduleSounds(
      [
        { sound: 'early', atMs: 1000 },
        { sound: 'late', atMs: 1200 },
      ],
      deps,
      1_300,
    );
    expect(cancel).toBe(NOTHING_SCHEDULED);
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(10_000);
    expect(played).toEqual([]);
  });

  it('plays a plain sound id at once whatever elapsedMs is', () => {
    const { played, deps } = setup();
    scheduleSounds('hit', deps, 5_000);
    expect(played).toEqual([{ id: 'hit', at: 0 }]);
  });

  it('plays nothing for an empty list', () => {
    const { played, deps } = setup();
    expect(scheduleSounds([], deps)).toBe(NOTHING_SCHEDULED);
    expect(played).toEqual([]);
  });

  it('cancels only the sounds that have not started', () => {
    const { played, deps } = setup();
    const cancel = scheduleSounds(
      [
        { sound: 'first', atMs: 100 },
        { sound: 'second', atMs: 300 },
      ],
      deps,
    );
    vi.advanceTimersByTime(100);
    cancel();
    vi.advanceTimersByTime(1000);
    expect(played.map((entry) => entry.id)).toEqual(['first']);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('cancels harmlessly more than once, and after every sound has played', () => {
    const { played, deps } = setup();
    const clear = vi.spyOn(deps, 'clearTimeout');
    const cancel = scheduleSounds([{ sound: 'only', atMs: 50 }], deps);
    vi.advanceTimersByTime(50);
    cancel();
    cancel();
    expect(played.map((entry) => entry.id)).toEqual(['only']);
    expect(clear).not.toHaveBeenCalled();
  });
});
