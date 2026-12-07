// The UI's language (Vera's review 08.12.2026, point 4: no third language key): the person's own language,
// profile.language – set in setup step 2 and in Settings › General –, read reactively, so a change shows at once;
// with none saved yet the system's (navigator.language). German or English today; any other language shows English.
// t('area.key', { name }) returns the words of ui-words.ts with {name}-style places filled.
// Redesign PR 3 ships the full version of this file with the same t() signature; this one (PR 5) carries only what the
// chat's file card, send state and composer need – on merge PR 3's file wins and these keys join its table.
// Owns: picking the language and filling places. Never: the words themselves (ui-words.ts).

import { settings } from './store.ts';
import { UI_WORDS, type TextKey } from './ui-words.ts';

export type UiLanguage = 'en' | 'de';

/** 'de' for any German tag ("de", "de-AT"), else 'en'. */
export function languageOf(tag: string | undefined | null): UiLanguage {
  return /^de\b/i.test(tag?.trim() ?? '') ? 'de' : 'en';
}

/** The UI's language now: profile.language, else the system's. */
export function uiLanguage(): UiLanguage {
  const saved = settings.value?.profile?.language;
  return languageOf(saved || (typeof navigator === 'undefined' ? undefined : navigator.language));
}

/** The words for `key` in the UI's language (or `language`), places like {name} filled from `params`. */
export function t(key: TextKey, params?: Readonly<Record<string, string | number>>, language: UiLanguage = uiLanguage()): string {
  const text: string = UI_WORDS[key][language];
  return params ? text.replace(/\{(\w+)\}/g, (whole, name: string) => (name in params ? String(params[name]) : whole)) : text;
}
