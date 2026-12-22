/**
 * The auto-hide behaviour of the single-screen toolbar (issue #9): it appears on mouse movement
 * and hides after a period without input, while staying visible while it holds keyboard focus.
 * The timers and the focus check are injected, so the logic runs and is tested without a browser,
 * as the window links do.
 */

export interface AutoHideDeps {
  /** How long without input the toolbar waits before hiding, in milliseconds. */
  readonly delayMs: number;
  readonly setTimeout: (callback: () => void, ms: number) => unknown;
  readonly clearTimeout: (id: unknown) => void;
  /** Makes the toolbar visible. */
  readonly show: () => void;
  /** Hides the toolbar. */
  readonly hide: () => void;
  /** Whether the toolbar or something inside it holds keyboard focus. */
  readonly hasFocus: () => boolean;
}

export interface AutoHide {
  /** Shows the toolbar and restarts the hide timer, for mouse movement. */
  reveal(): void;
  /** Restarts the hide timer without showing the toolbar, for other input. */
  noteInput(): void;
  /** Cancels the pending hide. Call when the view goes away. */
  dispose(): void;
}

export function createAutoHide(deps: AutoHideDeps): AutoHide {
  let timerId: unknown = null;

  function restart(): void {
    if (timerId !== null) {
      deps.clearTimeout(timerId);
    }
    timerId = deps.setTimeout(() => {
      timerId = null;
      // A toolbar the keyboard is working with stays visible; when focus leaves it, the view
      // calls noteInput(), which restarts the timer.
      if (!deps.hasFocus()) {
        deps.hide();
      }
    }, deps.delayMs);
  }

  return {
    reveal() {
      deps.show();
      restart();
    },
    noteInput() {
      restart();
    },
    dispose() {
      if (timerId !== null) {
        deps.clearTimeout(timerId);
        timerId = null;
      }
    },
  };
}
