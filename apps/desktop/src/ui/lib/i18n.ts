// Renderer wording: the saved profile's language, or English before settings arrive.
// Owns: locale choice, fallback and replacement of named values. Never: writes settings or translates chat content.

import { computed } from '@preact/signals';
import { welcomeLanguage } from '../../shared/text/welcome-languages.ts';
import { settings } from './settings-state.ts';
import { UI_WORDS } from './ui-words.ts';

export type TextKey = keyof typeof UI_WORDS;
export type UiLanguage = 'en' | 'de';
export type TextParams = Readonly<Record<string, string | number>>;
export type TextPair = Readonly<{ en: string; de?: string }>;

export const browserLanguage = (): string | undefined => typeof navigator === 'undefined' ? undefined : navigator.language;
export const uiLanguage = (code: string | undefined): UiLanguage => welcomeLanguage(code) === 'de' ? 'de' : 'en';
export const language = computed(() => uiLanguage(settings.value?.profile.language));

export function translate(pair: TextPair, locale: UiLanguage, params?: TextParams): string {
  const pattern = pair[locale] || pair.en;
  return params ? pattern.replace(/\{(\w+)\}/g, (token, name: string) => Object.hasOwn(params, name) ? String(params[name]) : token) : pattern;
}

export function textIn(locale: UiLanguage, key: TextKey, params?: TextParams): string {
  return translate(UI_WORDS[key], locale, params);
}

/** Call when rendering (not at module load) so a language change redraws the same view in place. */
export function t(key: TextKey, params?: TextParams): string {
  return textIn(language.value, key, params);
}
