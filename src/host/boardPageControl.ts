/**
 * The board page state shared by the operator window and the single-screen mode (#64): the page a
 * paged pool shows, and who decides it.
 *
 * The window that owns the game owns the page. Without a pin, the board follows the latest drawn
 * number: a new draw returns it to that number's page. The Prev/Next buttons pin a page; the pin is
 * lifted when the latest settled number changes — a draw landing (its number becomes the latest),
 * an undo (#33), or a new game. Settings and display-mode changes keep it: during a spin the
 * in-flight draw does not count as latest, so the pin survives the spin and the board moves to the
 * new number's page when the number lands.
 *
 * The control holds no DOM and sends nothing: the operator window sends the effective index to its
 * links, and the single-screen mode renders it into its renderer.
 */
import type { StoredPool } from '../core';
import { countBoardPages, latestBoardPage, needsBoardPaging, pageGridFor } from './numberBoard';

export interface BoardPageControl {
  /**
   * Tracks the settled state: `latest` is the latest settled number (`null` before the first
   * draw). The pin is lifted when it changes; it survives while it stays.
   */
  sync(pool: StoredPool, latest: number | null): void;
  /**
   * The effective absolute page index — the pin, or the page of the latest settled number — clamped
   * to the page range, or `null` when the pool is not paged (or nothing was synced yet).
   */
  page(): number | null;
  /**
   * Pins the page `delta` steps from the effective one, clamped at both ends, and returns it, or
   * `null` when the pool is not paged.
   */
  step(delta: number): number | null;
}

export function createBoardPageControl(): BoardPageControl {
  let pool: StoredPool | null = null;
  let latest: number | null = null;
  let count = 1;
  let latestPage = 0;
  let pin: number | null = null;

  const clamp = (page: number) => Math.min(Math.max(page, 0), count - 1);

  return {
    sync(nextPool, nextLatest) {
      pool = nextPool;
      if (nextLatest !== latest) {
        pin = null;
      }
      latest = nextLatest;
      const grid = pageGridFor(nextPool);
      count = countBoardPages(nextPool, grid);
      latestPage = latestBoardPage(nextPool, grid, nextLatest);
    },
    page() {
      if (pool === null || !needsBoardPaging(pool)) {
        return null;
      }
      return clamp(pin ?? latestPage);
    },
    step(delta) {
      if (pool === null || !needsBoardPaging(pool)) {
        return null;
      }
      pin = clamp((pin ?? latestPage) + delta);
      return pin;
    },
  };
}
