import { describe, expect, it, vi } from 'vitest';
import {
  findProjectionScreen,
  placeOnProjectionScreen,
  placeProjectionWindowOnExternalScreen,
  type ScreenDetailedLike,
  type ScreenDetailsLike,
  type ScreenPlacementEnvironment,
} from './screenPlacement';

function screen(overrides: Partial<ScreenDetailedLike> = {}): ScreenDetailedLike {
  return {
    isInternal: false,
    availLeft: 0,
    availTop: 0,
    availWidth: 1920,
    availHeight: 1080,
    ...overrides,
  };
}

function placeable() {
  return { closed: false, moveTo: vi.fn(), resizeTo: vi.fn() };
}

function env(overrides: Partial<ScreenPlacementEnvironment> = {}): ScreenPlacementEnvironment {
  return { logger: { warn: vi.fn() }, ...overrides };
}

/** Lets the fire-and-forget placement run to completion. */
async function settled(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

describe('findProjectionScreen', () => {
  it('picks the first screen that is not the current one and not built in', () => {
    const laptop = screen({ isInternal: true, availLeft: 0, availWidth: 1440, availHeight: 900 });
    const projector = screen({
      isInternal: false,
      availLeft: 1440,
      availTop: 0,
      availWidth: 1920,
      availHeight: 1080,
    });
    const details: ScreenDetailsLike = { screens: [laptop, projector], currentScreen: laptop };
    expect(findProjectionScreen(details)).toBe(projector);
  });

  it('picks the first of several external screens, in list order', () => {
    const current = screen({ isInternal: true });
    const first = screen({ availLeft: 1440 });
    const second = screen({ availLeft: 3360 });
    const details: ScreenDetailsLike = {
      screens: [current, first, second],
      currentScreen: current,
    };
    expect(findProjectionScreen(details)).toBe(first);
  });

  it('returns null when the operator window is on the only screen', () => {
    const only = screen({ isInternal: true });
    const details: ScreenDetailsLike = { screens: [only], currentScreen: only };
    expect(findProjectionScreen(details)).toBeNull();
  });

  it('returns null when the only other screen is built in', () => {
    const external = screen({ isInternal: false, availLeft: 0 });
    const laptop = screen({ isInternal: true, availLeft: 1920 });
    const details: ScreenDetailsLike = { screens: [external, laptop], currentScreen: external };
    expect(findProjectionScreen(details)).toBeNull();
  });
});

describe('placeOnProjectionScreen', () => {
  it('moves and resizes the window to fill the available area of the projection screen', async () => {
    const win = placeable();
    const laptop = screen({ isInternal: true, availLeft: 0, availWidth: 1440, availHeight: 900 });
    const projector = screen({
      isInternal: false,
      availLeft: 1440,
      availTop: 20,
      availWidth: 1920,
      availHeight: 1080,
    });
    const getScreenDetails = vi.fn(() =>
      Promise.resolve<ScreenDetailsLike>({ screens: [laptop, projector], currentScreen: laptop }),
    );
    const placed = await placeOnProjectionScreen(win, env({ getScreenDetails }));
    expect(placed).toBe(true);
    expect(getScreenDetails).toHaveBeenCalledOnce();
    expect(win.moveTo).toHaveBeenCalledWith(1440, 20);
    expect(win.resizeTo).toHaveBeenCalledWith(1920, 1080);
  });

  it('does nothing when the browser lacks getScreenDetails', async () => {
    const win = placeable();
    const placed = await placeOnProjectionScreen(win, env());
    expect(placed).toBe(false);
    expect(win.moveTo).not.toHaveBeenCalled();
    expect(win.resizeTo).not.toHaveBeenCalled();
  });

  it('does nothing when the display is single or mirrored (isExtended false)', async () => {
    const win = placeable();
    const getScreenDetails = vi.fn(() => Promise.resolve({ screens: [], currentScreen: screen() }));
    const placed = await placeOnProjectionScreen(win, env({ getScreenDetails, isExtended: false }));
    expect(placed).toBe(false);
    expect(getScreenDetails).not.toHaveBeenCalled();
  });

  it('leaves the window alone and logs when the request fails, as a denied permission does', async () => {
    const win = placeable();
    const logger = { warn: vi.fn() };
    const getScreenDetails = vi.fn(() => Promise.reject(new Error('denied')));
    const placed = await placeOnProjectionScreen(
      win,
      env({ getScreenDetails, logger, isExtended: true }),
    );
    expect(placed).toBe(false);
    expect(win.moveTo).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledOnce();
  });

  it('does not touch a window that closed while the request was running', async () => {
    const win = placeable();
    win.closed = true;
    const getScreenDetails = vi.fn(() =>
      Promise.resolve({ screens: [screen()], currentScreen: screen() }),
    );
    const placed = await placeOnProjectionScreen(win, env({ getScreenDetails, isExtended: true }));
    expect(placed).toBe(false);
    expect(win.moveTo).not.toHaveBeenCalled();
  });

  it('does nothing when no screen other than the current one is available', async () => {
    const win = placeable();
    const only = screen({ isInternal: true });
    const getScreenDetails = vi.fn(() =>
      Promise.resolve<ScreenDetailsLike>({ screens: [only], currentScreen: only }),
    );
    const placed = await placeOnProjectionScreen(win, env({ getScreenDetails, isExtended: true }));
    expect(placed).toBe(false);
    expect(win.moveTo).not.toHaveBeenCalled();
    expect(win.resizeTo).not.toHaveBeenCalled();
  });
});

describe('placeProjectionWindowOnExternalScreen', () => {
  it('calls getScreenDetails synchronously, so the permission prompt can use the click', () => {
    const win = placeable();
    const getScreenDetails = vi.fn(() => new Promise<ScreenDetailsLike>(() => {}));
    placeProjectionWindowOnExternalScreen(win, env({ getScreenDetails, isExtended: true }));
    expect(getScreenDetails).toHaveBeenCalledOnce();
    expect(win.moveTo).not.toHaveBeenCalled();
  });

  it('places the window once the screen details arrive', async () => {
    const win = placeable();
    const current = screen({ isInternal: true });
    const projector = screen({
      isInternal: false,
      availLeft: 1440,
      availWidth: 1280,
      availHeight: 720,
    });
    const getScreenDetails = vi.fn(() =>
      Promise.resolve<ScreenDetailsLike>({ screens: [current, projector], currentScreen: current }),
    );
    placeProjectionWindowOnExternalScreen(win, env({ getScreenDetails, isExtended: true }));
    await settled();
    expect(win.moveTo).toHaveBeenCalledWith(1440, 0);
    expect(win.resizeTo).toHaveBeenCalledWith(1280, 720);
  });

  it('does not call getScreenDetails when the browser lacks it', () => {
    const win = placeable();
    placeProjectionWindowOnExternalScreen(win, env({ isExtended: true }));
    expect(win.moveTo).not.toHaveBeenCalled();
  });

  it('does not call getScreenDetails when the display is single or mirrored', () => {
    const win = placeable();
    const getScreenDetails = vi.fn(() => new Promise<ScreenDetailsLike>(() => {}));
    placeProjectionWindowOnExternalScreen(win, env({ getScreenDetails, isExtended: false }));
    expect(getScreenDetails).not.toHaveBeenCalled();
    expect(win.moveTo).not.toHaveBeenCalled();
  });
});
