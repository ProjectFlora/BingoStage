import { describe, expect, it, vi } from 'vitest';
import { type ShortcutKeyEvent, createShortcutHandlers, shortcutFromEvent } from './shortcuts';

const event = (overrides: Partial<ShortcutKeyEvent> = {}): ShortcutKeyEvent => ({
  code: 'Space',
  repeat: false,
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  target: null,
  ...overrides,
});

describe('shortcutFromEvent', () => {
  it('maps each shortcut key to its action', () => {
    expect(shortcutFromEvent(event({ code: 'Space' }))).toBe('draw');
    expect(shortcutFromEvent(event({ code: 'KeyR' }))).toBe('reach');
    expect(shortcutFromEvent(event({ code: 'KeyB' }))).toBe('display');
    expect(shortcutFromEvent(event({ code: 'KeyM' }))).toBe('mute');
    expect(shortcutFromEvent(event({ code: 'KeyF' }))).toBe('fullscreen');
  });

  it('ignores key repeat, so one press is one action', () => {
    expect(shortcutFromEvent(event({ code: 'Space', repeat: true }))).toBeNull();
    expect(shortcutFromEvent(event({ code: 'KeyM', repeat: true }))).toBeNull();
    expect(shortcutFromEvent(event({ code: 'KeyF', repeat: true }))).toBeNull();
  });

  it('leaves modifier combinations to the browser', () => {
    expect(shortcutFromEvent(event({ code: 'KeyR', ctrlKey: true }))).toBeNull();
    expect(shortcutFromEvent(event({ code: 'KeyR', metaKey: true }))).toBeNull();
    expect(shortcutFromEvent(event({ code: 'KeyB', altKey: true }))).toBeNull();
    expect(shortcutFromEvent(event({ code: 'Space', ctrlKey: true }))).toBeNull();
  });

  it('ignores keys while focus is in a text field or select', () => {
    const codes = ['Space', 'KeyR', 'KeyB', 'KeyM', 'KeyF'] as const;
    for (const code of codes) {
      expect(shortcutFromEvent(event({ code, target: { tagName: 'INPUT' } }))).toBeNull();
      expect(shortcutFromEvent(event({ code, target: { tagName: 'SELECT' } }))).toBeNull();
      expect(shortcutFromEvent(event({ code, target: { tagName: 'TEXTAREA' } }))).toBeNull();
      expect(shortcutFromEvent(event({ code, target: { isContentEditable: true } }))).toBeNull();
    }
  });

  it('lets Space activate a focused button but keeps the other shortcuts', () => {
    expect(shortcutFromEvent(event({ code: 'Space', target: { tagName: 'BUTTON' } }))).toBeNull();
    expect(shortcutFromEvent(event({ code: 'KeyR', target: { tagName: 'BUTTON' } }))).toBe('reach');
    expect(shortcutFromEvent(event({ code: 'KeyB', target: { tagName: 'BUTTON' } }))).toBe(
      'display',
    );
    expect(shortcutFromEvent(event({ code: 'KeyM', target: { tagName: 'BUTTON' } }))).toBe('mute');
    expect(shortcutFromEvent(event({ code: 'KeyF', target: { tagName: 'BUTTON' } }))).toBe(
      'fullscreen',
    );
  });

  it('ignores keys that are not shortcuts', () => {
    expect(shortcutFromEvent(event({ code: 'KeyT' }))).toBeNull();
    expect(shortcutFromEvent(event({ code: 'Tab' }))).toBeNull();
    expect(shortcutFromEvent(event({ code: '' }))).toBeNull();
  });

  it('reads nothing from a target without element fields', () => {
    expect(shortcutFromEvent(event({ target: undefined }))).toBe('draw');
    expect(shortcutFromEvent(event({ target: {} }))).toBe('draw');
    expect(shortcutFromEvent(event({ target: 'a string' }))).toBe('draw');
    expect(shortcutFromEvent(event({ target: { tagName: 42 } }))).toBe('draw');
  });
});

describe('shortcutFromEvent with an input focused', () => {
  const codes = ['Space', 'KeyR', 'KeyB', 'KeyM', 'KeyF'] as const;

  it('ignores every key while a text-entry input holds focus', () => {
    for (const code of codes) {
      for (const type of ['text', 'number', 'search', 'email', 'password', 'date', 'unknown']) {
        expect(shortcutFromEvent(event({ code, target: { tagName: 'INPUT', type } }))).toBeNull();
      }
    }
  });

  it('treats an input without a readable type as a text field', () => {
    for (const code of codes) {
      expect(shortcutFromEvent(event({ code, target: { tagName: 'INPUT' } }))).toBeNull();
      expect(shortcutFromEvent(event({ code, target: { tagName: 'INPUT', type: 42 } }))).toBeNull();
    }
  });

  it('acts the other shortcuts around a checkbox, radio, or slider', () => {
    for (const type of ['checkbox', 'radio', 'range']) {
      expect(shortcutFromEvent(event({ code: 'KeyR', target: { tagName: 'INPUT', type } }))).toBe(
        'reach',
      );
      expect(shortcutFromEvent(event({ code: 'KeyB', target: { tagName: 'INPUT', type } }))).toBe(
        'display',
      );
      expect(shortcutFromEvent(event({ code: 'KeyM', target: { tagName: 'INPUT', type } }))).toBe(
        'mute',
      );
      expect(shortcutFromEvent(event({ code: 'KeyF', target: { tagName: 'INPUT', type } }))).toBe(
        'fullscreen',
      );
    }
  });

  it('lets Space toggle a focused checkbox or radio but draws with a slider focused', () => {
    expect(
      shortcutFromEvent(event({ code: 'Space', target: { tagName: 'INPUT', type: 'checkbox' } })),
    ).toBeNull();
    expect(
      shortcutFromEvent(event({ code: 'Space', target: { tagName: 'INPUT', type: 'radio' } })),
    ).toBeNull();
    expect(
      shortcutFromEvent(event({ code: 'Space', target: { tagName: 'INPUT', type: 'range' } })),
    ).toBe('draw');
  });
});

describe('createShortcutHandlers', () => {
  it('runs the handler registered for the action', () => {
    const draw = vi.fn();
    const mute = vi.fn();
    const handle = createShortcutHandlers({ draw, mute });
    handle('draw');
    handle('mute');
    expect(draw).toHaveBeenCalledOnce();
    expect(mute).toHaveBeenCalledOnce();
  });

  it('ignores an action it has no handler for', () => {
    // The single-screen mode registers no display handler, so B changes neither the screen nor
    // the saved display mode (#10).
    const draw = vi.fn();
    const handle = createShortcutHandlers({ draw });
    expect(() => handle('display')).not.toThrow();
    expect(draw).not.toHaveBeenCalled();
  });
});
