// The languages the first chat's greeting is written in (resources/prompts/onboarding.md has one section each). One list
// for both sides: the first run's language choice offers exactly these (ui/onboarding/AboutCard.tsx, Vera 07.12.2026)
// and the runtime renders the matching section (runtime/onboarding/brief.ts).
// Owns: the list, each language's own name and the code → section mapping. Never: reads or writes settings.

/** The languages the shipped greeting is written in; any other profile language gets English. */
export const WELCOME_LANGUAGES = ['de', 'fr', 'es', 'en'] as const;
export type WelcomeLanguage = (typeof WELCOME_LANGUAGES)[number];

/** Each language in its own words, in the order the choice shows them. */
export const WELCOME_LANGUAGE_NAMES: Readonly<Record<WelcomeLanguage, string>> = { en: 'English', de: 'Deutsch', fr: 'Français', es: 'Español' };

/** The shipped language section for a profile language ('de-AT' → 'de'; anything unknown → 'en'). */
export function welcomeLanguage(code: string | undefined): WelcomeLanguage {
  const base = (code ?? '').trim().toLowerCase().split(/[-_]/)[0];
  return (WELCOME_LANGUAGES as readonly string[]).includes(base) ? base as WelcomeLanguage : 'en';
}
