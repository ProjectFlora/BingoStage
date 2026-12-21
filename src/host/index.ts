/**
 * Host app: operator window, projection window, and single-screen mode.
 * May import from `src/core/`, `src/effects/`, and `src/i18n/`.
 * All user-facing text comes from `src/i18n/`.
 */
import { BINGO_MAX_NUMBER, BINGO_MIN_NUMBER } from '../core';
import { getMessages, type Locale } from '../i18n';

export function mountHost(root: HTMLElement, locale: Locale): void {
  // Keep `<html lang>` in step with the language this window displays.
  document.documentElement.lang = locale;
  const messages = getMessages(locale);

  const heading = document.createElement('h1');
  heading.textContent = messages.appName;

  const note = document.createElement('p');
  note.textContent = messages.numberRange(BINGO_MIN_NUMBER, BINGO_MAX_NUMBER);

  root.replaceChildren(heading, note);
}
