/**
 * The projection layout's DOM: the current number with its column badge (or the draw effect in its
 * place), the status line, the list of recent numbers, and the number board (#12) beside them.
 * Built once by {@link createProjectionDom} and updated with {@link ProjectionDom.show} for every
 * screen the renderer produces. The projection window and the single-screen mode both use it; the game state
 * and the messages that drive the renderer live outside this module.
 */
import type { DisplayMode } from '../core';
import type { Messages } from '../i18n';
import { boardGridSize, type NumberBoard } from './numberBoard';
import type { ProjectionNumber, ProjectionScreen, RecapItem } from './projectionRenderer';

function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
  ...children: Node[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  el.className = className;
  el.append(...children);
  return el;
}

/** Writes a number with its column label, as two parts the stylesheet can size apart. */
function numberParts(value: ProjectionNumber, className: string): Node[] {
  const parts: Node[] = [];
  if (value.label !== null) {
    parts.push(element('span', `${className}-label`, document.createTextNode(value.label)));
  }
  parts.push(element('span', `${className}-value`, document.createTextNode(`${value.number}`)));
  return parts;
}

/** The size of a box, or of the content it holds, in CSS pixels. */
export interface Size {
  readonly width: number;
  readonly height: number;
}

/**
 * The next scale for content that must fit its box: `null` when `content` already fits at `fit`,
 * otherwise a smaller scale. It undershoots a little, because wrapping makes the content shrink
 * less than in proportion.
 */
export function nextFit(fit: number, box: Size, content: Size): number | null {
  const ratio = Math.min(box.width / content.width, box.height / content.height);
  return ratio >= 1 ? null : fit * ratio * 0.97;
}

/** Steps of `nextFit` before giving up; wrapping can need more than one. */
const MAX_FIT_STEPS = 6;

/**
 * How far the recap list scrolls at speed 1, in item rows per second (#117): one row every two
 * seconds, so a number rests in the read band long enough to read aloud. The speed multiplier scales
 * it.
 */
const RECAP_ROWS_PER_SECOND = 0.5;

/**
 * The most rows one recap frame may advance (#117 review). A main-thread stall delays the
 * `requestAnimationFrame` callback, and the next callback's interval then covers the whole stall:
 * without a bound, one callback would carry several numbers past the read band without marking or
 * announcing them. One row crosses at most one boundary, and no ordinary frame at any allowed speed
 * comes near it (at speed 8 a frame would have to take a quarter of a second).
 */
const RECAP_MAX_ROWS_PER_FRAME = 1;

/** Writes the number board: one group per column, each with its label and its numbers. */
function renderBoard(board: NumberBoard, messages: Messages): Node[] {
  return board.columns.map((column) => {
    const cells = element(
      'ol',
      'projection-board-cells',
      ...column.cells.map((cell) => {
        const li = element(
          'li',
          'projection-board-cell',
          document.createTextNode(`${cell.number}`),
        );
        li.dataset.state = cell.state;
        if (cell.state !== 'not-drawn') {
          li.append(
            element(
              'span',
              'visually-hidden',
              // The space keeps screen readers from running the state into the number.
              document.createTextNode(` ${messages.boardCellState[cell.state]}`),
            ),
          );
        }
        return li;
      }),
    );
    const group = element('div', 'projection-board-column');
    if (column.label !== null) {
      const label = element('h3', 'projection-board-label', document.createTextNode(column.label));
      group.append(label);
    }
    group.append(cells);
    return group;
  });
}

export interface ProjectionDom {
  /** The element the draw effects render into. Shown while the screen has an effect. */
  readonly effectContainer: HTMLElement;
  /** Writes one screen of the projection layout. */
  show(screen: ProjectionScreen): void;
  /**
   * Shows a notice below the layout, in every display mode, and announces it. It stays until the
   * page goes away.
   */
  showNotice(text: string): void;
  /** Marks the root with the display mode, for the stylesheet and tests. */
  setDisplayMode(mode: DisplayMode): void;
  /** Detaches the layout's observers. Call when the view goes away. */
  dispose(): void;
}

