/**
 * Host app: operator window, projection window, and single-screen mode.
 * May import from `src/core/`, `src/effects/`, and `src/i18n/`.
 * All user-facing text comes from `src/i18n/`.
 */
import { getMessages, type Locale } from '../i18n';
import { mountProjectionView } from './projectionView';
import { mountStartupFlow } from './startupView';
import { viewFromSearch } from './views';

export function mountHost(root: HTMLElement, locale: Locale): void {
  // Keep `<html lang>` in step with the language this window displays.
  document.documentElement.lang = locale;
  const messages = getMessages(locale);

  switch (viewFromSearch(window.location.search)) {
    case 'projection':
      mountProjectionView(root, messages);
      break;
    case 'preview':
      // The operator screen's preview frame: its parent window drives it.
      mountProjectionView(root, messages, window.parent === window ? null : window.parent);
      break;
    case 'single':
    default:
      // The operator and single-screen views both enter through the startup screen (#27), which
      // unlocks audio and fullscreen on the start gesture and offers the saved game.
      mountStartupFlow(root, messages, locale);
      break;
  }
}
