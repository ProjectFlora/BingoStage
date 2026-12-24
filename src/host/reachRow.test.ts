import { describe, expect, it, vi } from 'vitest';
import { bindReachRow } from './reachRow';
import { createShortcutHandlers, shortcutFromEvent, type ShortcutAction } from './shortcuts';

/**
 * A fake button: records the listeners and attributes the row puts on it, and moves the fake
 * document's active element when it is focused, as the browser does.
 */
function fakeButton(active: { element: unknown }) {
  const clickListeners: Array<(event: { detail: number }) => void> = [];
  const attributes = new Map<string, string>();
  const focus = vi.fn();
  const button = {
    tagName: 'BUTTON',
    hidden: false,
    attributes,
    focus,
    addEventListener(_type: 'click', listener: (event: { detail: number }) => void) {
      clickListeners.push(listener);
    },
    setAttribute(name: string, value: string) {
      attributes.set(name, value);
    },
    /** Presses the button the way a browser click does: `detail` is the click count for a pointer
     * and 0 for a keyboard activation (Enter or Space on the button). */
    press(detail: number) {
      for (const listener of clickListeners) {
        listener({ detail });
      }
    },
  };
  focus.mockImplementation(() => {
    active.element = button;
  });
  return button;
}

/** Presses Space through the real mapping and dispatcher, as the operator window's keydown does:
 * the target is whatever the focus sits on. */
function pressSpaceKey(
  active: { element: unknown },
  handle: (action: ShortcutAction) => void,
): ShortcutAction | null {
  const action = shortcutFromEvent({
    code: 'Space',
    repeat: false,
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    target: active.element,
  });
  if (action !== null) {
    handle(action);
  }
  return action;
}

/** The row wired to a plain reservation flag, with the draws a Space press would cause recorded. */
function wiredRow(startReserved: boolean) {
  const active: { element: unknown } = { element: null };
  const reserve = fakeButton(active);
  const cancel = fakeButton(active);
  const note = { hidden: false };
  let reserved = startReserved;
  const draws = vi.fn();
  const handle = createShortcutHandlers({ draw: draws });
  const refresh = bindReachRow(
    { reserve, note, cancel },
    {
      isReserved: () => reserved,
      setReserved: (value) => {
        reserved = value;
        refresh();
      },
    },
  );
  refresh();
  return {
    active,
    reserve,
    cancel,
    draws,
    /** Presses Space with the focused element as the target, as the window's keydown does. */
    pressSpace: () => pressSpaceKey(active, handle),
    isReserved: () => reserved,
  };
}

describe('bindReachRow', () => {
  it('toggles the reservation from the reserve button', () => {
    const row = wiredRow(false);
    row.reserve.press(1);
    expect(row.isReserved()).toBe(true);
    row.reserve.press(1);
    expect(row.isReserved()).toBe(false);
  });

  it('clears the reservation from the cancel button and hides it with the note', () => {
    const row = wiredRow(true);
    row.cancel.press(1);
    expect(row.isReserved()).toBe(false);
    expect(row.cancel.hidden).toBe(true);
    expect(row.reserve.attributes.get('aria-pressed')).toBe('false');
  });

  it('reports the reserved state on the elements', () => {
    const row = wiredRow(true);
    expect(row.reserve.attributes.get('aria-pressed')).toBe('true');
    expect(row.cancel.hidden).toBe(false);
  });

  it('hands focus to the reserve button on a keyboard activation of cancel', () => {
    const row = wiredRow(true);
    row.cancel.press(0);
    expect(row.reserve.focus).toHaveBeenCalledOnce();
    expect(row.active.element).toBe(row.reserve);
  });

  it('leaves the focus alone on a pointer click of cancel', () => {
    const row = wiredRow(true);
    row.active.element = row.reserve;
    row.cancel.press(1);
    expect(row.reserve.focus).not.toHaveBeenCalled();
    expect(row.active.element).toBe(row.reserve);
  });
});

describe('the reach row under the shortcut keys (PR #72 review)', () => {
  it('routes Space to the draw after a mouse Cancel', () => {
    const row = wiredRow(true);
    // A pointer press on Cancel: the window's mousedown guard keeps the press off the button, so
    // the focus stays on the page, and the click carries the click count.
    row.cancel.press(1);
    expect(row.isReserved()).toBe(false);
    expect(row.active.element).toBe(null);
    // Space now targets the page, not the reserve button, so it draws and does not re-reserve.
    expect(row.pressSpace()).toBe('draw');
    expect(row.draws).toHaveBeenCalledOnce();
    expect(row.isReserved()).toBe(false);
    expect(row.reserve.focus).not.toHaveBeenCalled();
  });

  it('keeps the focus transfer for a keyboard Cancel', () => {
    const row = wiredRow(true);
    // Enter or Space on the focused Cancel button: a click with detail 0.
    row.cancel.press(0);
    expect(row.isReserved()).toBe(false);
    // Cancel hid itself, so focus moved to the reserve button instead of dropping to the page.
    expect(row.reserve.focus).toHaveBeenCalledOnce();
    expect(row.active.element).toBe(row.reserve);
    // Space on the focused reserve button activates it, so the draw shortcut yields there.
    expect(row.pressSpace()).toBeNull();
    expect(row.draws).not.toHaveBeenCalled();
  });
});
