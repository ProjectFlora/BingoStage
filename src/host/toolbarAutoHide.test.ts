import { describe, expect, it, vi } from 'vitest';
import { createAutoHide, type AutoHideDeps } from './toolbarAutoHide';

const DELAY_MS = 3000;

function setup(overrides: Partial<AutoHideDeps> = {}) {
  const timers = new Map<number, () => void>();
  let nextId = 1;
  const deps: AutoHideDeps = {
    delayMs: DELAY_MS,
    setTimeout: (callback) => {
      timers.set(nextId, callback);
      return nextId++;
    },
    clearTimeout: (id) => {
      timers.delete(id as number);
    },
    show: vi.fn(),
    hide: vi.fn(),
    hasFocus: () => false,
    ...overrides,
  };
  const autoHide = createAutoHide(deps);
  /** Runs every pending timer, as if the delay had passed. */
  const fire = () => {
    const pending = [...timers.values()];
    timers.clear();
    for (const callback of pending) {
      callback();
    }
  };
  return { autoHide, deps, timers, fire };
}

describe('createAutoHide', () => {
  it('reveal shows the toolbar and schedules hiding after the delay', () => {
    const t = setup();
    t.autoHide.reveal();
    expect(t.deps.show).toHaveBeenCalledOnce();
    expect(t.deps.hide).not.toHaveBeenCalled();
    expect(t.timers.size).toBe(1);
    t.fire();
    expect(t.deps.hide).toHaveBeenCalledOnce();
  });

  it('hides only after the delay, not before', () => {
    const t = setup();
    t.autoHide.reveal();
    expect(t.deps.hide).not.toHaveBeenCalled();
  });

  it('does not hide while the toolbar holds focus', () => {
    const t = setup({ hasFocus: () => true });
    t.autoHide.reveal();
    t.fire();
    expect(t.deps.hide).not.toHaveBeenCalled();
  });

  it('noteInput restarts the timer instead of hiding on the old schedule', () => {
    const t = setup();
    t.autoHide.reveal();
    const firstTimer = [...t.timers.keys()][0] as number;
    t.autoHide.noteInput();
    // The first timer was replaced, and the toolbar was not shown again by the input alone.
    expect(t.timers.has(firstTimer)).toBe(false);
    expect(t.timers.size).toBe(1);
    expect(t.deps.show).toHaveBeenCalledOnce();
    t.fire();
    expect(t.deps.hide).toHaveBeenCalledOnce();
  });

  it('noteInput does not show a hidden toolbar', () => {
    const t = setup();
    t.autoHide.noteInput();
    expect(t.deps.show).not.toHaveBeenCalled();
    expect(t.timers.size).toBe(1);
  });

  it('dispose cancels the pending hide', () => {
    const t = setup();
    t.autoHide.reveal();
    t.autoHide.dispose();
    expect(t.timers.size).toBe(0);
    t.fire();
    expect(t.deps.hide).not.toHaveBeenCalled();
  });
});
