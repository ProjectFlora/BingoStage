/**
 * Places the projection window on the external display (#121), best effort: the browser may not
 * support the Window Management API, the operator may not grant its permission, or the display may
 * be mirrored or missing, and every one of those keeps today's behavior, where the operator moves
 * the window onto the projector by hand.
 *
 * `startProjectionPlacement` runs inside the click that opens the projection window, and before
 * `window.open`: Chromium asks for the `window-management` permission only with transient
 * activation, and resolves without it once the permission is granted, but `window.open` consumes
 * that activation (verified in Chrome 159), so a request started after the open would never show
 * the first-use prompt. `getScreenDetails` itself keeps the activation for the pop-up, so the
 * order costs the open nothing. The placement itself is fire-and-forget and never throws: a denied
 * permission, a closed window, or any other failure leaves the window where the browser put it.
 *
 * The Window Management API is not in TypeScript's DOM library yet, so the parts used here are
 * injected and typed the way `fullscreen.ts` types the Fullscreen API. A real `Window` and the
 * resolved `ScreenDetails` fit the shapes below.
 */
import { LOG_PREFIX, type Logger } from './windowMessaging';

/** The parts of an opened `Window` the placement uses. */
export interface PlaceableWindow {
  readonly closed: boolean;
  moveTo(x: number, y: number): void;
  resizeTo(width: number, height: number): void;
}

/** One display, as `ScreenDetailed` describes it. Coordinates are relative to the multi-screen origin. */
export interface ScreenDetailedLike {
  readonly isInternal: boolean;
  readonly availLeft: number;
  readonly availTop: number;
  readonly availWidth: number;
  readonly availHeight: number;
}

/** The resolved `ScreenDetails` the placement reads. `currentScreen` is one of `screens` by reference. */
export interface ScreenDetailsLike {
  readonly screens: readonly ScreenDetailedLike[];
  readonly currentScreen: ScreenDetailedLike;
}

/**
 * The browser services the placement needs. Everything but the logger is optional: a missing piece
 * means the feature is unavailable, and the window stays where the browser put it.
 */
export interface ScreenPlacementEnvironment {
  /** `window.getScreenDetails`, bound to `window`, or `undefined` when the browser lacks it. */
  readonly getScreenDetails?: (() => Promise<ScreenDetailsLike>) | undefined;
  /** `window.screen.isExtended`, or `undefined` when the browser lacks it. */
  readonly isExtended?: boolean | undefined;
  readonly logger: Logger;
}

/**
 * The screen to place the projection window on: the first display that is neither the screen the
 * operator window is on (by reference, as `ScreenDetails.currentScreen` is) nor a built-in panel.
 * Mirrored displays are not in `screens` at all, so a mirrored setup has no candidate. `null` when
 * there is nothing to place on.
 */
export function findProjectionScreen(details: ScreenDetailsLike): ScreenDetailedLike | null {
  return (
    details.screens.find(
      (screen) => screen !== details.currentScreen && screen.isInternal === false,
    ) ?? null
  );
}

/** A started screen-details request, ready to place the projection window on it. */
export interface ProjectionPlacement {
  /**
   * Moves and resizes `win` to fill the available area of the projection screen, once the screen
   * details resolve. Resolves `true` when the window was placed. Never throws: a denied
   * permission, a window that closed, or any other failure leaves the window where the browser put
   * it, logs, and resolves `false`.
   */
  place(win: PlaceableWindow): Promise<boolean>;
}

/**
 * Starts the screen-details request. Call it inside the gesture that opens the projection window,
 * and before `window.open`: the open consumes the transient activation Chromium requires to ask
 * for the `window-management` permission, and this call keeps that activation for the pop-up. The
 * `getScreenDetails` call itself is synchronous, so the first-use permission prompt can use the
 * click; the details resolve later, with or without the permission granted.
 *
 * Returns `null` when the browser cannot place the window at all — the API is missing, or the
 * display is single or mirrored — and no request is started.
 */
export function startProjectionPlacement(
  env: ScreenPlacementEnvironment,
): ProjectionPlacement | null {
  if (env.getScreenDetails === undefined || env.isExtended === false) {
    return null;
  }
  let details: Promise<ScreenDetailsLike>;
  try {
    details = env.getScreenDetails();
  } catch (error) {
    env.logger.warn(LOG_PREFIX, 'Could not start the screen-details request:', error);
    return null;
  }
  // A blocked pop-up opens no window, so place() may never run; keep a rejection of the request
  // from surfacing as an unhandled rejection in that case.
  void details.catch(() => {});
  return {
    place(win) {
      return placeOnScreen(win, details, env);
    },
  };
}

/**
 * Moves and resizes `win` to the projection screen once the started request `details` resolves.
 * Resolves `true` when the window was placed. Never throws: a denied permission, a window that
 * closed, no screen to place on, or any other failure leaves the window where the browser put it,
 * logs, and resolves `false`.
 */
async function placeOnScreen(
  win: PlaceableWindow,
  details: Promise<ScreenDetailsLike>,
  env: ScreenPlacementEnvironment,
): Promise<boolean> {
  try {
    const resolved = await details;
    if (win.closed) {
      return false;
    }
    const target = findProjectionScreen(resolved);
    if (target === null) {
      return false;
    }
    win.moveTo(target.availLeft, target.availTop);
    win.resizeTo(target.availWidth, target.availHeight);
    return true;
  } catch (error) {
    env.logger.warn(
      LOG_PREFIX,
      'Could not place the projection window on the external display:',
      error,
    );
    return false;
  }
}
