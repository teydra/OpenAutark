// The live line while a model only thinks (11.12.2026, Sara's round 2: a German user read "I'm planning to make a Rechnungen
// subfolder …" in the chat header – the model's own reasoning headline, written in English). A thought's headline is the
// model's words in a language nobody chose, so it is shown only to a person who reads English; everyone else gets one neutral
// line in their own language ("Denkt nach"). The tool steps and the agent's own sentences are unchanged.
// Owns: these words and that rule. Never: reads settings (the caller gives profile.language) or a run.

import { welcomeLanguage, type WelcomeLanguage } from './welcome-languages.ts';

const THINKING: Readonly<Record<WelcomeLanguage, string>> = { en: 'Thinking', de: 'Denkt nach', fr: 'Réfléchit', es: 'Pensando' };

/** Whether the person reads English (settings.json profile.language: none, "en", "en-US"): only then a thought's headline is shown as it is. */
export function readsEnglish(code: string | undefined): boolean {
  const base = (code ?? '').trim().toLowerCase().split(/[-_]/)[0];
  return base === '' || base === 'en';
}

/** The neutral line for a thought in the person's language (a language without words here: English). */
export const thinkingWords = (code: string | undefined): string => THINKING[welcomeLanguage(code)];