export function createProjectionDom(root: HTMLElement, messages: Messages): ProjectionDom {
  // The current number with its column badge, or the waiting message in its place.
  const badge = element('span', 'projection-badge');
  const number = element('span', 'projection-number');
  const message = element('p', 'projection-message');
  const current = element('div', 'projection-current', badge, number, message);
  current.setAttribute('aria-hidden', 'true');
  // Screen readers hear the screen from this one region instead of from `current`, which is hidden
  // while the draw effect is shown in its place, or from the effect. It sits beside the main column
  // and the board, not inside either: the full-screen board hides the main column, and the region
  // must still announce each draw there.
  const announcement = element('p', 'visually-hidden');
  announcement.setAttribute('aria-live', 'polite');

  // The draw effect, shown in place of the current number while the stage holds one.
  const effect = element('div', 'projection-effect');
  effect.hidden = true;
  // The announcement region below tells screen readers what the effect shows, so the effect's own
  // text would only repeat it.
  effect.setAttribute('aria-hidden', 'true');

  const status = element('p', 'projection-status');

  const recentHeading = element('h2', 'projection-recent-heading');
  recentHeading.id = 'projection-recent-heading';
  recentHeading.textContent = messages.projectionRecentHeading;
  const recentList = element('ol', 'projection-recent-list');
  const recent = element('section', 'projection-recent', recentHeading, recentList);
  recent.setAttribute('aria-labelledby', recentHeading.id);

  const displayMode = element('p', 'projection-display-mode');

  const main = element('main', 'projection-main', current, effect, status, recent, displayMode);
  // The number board: compact beside the main column, or full screen in the `board` display mode.
  const boardHeading = element('h2', 'visually-hidden');
  boardHeading.id = 'projection-board-heading';
  boardHeading.textContent = messages.boardHeading;
  // The page indicator of a paged board (#64). The stylesheet reserves a strip for it in the
  // board's padding while it shows, so the overlay never covers a cell.
  const boardPage = element('p', 'projection-board-page');
  boardPage.hidden = true;
  const boardGrid = element('div', 'projection-board-grid');
  const board = element('section', 'projection-board', boardHeading, boardGrid, boardPage);
  board.setAttribute('aria-labelledby', boardHeading.id);
  // A strip of its own below the main column, the board, and the recap, so that it covers none of
  // them (#130). It comes after the recap in the grid: when both show, the recap takes the
  // flexible row and the notice the strip below it. With the notice first, it would take the
  // flexible row and push the recap — whose children are all absolutely positioned, so its row
  // would collapse — into an implicit zero-height row that hides the numbers.
  const notice = element('p', 'projection-notice');
  notice.hidden = true;
  // The scrolling recap (#117): a full-screen list of the drawn numbers, scrolled through a read
  // band at the center. Shown over the rest of the screen while it runs; a draw start ends it.
  const recapHeading = element('h2', 'visually-hidden');
  recapHeading.id = 'projection-recap-heading';
  recapHeading.textContent = messages.recapHeading;
  const recapBand = element('div', 'projection-recap-band');
  recapBand.setAttribute('aria-hidden', 'true');
  const recapList = element('ol', 'projection-recap-list');
  const recapSection = element('section', 'projection-recap', recapHeading, recapBand, recapList);
  recapSection.setAttribute('aria-labelledby', recapHeading.id);
  recapSection.hidden = true;
  root.replaceChildren(announcement, main, board, recapSection, notice);

  // The recap's scroll state (#117). `recapPosition` is the scroll offset in item rows; the item at
  // `floor(recapPosition)` is the one in the read band. The view owns this: the operator window sends
  // commands, and the position is a rendering detail, like the effect's spin.
  let recapItems: readonly RecapItem[] | null = null;
  let recapListItems: HTMLElement[] = [];
  let recapPosition = 0;
  let recapPlaying = false;
  let recapSpeed = 1;
  let recapStepSeq = 0;
  let recapRafId: number | null = null;
  let recapLastTime: number | null = null;
  /** The item whose number the live region last announced, so a number is announced once (#117). */
  let recapAnnounced = -1;
  /**
   * The item that currently holds the active mark, so a frame rewrites only the two items the band
   * moves between and never walks the whole list: the list can hold every number of the largest
   * pools (#117 review). `-1` while no item is marked.
   */
  let recapActiveItem = -1;

  /**
   * Writes the announcement of the item at `index`: its number with its column, in the format of
   * the draw announcements. The live region is the only announcement of the screen, so while the
   * recap shows it carries the number in the read band, not the draw announcement (see `show`).
   */
  const announceRecapItem = (index: number) => {
    const item = recapItems?.[index];
    if (item === undefined) {
      return;
    }
    announcement.textContent =
      item.label === null
        ? `${item.number}`
        : `${messages.projectionColumnLabel(item.label)} ${item.number}`;
  };

  /** Marks the item in the read band and hands the scroll offset to the stylesheet. */
  const applyRecap = () => {
    const count = recapItems?.length ?? 0;
    if (count === 0) {
      return;
    }
    const active = Math.min(Math.max(Math.floor(recapPosition), 0), count - 1);
    // Only the item that just entered the band is marked, and only the one that just left is
    // cleared: walking the whole list every frame would touch every item, which is wasteful when
    // the list holds every number of the largest pools (#117 review).
    if (active !== recapActiveItem) {
      const previous = recapActiveItem >= 0 ? recapListItems[recapActiveItem] : undefined;
      if (previous !== undefined) {
        delete previous.dataset.active;
        previous.removeAttribute('aria-current');
      }
      const next = recapListItems[active];
      if (next !== undefined) {
        next.dataset.active = 'true';
        // The item the number is read from, for a screen reader navigating the list.
        next.setAttribute('aria-current', 'true');
      }
      recapActiveItem = active;
    }
    recapList.style.setProperty('--recap-position', `${recapPosition}`);
    // Announce the number as it changes, and only then: a state sync for another reason, or a
    // frame of the scroll loop, must not repeat the number that stays in the band.
    if (active !== recapAnnounced) {
      recapAnnounced = active;
      announceRecapItem(active);
    }
  };

  const recapFrame = (timestamp: number) => {
    if (recapLastTime === null) {
      recapLastTime = timestamp;
    }
    const dt = (timestamp - recapLastTime) / 1000;
    recapLastTime = timestamp;
    const count = recapItems?.length ?? 0;
    if (recapPlaying && count > 0) {
      // Bound the catch-up: after a stall the interval covers the stalled time, and an unbounded
      // callback would carry several numbers past the band at once, skipping them. The bound keeps
      // playback continuing from where it stopped instead (#117 review).
      const advance = Math.min(recapSpeed * RECAP_ROWS_PER_SECOND * dt, RECAP_MAX_ROWS_PER_FRAME);
      recapPosition += advance;
      // A pass ends once the last number has scrolled through the band; the next pass starts over.
      if (recapPosition >= count) {
        recapPosition %= count;
      }
      applyRecap();
    }
    recapRafId = requestAnimationFrame(recapFrame);
  };

  const startRecapLoop = () => {
    if (recapRafId === null) {
      recapLastTime = null;
      recapRafId = requestAnimationFrame(recapFrame);
    }
  };

  const stopRecapLoop = () => {
    if (recapRafId !== null) {
      cancelAnimationFrame(recapRafId);
      recapRafId = null;
      recapLastTime = null;
    }
  };

  // While the window is hidden or minimized `requestAnimationFrame` is suspended, so the first
  // frame after it returns would carry the whole hidden interval away at once, skipping numbers.
  // Resetting the clock on the visibility change holds the position while the window is away,
  // whether the recap was playing when it left or not (#117 review). The reset in `show` covers
  // the same ground for the pause-to-resume transition.
  const onVisibilityChange = () => {
    recapLastTime = null;
  };
  document.addEventListener('visibilitychange', onVisibilityChange);

  /** Builds the recap list and restarts it at the first number. */
  const buildRecapList = (items: readonly RecapItem[]) => {
    recapListItems = items.map((item) => {
      const li = element('li', 'projection-recap-item', ...numberParts(item, 'projection-recap'));
      // A long column label shrinks to its share of the row from its character count, as the
      // projection badge does, so it never pushes the enlarged number out of the screen.
      li.style.setProperty('--label-chars', `${item.label === null ? 1 : [...item.label].length}`);
      return li;
    });
    recapList.replaceChildren(...recapListItems);
    recapPosition = 0;
    recapAnnounced = -1;
    recapActiveItem = -1;
  };

  // Long column labels can make the content larger than the column. Scale it down until it fits
  // (the stylesheet multiplies every size in the column by --fit) instead of clipping it.
  const fitMain = () => {
    let fit = 1;
    main.style.setProperty('--fit', `${fit}`);
    for (let step = 0; step < MAX_FIT_STEPS; step++) {
      const next = nextFit(
        fit,
        { width: main.clientWidth, height: main.clientHeight },
        { width: main.scrollWidth, height: main.scrollHeight },
      );
      if (next === null) {
        return;
      }
      fit = next;
      main.style.setProperty('--fit', `${fit}`);
    }
  };
  // Scaling never changes the column's own size, so this cannot loop.
  const observer = new ResizeObserver(fitMain);
  observer.observe(main);

  return {
    effectContainer: effect,
    show(screen: ProjectionScreen) {
      effect.hidden = !screen.effect;
      current.hidden = screen.effect;
      root.style.setProperty('--digits', `${screen.digits}`);
      const label = screen.current?.label ?? null;
      badge.textContent = label ?? '';
      badge.hidden = label === null;
      // Labels have no length limit, so the stylesheet sizes the badge from its character count.
      current.style.setProperty('--label-chars', `${label === null ? 1 : [...label].length}`);
      number.textContent = screen.current === null ? '' : `${screen.current.number}`;
      number.hidden = screen.current === null;
      message.textContent = screen.message;
      message.hidden = screen.message === '';
      // Rewriting the same text could make a screen reader announce it again. While the recap
      // shows, the region carries the number in its read band instead (announced by the recap
      // below); the screen's announcement returns when the recap ends.
      if (screen.recap === null && announcement.textContent !== screen.announcement) {
        announcement.textContent = screen.announcement;
      }
      status.textContent = screen.status;
      recent.hidden = screen.recent.length === 0;
      recentList.replaceChildren(
        ...screen.recent.map((item) => {
          const li = element(
            'li',
            'projection-recent-item',
            ...numberParts(item, 'projection-recent'),
          );
          if (item.latest) {
            li.dataset.latest = 'true';
          }
          return li;
        }),
      );
      displayMode.textContent = screen.displayMode;
      board.hidden = screen.board === null;
      if (screen.board !== null) {
        // The compact grid stays the board's own; the full-screen one comes from the screen: the
        // page's grid for a paged pool in the board mode, the whole board's grid otherwise (#64).
        const { compact } = boardGridSize(screen.board);
        board.dataset.labeled = `${screen.board.labeled}`;
        board.style.setProperty('--board-compact-cols', `${compact.columns}`);
        board.style.setProperty('--board-compact-rows', `${compact.rows}`);
        if (screen.boardGrid !== null) {
          board.style.setProperty('--board-full-cols', `${screen.boardGrid.columns}`);
          board.style.setProperty('--board-full-rows', `${screen.boardGrid.rows}`);
        }
        boardGrid.replaceChildren(...renderBoard(screen.board, messages));
      }
      // The page indicator (#64): a paged pool in the board mode has one; the board reserves its
      // strip then (the stylesheet reads the attribute), and never for a single-page board.
      const pageInfo = screen.boardPage;
      boardPage.hidden = pageInfo === null;
      if (pageInfo !== null) {
        boardPage.textContent = messages.boardPageIndicator(pageInfo.index + 1, pageInfo.count);
      }
      if (pageInfo === null) {
        delete board.dataset.paged;
      } else {
        board.dataset.paged = 'true';
      }
      // The scrolling recap (#117): shown over the rest of the screen while it runs. The list is
      // rebuilt, and the scroll restarts, only when its numbers change, so a state sync for another
      // reason keeps the running position. A step moves the centered number while paused.
      const recap = screen.recap;
      if (recap === null) {
        root.dataset.recap = 'false';
        recapSection.hidden = true;
        stopRecapLoop();
        recapItems = null;
        recapListItems = [];
        recapPosition = 0;
        recapPlaying = false;
        recapStepSeq = 0;
        recapAnnounced = -1;
        recapActiveItem = -1;
      } else {
        root.dataset.recap = 'true';
        recapSection.hidden = false;
        if (recap.items !== recapItems) {
          recapItems = recap.items;
          buildRecapList(recap.items);
        }
        // A paused recap holds its position: when playback resumes, the scroll clock restarts with
        // the next frame, so the time spent paused is not counted as scrolling time. While the
        // window is hidden or minimized `requestAnimationFrame` is suspended, and without this
        // reset the first frame after restoring the window would apply the whole elapsed
        // interval at once, skipping numbers (#117 review).
        const wasPlaying = recapPlaying;
        recapPlaying = recap.playing;
        if (!wasPlaying && recapPlaying) {
          recapLastTime = null;
        }
        recapSpeed = recap.speed;
        const step = recap.step;
        if (step !== null && step.seq > recapStepSeq) {
          recapStepSeq = step.seq;
          const count = recap.items.length;
          const current = Math.min(Math.max(Math.floor(recapPosition), 0), count - 1);
          // Land the stepped-to number in the middle of the read band: an item rests centered at
          // the middle of its slot, half a row past the slot's start.
          recapPosition = Math.min(Math.max(current + step.delta, 0), count - 1) + 0.5;
        }
        startRecapLoop();
        applyRecap();
      }
      fitMain();
    },
    showNotice(text: string) {
      notice.textContent = text;
      notice.hidden = false;
      announcement.textContent = text;
    },
    setDisplayMode(mode: DisplayMode) {
      root.dataset.displayMode = mode;
    },
    dispose() {
      observer.disconnect();
      document.removeEventListener('visibilitychange', onVisibilityChange);
      stopRecapLoop();
    },
  };
}
