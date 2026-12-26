import { describe, expect, it, vi } from 'vitest';
import { createGameState } from '../core';
import { createOperatorLink, type OperatorLink, type ProjectionWindowHandle } from './operatorLink';
import { openProjectionWindow } from './operatorView';

class FakeWindow implements ProjectionWindowHandle {
  closed = false;
  readonly focus = vi.fn();
  postMessage(): void {}
}

/** A real link over fake browser services, like the ones in `operatorLink.test.ts`. */
function linkWith(openWindow: () => ProjectionWindowHandle | null): OperatorLink {
  return createOperatorLink({
    origin: 'https://example.test',
    projectionUrl: '?view=projection',
    openWindow,
    addMessageListener: () => () => {},
    getState: () => createGameState(),
    logger: { warn: vi.fn() },
    setInterval: () => 1,
    clearInterval: () => {},
  });
}

/** The notice element the helper toggles: `hidden` starts as the markup leaves it. */
function fakeNotice(): HTMLElement {
  return { hidden: true } as HTMLElement;
}

describe('openProjectionWindow', () => {
  it('opens the projection window and keeps the notice hidden', () => {
    const opened = new FakeWindow();
    const openWindow = vi.fn(() => opened);
    const notice = fakeNotice();
    openProjectionWindow(linkWith(openWindow), notice);
    expect(openWindow).toHaveBeenCalledOnce();
    expect(notice.hidden).toBe(true);
  });

  it('focuses the open window instead of opening another, and keeps the notice hidden', () => {
    const opened = new FakeWindow();
    const openWindow = vi.fn(() => opened);
    const link = linkWith(openWindow);
    link.open();
    const notice = fakeNotice();
    openProjectionWindow(link, notice);
    expect(openWindow).toHaveBeenCalledOnce();
    expect(opened.focus).toHaveBeenCalledOnce();
    expect(notice.hidden).toBe(true);
  });

  it('shows the notice when the browser blocked the pop-up', () => {
    const notice = fakeNotice();
    openProjectionWindow(
      linkWith(() => null),
      notice,
    );
    expect(notice.hidden).toBe(false);
  });
});
