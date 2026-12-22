/**
 * A test double for the effect interface. It renders nothing; it records every lifecycle call and
 * settles when the test says so, so host code that drives effects can be tested without a DOM.
 */
import type {
  EffectContext,
  EffectDefinition,
  EffectInstance,
  EffectResult,
  EffectSounds,
} from './types';

/** One lifecycle call the double received, in order. */
export type TestDoubleCall =
  | { readonly method: 'create'; readonly context: EffectContext }
  | { readonly method: 'start' }
  | { readonly method: 'requestStop'; readonly result: EffectResult }
  | { readonly method: 'dispose' };

export interface TestDoubleEffect {
  readonly definition: EffectDefinition;
  /** Every call received, across all instances, in order. */
  readonly calls: readonly TestDoubleCall[];
  /** The result shown by the latest instance, once it has settled. */
  readonly shown: EffectResult | null;
  /** Whether a stop request is waiting for {@link settle}. */
  readonly stopping: boolean;
  /** Finishes the pending stop: the result is now fully visible. */
  settle(): void;
}

export interface TestDoubleEffectOptions {
  readonly id?: string | undefined;
  readonly sounds?: EffectSounds | undefined;
}

export function createTestDoubleEffect(options: TestDoubleEffectOptions = {}): TestDoubleEffect {
  const calls: TestDoubleCall[] = [];
  let shown: EffectResult | null = null;
  let pending: { result: EffectResult; resolve: () => void } | null = null;

  const definition: EffectDefinition = {
    id: options.id ?? 'test-double',
    rendering: 'dom',
    sounds: options.sounds ?? {},
    create(context): EffectInstance {
      calls.push({ method: 'create', context });
      shown = null;
      return {
        start() {
          calls.push({ method: 'start' });
        },
        requestStop(result) {
          calls.push({ method: 'requestStop', result });
          return new Promise<void>((resolve) => {
            pending = { result, resolve };
            // Reduced motion skips the landing motion: the result shows at once.
            if (context.reducedMotion) {
              double.settle();
            }
          });
        },
        dispose() {
          calls.push({ method: 'dispose' });
          pending = null;
        },
      };
    },
  };

  const double: TestDoubleEffect = {
    definition,
    calls,
    get shown() {
      return shown;
    },
    get stopping() {
      return pending !== null;
    },
    settle() {
      if (pending === null) {
        throw new Error('settle() called without a pending stop request');
      }
      const { result, resolve } = pending;
      pending = null;
      shown = result;
      resolve();
    },
  };
  return double;
}
