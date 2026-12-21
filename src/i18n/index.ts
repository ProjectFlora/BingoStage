/**
 * UI text for `src/host/` and `src/effects/`, in every supported language.
 * No DOM access here. `src/core/` must not import this module: it returns data, and the UI turns
 * that data into text.
 */
import type { Locale } from './locales';
import { en, type Messages } from './messages/en';
import { ja } from './messages/ja';

export { DEFAULT_LOCALE, SUPPORTED_LOCALES, isLocale, resolveLocale, type Locale } from './locales';
export type { Messages } from './messages/en';

// A `Record` over `Locale`: adding a locale without a dictionary is a type error.
const dictionaries: Record<Locale, Messages> = { en, ja };

export function getMessages(locale: Locale): Messages {
  return dictionaries[locale];
}
