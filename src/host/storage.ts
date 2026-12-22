/**
 * The browser storage for the game store in `src/core/`.
 */
import type { KeyValueStorage } from '../core';

/**
 * Returns the browser's `localStorage`, or `null` if it is not available.
 *
 * Reading `localStorage` itself can throw (for example, a `SecurityError` when site data is
 * blocked), so the lookup is wrapped in try/catch. Calls on the returned storage can still fail;
 * the game store handles that.
 */
export function getBrowserStorage(): KeyValueStorage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}
