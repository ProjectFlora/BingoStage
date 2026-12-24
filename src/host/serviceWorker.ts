/**
 * Registers the offline service worker (#30).
 *
 * The production build emits `sw.js` next to `index.html` (see `tools/offline/`). Registering it
 * lets a later visit run with no network. A failed registration only costs offline support, so it
 * is logged and the app carries on.
 */
import { LOG_PREFIX, type Logger } from './windowMessaging';

/** The part of `ServiceWorkerContainer` (`navigator.serviceWorker`) this module uses. */
export interface ServiceWorkerContainerLike {
  register(scriptUrl: string): Promise<unknown>;
}

export interface RegisterServiceWorkerOptions {
  /** `navigator.serviceWorker`, which is `undefined` outside a secure context or when disabled. */
  readonly container: ServiceWorkerContainerLike | undefined;
  /** The absolute URL of `sw.js`. Its directory becomes the worker's scope. */
  readonly scriptUrl: string;
  readonly logger: Logger;
}

/** Registers the worker. Resolves once registration settled; never rejects. */
export async function registerServiceWorker({
  container,
  scriptUrl,
  logger,
}: RegisterServiceWorkerOptions): Promise<void> {
  if (container === undefined) {
    logger.warn(LOG_PREFIX, 'Service workers are unavailable here; offline use is disabled.');
    return;
  }
  try {
    await container.register(scriptUrl);
  } catch (error) {
    logger.warn(
      LOG_PREFIX,
      'Could not register the service worker; offline use is disabled.',
      error,
    );
  }
}
