/**
 * The projection window: the screen the audience sees. It renders only what the operator window
 * sends it and keeps no game state of its own. The number board sits on the right, and takes the
 * whole screen in the `board` display mode. The draw effects come later.
 */
import type { Messages } from '../i18n';
import { boardColorProperties } from './boardColors';
import { boardGridSize, type NumberBoard } from './numberBoard';
import { createProjectionLink } from './projectionLink';
import {
  createProjectionRenderer,
  type ProjectionNumber,
  type ProjectionScreen,
} from './projectionRenderer';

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

export function mountProjectionView(root: HTMLElement, messages: Messages): void {
  document.title = messages.projectionWindowTitle;
  root.classList.add('projection');
  for (const [name, value] of boardColorProperties()) {
    root.style.setProperty(name, value);
  }

  // The current number with its column badge, or the waiting message in its place.
  const badge = element('span', 'projection-badge');
  badge.setAttribute('aria-hidden', 'true');
  const badgeName = element('span', 'visually-hidden');
  const number = element('span', 'projection-number');
  const message = element('p', 'projection-message');
  const current = element('div', 'projection-current', badgeName, badge, number, message);
  current.setAttribute('aria-live', 'polite');

  const status = element('p', 'projection-status');

  const recentHeading = element('h2', 'projection-recent-heading');
  recentHeading.id = 'projection-recent-heading';
  recentHeading.textContent = messages.projectionRecentHeading;
  const recentList = element('ol', 'projection-recent-list');
  const recent = element('section', 'projection-recent', recentHeading, recentList);
  recent.setAttribute('aria-labelledby', recentHeading.id);

  const displayMode = element('p', 'projection-display-mode');

  const main = element('main', 'projection-main', current, status, recent, displayMode);
  // The number board: compact beside the main column, or full screen in the `board` display mode.
  const boardHeading = element('h2', 'visually-hidden');
  boardHeading.id = 'projection-board-heading';
  boardHeading.textContent = messages.boardHeading;
  const boardGrid = element('div', 'projection-board-grid');
  const board = element('section', 'projection-board', boardHeading, boardGrid);
  board.setAttribute('aria-labelledby', boardHeading.id);
  root.replaceChildren(main, board);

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
  new ResizeObserver(fitMain).observe(main);

  const show = (screen: ProjectionScreen) => {
    root.style.setProperty('--digits', `${screen.digits}`);
    const label = screen.current?.label ?? null;
    badge.textContent = label ?? '';
    badge.hidden = label === null;
    // Labels have no length limit, so the stylesheet sizes the badge from its character count.
    current.style.setProperty('--label-chars', `${label === null ? 1 : [...label].length}`);
    badgeName.textContent = label === null ? '' : messages.projectionColumnLabel(label);
    number.textContent = screen.current === null ? '' : `${screen.current.number}`;
    number.hidden = screen.current === null;
    message.textContent = screen.message;
    message.hidden = screen.message === '';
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
      const { compact, full } = boardGridSize(screen.board);
      board.dataset.labeled = `${screen.board.labeled}`;
      board.style.setProperty('--board-compact-cols', `${compact.columns}`);
      board.style.setProperty('--board-compact-rows', `${compact.rows}`);
      board.style.setProperty('--board-full-cols', `${full.columns}`);
      board.style.setProperty('--board-full-rows', `${full.rows}`);
      boardGrid.replaceChildren(...renderBoard(screen.board, messages));
    }
    fitMain();
  };

  const renderer = createProjectionRenderer({
    messages,
    show,
    onDisplayMode: (mode) => {
      root.dataset.displayMode = mode;
    },
    settle: (round) => link.settle(round),
  });

  const link = createProjectionLink({
    origin: window.location.origin,
    opener: (window.opener as Window | null) ?? null,
    addMessageListener: (listener) => {
      window.addEventListener('message', listener);
      return () => window.removeEventListener('message', listener);
    },
    logger: console,
    onMessage: (message) => renderer.render(message),
  });

  // Closing or reloading this window: let the operator window know at once. A page restored from
  // the back/forward cache asks for the state again, since it may have missed messages. The
  // operator window settled any effect that was running when this window left, so drop it first.
  window.addEventListener('pagehide', () => link.goodbye());
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) {
      renderer.reconnect();
      link.hello();
    }
  });

  if (link.hasOperator) {
    renderer.showWaiting();
  } else {
    show({
      current: null,
      message: messages.projectionNoOperator,
      status: '',
      recent: [],
      displayMode: '',
      digits: 2,
      board: null,
    });
  }
}
