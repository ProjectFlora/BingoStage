/**
 * Places the projection window on the external display (#121), best effort: the browser may not
 * support the Window Management API, the operator may not grant its permission, or the display may
 * be mirrored or missing, and every one of those keeps today's behavior, where the operator moves
 * the window onto the projector by hand.
 *
 * The entry point runs inside the click that opens the projection window, and calls
 * `getScreenDetails` synchronously from that gesture: Chromium asks for the `window-management`
 * permission only with transient activation, and resolves without it once the permission is
 * granted. The placement itself is fire-and-forget and never throws: a denied permission, a closed
 * window, or any other failure leaves the window where the browser put it.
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

/**
 * Moves and resizes `win` to fill the available area of the projection screen. Resolves `true` when
 * the window was placed. Never throws: a missing API, a single or mirrored display, a denied
 * permission, a window that closed while waiting, or any other failure leaves the window where the
 * browser put it, logs, and resolves `false`.
 */
export async function placeOnProjectionScreen(
  win: PlaceableWindow,
  env: ScreenPlacementEnvironment,
): Promise<boolean> {
  if (env.getScreenDetails === undefined || env.isExtended === false) {
    return false;
  }
  try {
    const details = await env.getScreenDetails();
    if (win.closed) {
      return false;
    }
    const target = findProjectionScreen(details);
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

/**
 * Starts the placement when the browser can do it, and does nothing otherwise. Call it inside the
 * gesture that opened the window: `getScreenDetails` is called synchronously here, which is what
 * lets the browser ask for the permission on the first use. The placement runs on its own; nothing
 * comes back to await or handle.
 */
export function placeProjectionWindowOnExternalScreen(
  win: PlaceableWindow,
  env: ScreenPlacementEnvironment,
): void {
  if (env.getScreenDetails === undefined || env.isExtended === false) {
    return;
  }
  void placeOnProjectionScreen(win, env);
}
