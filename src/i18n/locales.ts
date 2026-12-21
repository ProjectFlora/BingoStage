/** Languages the UI is available in. Add a locale here and a dictionary in `messages/`. */
export const SUPPORTED_LOCALES = ['en', 'ja'] as const;

export type Locale = (typeof SUPPORTED_LOCALES)[number];

/** Used when none of the preferred languages is supported. */
export const DEFAULT_LOCALE: Locale = 'en';

export function isLocale(value: string): value is Locale {
  return (SUPPORTED_LOCALES as readonly string[]).includes(value);
}

/**
 * Picks the first supported locale from a list of BCP 47 language tags in order of preference,
 * such as `navigator.languages`. Only the primary language subtag is compared, case-insensitively,
 * so `ja-JP` selects `ja`.
 */
export function resolveLocale(preferred: readonly string[]): Locale {
  for (const tag of preferred) {
    const language = tag.split('-')[0]?.toLowerCase() ?? '';
    if (isLocale(language)) {
      return language;
    }
  }
  return DEFAULT_LOCALE;
}
