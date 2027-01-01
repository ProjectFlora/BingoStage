import { describe, expect, it } from 'vitest';
import { createGameState, type StoredPool } from '../core';
import { createBoardPageControl } from './boardPageControl';

const standardPool = createGameState().pool;
/** 1-2,000: 14 pages of 150, the latest 160 lands on page 1. */
const bigPool: StoredPool = { min: 1, max: 2_000, labels: null };
/** 1-150: one 10×15 page at the standard size, two 10×10 pages at the large one (#118). */
const pagePool: StoredPool = { min: 1, max: 150, labels: null };

describe('boardPageControl', () => {
  it('has no page before the first sync, and none for a pool that fits one page', () => {
    const control = createBoardPageControl();
    expect(control.page()).toBeNull();
    control.sync(standardPool, null, 'standard');
    expect(control.page()).toBeNull();
    expect(control.step(-1)).toBeNull();
    expect(control.step(1)).toBeNull();
  });

  it('follows the latest settled number while nothing is pinned', () => {
    const control = createBoardPageControl();
    control.sync(bigPool, null, 'standard');
    expect(control.page()).toBe(0);
    control.sync(bigPool, 150, 'standard');
    expect(control.page()).toBe(0);
    control.sync(bigPool, 151, 'standard');
    expect(control.page()).toBe(1);
  });

  it('keeps the pin while the settled latest stays, and lifts it when it changes', () => {
    const control = createBoardPageControl();
    control.sync(bigPool, 160, 'standard');
    expect(control.page()).toBe(1);
    control.step(1);
    expect(control.page()).toBe(2);

    // A settings change syncs the same settled latest: the pin survives.
    control.sync(bigPool, 160, 'standard');
    expect(control.page()).toBe(2);

    // A draw landing lifts the pin: the board returns to the new latest's page.
    control.sync(bigPool, 1_600, 'standard');
    expect(control.page()).toBe(10);

    // An undo lifts it again, back to the page of the number that is latest now.
    control.step(1);
    expect(control.page()).toBe(11);
    control.sync(bigPool, 1_450, 'standard');
    expect(control.page()).toBe(9);

    // A new game lifts it: page 0 before the first draw.
    control.sync(bigPool, null, 'standard');
    expect(control.page()).toBe(0);
  });

  it('lifts the pin on a new game even when nothing was drawn before it', () => {
    const control = createBoardPageControl();
    control.sync(bigPool, null, 'standard');
    control.step(1);
    expect(control.page()).toBe(1);

    // A new game over an undrawn one keeps the latest `null`, which a sync reads as unchanged (a
    // settings change keeps the pin): the confirmed new-game path lifts it through newGame().
    control.newGame();
    expect(control.page()).toBe(0);

    // It lifts the pin from a drawn game too, and the new game's sync keeps page 0.
    control.sync(bigPool, 1_600, 'standard');
    control.step(1);
    expect(control.page()).toBe(11);
    control.newGame();
    expect(control.page()).toBe(0);
    control.sync(bigPool, null, 'standard');
    expect(control.page()).toBe(0);
  });

  it('steps the pin from the effective page and clamps at both ends', () => {
    const control = createBoardPageControl();
    control.sync(bigPool, null, 'standard');
    // 14 pages (0-13): stepping back at the first page stays there.
    expect(control.step(-1)).toBe(0);
    expect(control.step(-5)).toBe(0);
    // Stepping forward lands on the page after the latest one, and clamps at the last page.
    expect(control.step(1)).toBe(1);
    expect(control.step(100)).toBe(13);
    expect(control.step(1)).toBe(13);
    // A pinned page survives a sync while the latest stays.
    control.sync(bigPool, null, 'standard');
    expect(control.page()).toBe(13);
  });

  it('computes the pages at the synced text size (#118)', () => {
    const control = createBoardPageControl();
    // One page at the standard size: no page at all.
    control.sync(pagePool, null, 'standard');
    expect(control.page()).toBeNull();
    // Two pages at the large size: the board is paged, and follows the latest number.
    control.sync(pagePool, null, 'large');
    expect(control.page()).toBe(0);
    control.sync(pagePool, 100, 'large');
    expect(control.page()).toBe(0);
    control.sync(pagePool, 101, 'large');
    expect(control.page()).toBe(1);
    // The standard 75-ball board pages only at the large size.
    control.sync(standardPool, null, 'standard');
    expect(control.page()).toBeNull();
    control.sync(standardPool, 75, 'large');
    expect(control.page()).toBe(2);
  });

  it('keeps the pin across a size change and clamps it to the new range (#118)', () => {
    const control = createBoardPageControl();
    // A settings change keeps the settled latest, so the pin survives the size change.
    control.sync(bigPool, 1_600, 'standard');
    control.step(1);
    expect(control.page()).toBe(11);
    control.sync(bigPool, 1_600, 'large');
    expect(control.page()).toBe(11);
    // Pinning past the large size's 20 pages, then back to the standard size's 14, clamps the pin.
    control.sync(bigPool, null, 'large');
    expect(control.step(100)).toBe(19);
    control.sync(bigPool, null, 'standard');
    expect(control.page()).toBe(13);
  });

  it('steps from the shown page after a size change clamps the pin (#118)', () => {
    const control = createBoardPageControl();
    // Pin the last of the large size's 20 pages.
    control.sync(bigPool, null, 'large');
    expect(control.step(100)).toBe(19);
    // The standard size's 14 pages clamp the pin to the last page, which the board shows.
    control.sync(bigPool, null, 'standard');
    expect(control.page()).toBe(13);
    // The first step moves from the shown page, not from the out-of-range pin.
    expect(control.step(-1)).toBe(12);
  });
});
