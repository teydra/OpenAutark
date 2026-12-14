// Owns: Team language choices and guarded changes to ai.language. Never: writes settings directly.

import { aiOf, type Settings, type TeamLanguage } from '../../shared/model/system.ts';

const LANGUAGES: Array<{ value: TeamLanguage; label: string }> = [
  { value: 'same', label: 'Same as with you' },
  { value: 'english', label: 'English inside the team' },
];

export function teamLanguageControl(settings: Pick<Settings, 'ai'>, locked: boolean, save: (patch: { ai: { language: TeamLanguage } }) => void) {
  const { language } = aiOf(settings);
  return {
    value: language,
    options: LANGUAGES,
    disabled: locked,
    onChange(value: TeamLanguage) {
      if (!locked && value !== language) save({ ai: { language: value } });
    },
  };
}
