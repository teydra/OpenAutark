// settings.json section `moonwalk` (shared/model/moonwalk.ts MoonwalkSettings): how Moonwalk works for a person. The section is
// optional: absent, or any key absent, reads as the default. An agent's jobs carry their own pace and limits.
// Owns: these key definitions and their checks. Never: runs a job (runtime/browser/moon-person.ts).

import { MOONWALK_MINUTES, type MoonwalkSettings } from '../../shared/model/moonwalk.ts';
import type { SectionDef } from './schema.ts';

const { min, max } = MOONWALK_MINUTES;

/** The section as settings.json and settings.schema.json show it. */
export const MOONWALK_SECTION: SectionDef = {
  key: 'moonwalk', title: 'Moonwalk – you say what to do on a page, it reads, clicks and types (Settings › Models)', optional: true, keys: [
    { key: 'minutes', type: 'integer', min, max, default: MOONWALK_MINUTES.default,
      about: 'How many minutes one job of the person may take; then it stops and says how far it got' },
    { key: 'slow', type: 'boolean', options: [true, false], default: false,
      about: 'Moves the pointer and types at a person\'s pace, so that one can follow it; jobs take longer' },
  ],
};

/** Checks the section (each key optional); `bad` throws validate.ts's error. */
export function validateMoonwalk(moonwalk: MoonwalkSettings, bad: (path: string, expected: string) => never): void {
  if (typeof moonwalk !== 'object' || moonwalk === null || Array.isArray(moonwalk)) bad('moonwalk', 'an object');
  const { minutes, slow } = moonwalk as { minutes?: unknown; slow?: unknown };
  if (minutes !== undefined && (!Number.isInteger(minutes) || (minutes as number) < min || (minutes as number) > max)) bad('moonwalk.minutes', `an integer ${min}..${max}`);
  if (slow !== undefined && typeof slow !== 'boolean') bad('moonwalk.slow', 'true or false');
}
