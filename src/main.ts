import { mountHost } from './host';
import { registerServiceWorker } from './host/serviceWorker';
import { resolveLocale } from './i18n';
import './style.css';

const root = document.querySelector<HTMLElement>('#app');
if (!root) {
  throw new Error('BingoStage: #app element not found');
}

// Follow the browser's language until a saved language setting exists (#28).
const preferred = navigator.languages.length > 0 ? navigator.languages : [navigator.language];
mountHost(root, resolveLocale(preferred));

// Cache the app for offline use (#30). Only the production build emits `sw.js`.
if (import.meta.env.PROD) {
  void registerServiceWorker({
    // Undefined outside a secure context (`https:` or `localhost`), despite the DOM typings.
    container: (navigator.serviceWorker as ServiceWorkerContainer | undefined) ?? undefined,
    scriptUrl: new URL('./sw.js', document.baseURI).href,
    logger: console,
  });
}
