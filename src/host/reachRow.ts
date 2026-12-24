/**
 * The reach reservation row of the operator window (#10): the reserve toggle, the note shown while
 * the reach is reserved, and the cancel button that appears with it. The row holds no state of its
 * own: the window owns the game state, acts on it through the given functions, and re-renders the
 * row through the returned refresh, as the rest of the view does.
 *
 * - Reserve toggles the reservation for the next round; cancel clears it
 * - While nothing is reserved, the note and the cancel button hide, and the reserve button reports
 *   its state to assistive technology (`aria-pressed`)
 * - Hiding a focused button drops focus to the page, so a keyboard activation of cancel (Enter or
 *   Space on the button: a click with `detail` 0) hands focus to the reserve button, and a
 *   keyboard user keeps their place
 * - A pointer click must not move focus: the window keeps pointer presses off its buttons with its
 *   mousedown guard, and focus landing on Reserve would make the next Space press Reserve again
 *   instead of drawing (#10, PR review)
 */

/** A click on one of the row's buttons, as the listeners read it. */
export interface ReachRowClick {
  /** The click count: 0 for a keyboard activation, 1 or more for a pointer click. */
  readonly detail: number;
}

/** One of the row's buttons, as the view builds it. A real `HTMLButtonElement` fits. */
export interface ReachRowButton {
  addEventListener(type: 'click', listener: (event: ReachRowClick) => void): void;
  setAttribute(name: string, value: string): void;
  focus(): void;
}

/** The elements of the row: the reserve toggle, the note, and the cancel button. */
export interface ReachRowElements {
  readonly reserve: ReachRowButton;
  readonly note: { hidden: string | boolean };
  readonly cancel: ReachRowButton & { hidden: string | boolean };
}

/** The reservation the row acts on: whether it is reserved, and the change to make it so. */
export interface ReachRowDeps {
  isReserved(): boolean;
  setReserved(reserved: boolean): void;
}

/**
 * Wires the row's buttons to the reservation and returns the refresh that reports the current
 * state on the elements. The caller refreshes after every state change, as `commit` does in the
 * operator window.
 */
export function bindReachRow(elements: ReachRowElements, deps: ReachRowDeps): () => void {
  elements.reserve.addEventListener('click', () => {
    deps.setReserved(!deps.isReserved());
  });
  elements.cancel.addEventListener('click', (event) => {
    deps.setReserved(false);
    if (event.detail === 0) {
      // A keyboard activation hid the focused cancel button: hand focus to the reserve button so
      // it does not drop to the page. A pointer click leaves focus where the mousedown guard left
      // it, so the next Space draws instead of pressing Reserve again.
      elements.reserve.focus();
    }
  });
  return () => {
    const reserved = deps.isReserved();
    elements.reserve.setAttribute('aria-pressed', String(reserved));
    elements.note.hidden = !reserved;
    elements.cancel.hidden = !reserved;
  };
}
