/**
 * The board page state shared by the operator window and the single-screen mode (#64): the page a
 * paged pool shows, and who decides it.
 *
 * The window that owns the game owns the page. Without a pin, the board follows the latest drawn
 * number: a new draw returns it to that number's page. The Prev/Next buttons pin a page; the pin is
 * lifted when the latest settled number changes — a draw landing (its number becomes the latest),
 * an undo (#33) — and a new game lifts it through {@link BoardPageControl.newGame}: a new game over
 * an undrawn one keeps the latest `null`, which a sync alone would read as unchanged. Settings and
 * display-mode changes keep it: during a spin the in-flight draw does not count as latest, so the
 * pin survives the spin and the board moves to the new number's page when the number lands. The
 * operator ↔ single-screen handoff carries the control through, so the pin survives the switch too:
 * the same window keeps the same game, and the board must not change page without a draw or a new
 * game.
 *
 * The control holds no DOM and sends nothing: the operator window sends the effective index to its
 * links, and the single-screen mode renders it into its renderer.
 */
import type { BoardTextSize, StoredPool } from '../core';
import { countBoardPages, latestBoardPage, needsBoardPaging, pageGridFor } from './numberBoard';

export interface BoardPageControl {
  /**
   * Tracks the settled state: `latest` is the latest settled number (`null` before the first
   * draw). The pin is lifted when it changes; it survives while it stays. The `size` is the board
   * text size the pages are computed at (#118): a settings change keeps the pin, clamped to the
   * new page range.
   */
  sync(pool: StoredPool, latest: number | null, size: BoardTextSize): void;
  /**
   * Lifts the pin for a new game: the game is replaced, so any pinned page goes and the board
   * follows the new game's settled state — nothing drawn yet, page 0. `sync` cannot lift the pin
   * for a new game that replaces an undrawn one (the settled latest stays `null`, which it reads as
   * unchanged, and a settings change must keep the pin), so the confirmed new-game path calls this.
   */
  newGame(): void;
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
  let size: BoardTextSize = 'standard';
  let latest: number | null = null;
  let count = 1;
  let latestPage = 0;
  let pin: number | null = null;

  const clamp = (page: number) => Math.min(Math.max(page, 0), count - 1);
  /** Whether the synced pool is paged at the synced text size (#118). */
  const paged = () => pool !== null && needsBoardPaging(pool, pageGridFor(pool, size), size);

  return {
    sync(nextPool, nextLatest, nextSize) {
      pool = nextPool;
      size = nextSize;
      if (nextLatest !== latest) {
        pin = null;
      }
      latest = nextLatest;
      const grid = pageGridFor(nextPool, nextSize);
      count = countBoardPages(nextPool, grid, nextSize);
      latestPage = latestBoardPage(nextPool, grid, nextLatest, nextSize);
      // A size change can shrink the page range: keep the stored pin inside the new range, so the
      // first step after the change moves from the page the board shows. `page()` clamps on read,
      // but `step()` steps from the pin itself.
      if (pin !== null) {
        pin = clamp(pin);
      }
    },
    newGame() {
      pin = null;
      latest = null;
      // Nothing is drawn in a new game: the board follows the absent latest, on page 0. The page
      // count stays — a new game keeps the pool — and the next sync recomputes it either way.
      latestPage = 0;
    },
    page() {
      if (!paged()) {
        return null;
      }
      return clamp(pin ?? latestPage);
    },
    step(delta) {
      if (!paged()) {
        return null;
      }
      pin = clamp((pin ?? latestPage) + delta);
      return pin;
    },
  };
}
