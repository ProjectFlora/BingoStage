/**
 * Host app: operator window, projection window, and single-screen mode.
 * May import from `src/core/`, `src/effects/`, and `src/i18n/`.
 * All user-facing text comes from `src/i18n/`.
 */
import { getMessages, type Locale } from '../i18n';
import { mountOperatorView } from './operatorView';
import { mountProjectionView } from './projectionView';
import { viewFromSearch } from './views';

export function mountHost(root: HTMLElement, locale: Locale): void {
  // Keep `<html lang>` in step with the language this window displays.
  document.documentElement.lang = locale;
  const messages = getMessages(locale);

  if (viewFromSearch(window.location.search) === 'projection') {
    mountProjectionView(root, messages);
  } else {
    mountOperatorView(root, messages);
  }
}
