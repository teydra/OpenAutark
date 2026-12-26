// settings.json section `moonwalk` (shared/model/moon-ways.ts MoonwalkSettings), described as schema.ts describes every
// section and checked here. The section is optional: absent, or any key absent, Moonwalk chooses by itself.
// Owns: these key definitions and their checks. Never: reads files, decides which way is used.

import { CLICKING_WAYS, HEARING_WAYS, type MoonwalkSettings } from '../../shared/model/moon-ways.ts';
import type { SectionDef } from './schema.ts';

export const MOONWALK_SECTION: SectionDef = {
  key: 'moonwalk', title: 'Moonwalk – you talk, it clicks and types (Settings › Models)', optional: true, keys: [
    { key: 'hearing', type: 'string', options: HEARING_WAYS, about: 'What turns your voice into text', allowed: 'null = the best one your logins allow' },
    { key: 'clicking', type: 'string', options: CLICKING_WAYS, about: 'Which model clicks for you', allowed: 'null = the best one your logins allow' },
    { key: 'correct', type: 'boolean', options: [true, false], about: 'ChatGPT hears each sentence a second time and corrects it; your voice then also goes to OpenAI', allowed: 'null = only behind Deepgram' },
    { key: 'hintSeen', type: 'boolean', options: [true, false], about: 'The first start has shown the hint about the free credits of a ChatGPT plan' },
  ],
};

/** Checks the section (each key optional); `bad` throws validate.ts's error. */
export function validateMoonwalk(moonwalk: MoonwalkSettings, bad: (path: string, expected: string) => never): void {
  if (typeof moonwalk !== 'object' || moonwalk === null || Array.isArray(moonwalk)) bad('moonwalk', 'an object');
  if (moonwalk.hearing !== undefined && !HEARING_WAYS.includes(moonwalk.hearing)) bad('moonwalk.hearing', HEARING_WAYS.join(' | '));
  if (moonwalk.clicking !== undefined && !CLICKING_WAYS.includes(moonwalk.clicking)) bad('moonwalk.clicking', CLICKING_WAYS.join(' | '));
  for (const key of ['correct', 'hintSeen'] as const) if (moonwalk[key] !== undefined && typeof moonwalk[key] !== 'boolean') bad(`moonwalk.${key}`, 'true or false');
}
