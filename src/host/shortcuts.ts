/**
 * The keyboard shortcuts of a game session window (#10): one pure mapping from a keydown event to
 * the action the view takes, so the operator window and the single-screen mode wire the same rules
 * and the rules are tested without a DOM, as the draw controller and the toolbar auto-hide are.
 *
 * - Space draws or stops (the draw button's action), R toggles the reach reservation, B toggles the
 *   display mode, M toggles mute, and F toggles fullscreen
 * - Key repeat never acts: one physical press is one action, so holding Space draws once
 * - Modifier combinations stay with the browser: Ctrl/Cmd+R reloads instead of toggling reach
 * - Shortcuts are ignored while focus is in a text field or select: an INPUT, SELECT, TEXTAREA, or
 *   contentEditable target consumes the keys itself
 * - Space on a focused BUTTON activates the button, as the browser does it, so the draw action
 *   yields there; the other keys do not activate buttons and still act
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
  /** The event target, read as an element by tag name and `isContentEditable` when it is one. */
  readonly target: unknown;
}

const ACTIONS_BY_CODE: Readonly<Record<string, ShortcutAction>> = {
  Space: 'draw',
  KeyR: 'reach',
  KeyB: 'display',
  KeyM: 'mute',
  KeyF: 'fullscreen',
};

/** The tag name of an event target, when it carries one. */
function tagNameOf(target: unknown): string | undefined {
  if (typeof target !== 'object' || target === null) {
    return undefined;
  }
  const { tagName } = target as { readonly tagName?: unknown };
  return typeof tagName === 'string' ? tagName : undefined;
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
 * Space pressed while a button holds focus.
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
  if (
    tagName === 'INPUT' ||
    tagName === 'SELECT' ||
    tagName === 'TEXTAREA' ||
    isContentEditable(target)
  ) {
    return null;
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
 * does nothing, so a window leaves out the actions it does not handle: the single-screen mode
 * registers no `display` handler, so B changes neither the screen nor the saved display mode
 * (#10; the board view there is #76).
 */
export function createShortcutHandlers(
  handlers: Partial<Record<ShortcutAction, ShortcutHandler>>,
): (action: ShortcutAction) => void {
  return (action) => {
    handlers[action]?.();
  };
}
