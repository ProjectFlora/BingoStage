/**
 * Every user-facing string in the UI. English is the reference dictionary: other locales are typed
 * as `Messages`, so a missing or extra key is a type error.
 * Strings that embed values are functions, so each language controls word order.
 */
export interface Messages {
  appName: string;
  numberRange: (min: number, max: number) => string;
}

export const en: Messages = {
  appName: 'BingoStage',
  numberRange: (min, max) => `Numbers ${min}–${max}`,
};
