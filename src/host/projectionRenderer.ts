/**
 * What the projection window shows for each message from the operator window. It writes text to
 * the elements it is given and keeps no game state of its own, so it is tested without a DOM.
 */
import type { DisplayMode } from '../core';
import type { Messages } from '../i18n';
import type { ToProjectionMessage } from './protocol';

/** The part of an element the renderer writes to. */
export interface TextTarget {
  textContent: string | null;
}

export interface ProjectionRendererDeps {
  /** Shows the latest number, or the waiting message. */
  readonly number: TextTarget;
  /** Shows the display mode the operator selected. */
  readonly displayMode: TextTarget;
  readonly messages: Messages;
  /** Called whenever the display mode changes, for example to set a data attribute. */
  readonly onDisplayMode?: (mode: DisplayMode) => void;
  /** Tells the operator window that the effect of a round has settled. */
  readonly settle: (round: number) => void;
}

export interface ProjectionRenderer {
  render(message: ToProjectionMessage): void;
  /** Shows the waiting message until the first state arrives. */
  showWaiting(): void;
  /**
   * Forgets the running effect before the window says hello again, for example after a restore
   * from the back/forward cache. The operator window settled that effect when this window went
   * away, so the next state sync must show its latest number.
   */
  reconnect(): void;
}

export function createProjectionRenderer(deps: ProjectionRendererDeps): ProjectionRenderer {
  const { messages } = deps;

  const showNumber = (value: number | null, label: string | null) => {
    deps.number.textContent =
      value === null
        ? messages.projectionWaiting
        : label === null
          ? `${value}`
          : `${label} ${value}`;
  };

  const showDisplayMode = (mode: DisplayMode) => {
    deps.displayMode.textContent = messages.projectionDisplayMode[mode];
    deps.onDisplayMode?.(mode);
  };

  // The round whose effect is running, until it settles.
  let activeRound: number | null = null;

  return {
    render(message) {
      switch (message.type) {
        case 'state-sync': {
          const { state } = message.payload;
          const last = state.history.at(-1);
          // A state sync never interrupts a running effect: it lands on its own number.
          if (activeRound === null) {
            showNumber(last?.number ?? null, last?.label ?? null);
          }
          showDisplayMode(state.displayMode);
          break;
        }
        case 'effect-start':
          // No effect animations yet: land on the given number at once.
          activeRound = message.payload.round;
          showNumber(message.payload.number, message.payload.label);
          break;
        case 'effect-stop-request':
          if (message.payload.round === activeRound) {
            activeRound = null;
            deps.settle(message.payload.round);
          }
          break;
        case 'display-mode':
          showDisplayMode(message.payload.mode);
          break;
      }
    },
    showWaiting() {
      showNumber(null, null);
      deps.displayMode.textContent = '';
    },
    reconnect() {
      activeRound = null;
    },
  };
}
