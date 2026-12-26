/**
 * The keyboard shortcuts of a game session window (#10): one pure mapping from a keydown event to
 * the action the view takes, so the operator window and the single-screen mode wire the same rules
 * and the rules are tested without a DOM, as the draw controller and the toolbar auto-hide are.
 *
 * - Space draws or stops (the draw button's action), R toggles the reach reservation, B toggles the
 *   display mode, M toggles mute, and F toggles fullscreen
 * - Key repeat never acts: one physical press is one action, so holding Space draws once
 * - Modifier combinations stay with the browser: Ctrl/Cmd+R reloads instead of toggling reach
 * - Shortcuts are ignored while focus is in a text field or select: a text-entry INPUT, SELECT,
 *   TEXTAREA, or contentEditable target consumes the keys itself. A checkbox, radio, or slider is
 *   not a text field: the other shortcuts act around it, and Space still toggles a focused
 *   checkbox, as the browser does it
 * - Space on a focused BUTTON or checkbox activates it, as the browser does it, so the draw action
 *   yields there; the other keys do not activate them and still act. A slider is not activated by
 *   Space, so the draw action acts through it
 */

/** What a keydown can do in an operator or single-screen window. */
export type ShortcutAction = 'draw' | 'reach' | 'display' | 'mute' | 'fullscreen';

/** The fields of a keydown event the mapping reads. A DOM `KeyboardEvent` fits. */
export interface ShortcutKeyEvent {
  readonly code: string;
  readonly repeat: boolean;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly altKey: boolean;
  /** The event target, read as an element by tag name, `isContentEditable`, and `type` when it is one. */
  readonly target: unknown;
}

const ACTIONS_BY_CODE: Readonly<Record<string, ShortcutAction>> = {
  Space: 'draw',
  KeyR: 'reach',
  KeyB: 'display',
  KeyM: 'mute',
  KeyF: 'fullscreen',
};

/**
 * The INPUT types that are not text fields: they take no typed characters, so the shortcuts act
 * around them (#10). Every other type — text, number, search, date, and an unreadable or unknown
 * one — is a text field and consumes the keys.
 */
const NON_TEXT_INPUT_TYPES: ReadonlySet<string> = new Set([
  'checkbox',
  'radio',
  'range',
  'button',
  'submit',
  'reset',
  'color',
  'file',
  'image',
  'hidden',
]);

/** The tag name of an event target, when it carries one. */
function tagNameOf(target: unknown): string | undefined {
  if (typeof target !== 'object' || target === null) {
    return undefined;
  }
  const { tagName } = target as { readonly tagName?: unknown };
  return typeof tagName === 'string' ? tagName : undefined;
}

/** The `type` of an event target, when it carries one (an INPUT's type, like `checkbox`). */
function typeOf(target: unknown): string | undefined {
  if (typeof target !== 'object' || target === null) {
    return undefined;
  }
  const { type } = target as { readonly type?: unknown };
  return typeof type === 'string' ? type : undefined;
}

/** Whether the event target is an editable region. */
function isContentEditable(target: unknown): boolean {
  if (typeof target !== 'object' || target === null) {
    return false;
  }
  const { isContentEditable } = target as { readonly isContentEditable?: unknown };
  return isContentEditable === true;
}

/**
 * The action of a keydown event, or `null` when the event is not a shortcut: a key repeat, a
 * modifier combination, an unknown key, a key pressed while focus is in a text field or select, or
 * Space pressed while a button or checkbox holds focus, which the browser activates itself.
 */
export function shortcutFromEvent(event: ShortcutKeyEvent): ShortcutAction | null {
  if (event.repeat || event.ctrlKey || event.metaKey || event.altKey) {
    return null;
  }
  const action = ACTIONS_BY_CODE[event.code];
  if (action === undefined) {
    return null;
  }
  const target = event.target;
  const tagName = tagNameOf(target);
  if (tagName === 'SELECT' || tagName === 'TEXTAREA' || isContentEditable(target)) {
    return null;
  }
  if (tagName === 'INPUT') {
    // An input without a readable type is a text field, the default a real input falls back to.
    const type = typeOf(target) ?? 'text';
    if (!NON_TEXT_INPUT_TYPES.has(type)) {
      return null;
    }
    // Space activates a focused checkbox, radio, or input button, so the draw shortcut yields
    // there; a range slider is not activated by Space, so the draw shortcut acts through it.
    if (action === 'draw' && type !== 'range') {
      return null;
    }
    return action;
  }
  // Space activates a focused button; the draw shortcut is for the rest of the page.
  if (action === 'draw' && tagName === 'BUTTON') {
    return null;
  }
  return action;
}

/** What a handled shortcut does in a window. */
export type ShortcutHandler = () => void;

/**
 * Creates a dispatcher that runs the handler registered for an action. An action without a handler
 * does nothing, so a window leaves out the actions it does not handle: the operator window leaves
 * out `fullscreen` (the projection window, which becomes fullscreen, handles F itself), and the
 * projection window does not use this dispatcher at all, forwarding its keys to the operator
 * window as `shortcut` messages instead.
 */
export function createShortcutHandlers(
  handlers: Partial<Record<ShortcutAction, ShortcutHandler>>,
): (action: ShortcutAction) => void {
  return (action) => {
    handlers[action]?.();
  };
}
