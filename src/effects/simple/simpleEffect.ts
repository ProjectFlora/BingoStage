/**
 * The Simple effect: the default effect, and the reference implementation of the effect interface
 * (see `docs/effects.md`).
 *
 * - Suspense: three dots pulse in sequence; nothing else moves
 * - Stop: the column label and the number appear, scaling from about 1.8x to 1x with a slight
 *   overshoot. The stop settles when that motion ends, after {@link SIMPLE_LAND_MS}
 * - Reduced motion: the dots stand still, and the result appears at once
 * - Sound: one chime once the result is fully visible
 */
import './simple.css';
import type { EffectDefinition, EffectResult } from '../types';

/** How long the landing motion takes, in milliseconds. The CSS animation reads the same value. */
export const SIMPLE_LAND_MS = 600;

/** The timers the effect uses. Injected so tests control time; the globals by default. */
export interface SimpleEffectDeps {
  readonly setTimeout: (callback: () => void, ms: number) => unknown;
  readonly clearTimeout: (id: unknown) => void;
}

const DEFAULT_DEPS: SimpleEffectDeps = {
  setTimeout: (callback, ms) => globalThis.setTimeout(callback, ms),
  clearTimeout: (id) => globalThis.clearTimeout(id as ReturnType<typeof setTimeout>),
};

export function createSimpleEffect(deps: SimpleEffectDeps = DEFAULT_DEPS): EffectDefinition {
  return {
    id: 'simple',
    rendering: 'dom',
    sounds: { reveal: 'chime' },
    create({ container, messages, reducedMotion }) {
      const doc = container.ownerDocument;
      const element = (
        tag: 'div' | 'span',
        className: string,
        parent?: HTMLElement,
      ): HTMLElement => {
        const node = doc.createElement(tag);
        node.className = className;
        parent?.append(node);
        return node;
      };

      // Build everything now, but add it to the container only on start().
      const root = element('div', 'simple');
      if (reducedMotion) {
        root.className = 'simple simple--reduced';
      }
      const dots = element('div', 'simple-dots', root);
      dots.setAttribute('role', 'img');
      dots.setAttribute('aria-label', messages.effectDrawing);
      for (let i = 0; i < 3; i++) {
        element('span', 'simple-dot', dots);
      }
      const shown = element('div', 'simple-result', root);
      shown.hidden = true;
      shown.setAttribute('aria-live', 'polite');
      const label = element('span', 'simple-label', shown);
      const number = element('span', 'simple-number', shown);

      let timer: unknown = null;
      let finish: (() => void) | null = null;
      const settle = () => {
        timer = null;
        // The landing animation has run to its end: rest on the static result,
        // so showing the slot again cannot replay the landing. A display-mode
        // switch hides the main column with `display: none`, which cancels the
        // animation, and showing it again would restart it from invisible (#106).
        shown.className = 'simple-result';
        const resolve = finish;
        finish = null;
        resolve?.();
      };

      return {
        start() {
          container.append(root);
        },
        requestStop(result: EffectResult) {
          // Show exactly the result the draw engine decided.
          label.textContent = result.label ?? '';
          label.hidden = result.label === null;
          const digits = String(result.number);
          number.textContent = digits;
          // The CSS sizes the number from its digit count, so a long number still fits the slot.
          number.style.setProperty('--simple-digits', String(digits.length));
          dots.hidden = true;
          shown.hidden = false;
          if (reducedMotion) {
            return Promise.resolve();
          }
          shown.style.setProperty('--simple-land-ms', `${SIMPLE_LAND_MS}ms`);
          shown.className = 'simple-result simple-result--landing';
          return new Promise<void>((resolve) => {
            finish = resolve;
            // A timer, not `animationend`, which never fires in a hidden tab and would block the draw.
            timer = deps.setTimeout(settle, SIMPLE_LAND_MS);
          });
        },
        dispose() {
          if (timer !== null) {
            deps.clearTimeout(timer);
          }
          root.remove();
          settle();
        },
      };
    },
  };
}

/** The Simple effect, as registered with the host. */
export const simpleEffect: EffectDefinition = createSimpleEffect();
