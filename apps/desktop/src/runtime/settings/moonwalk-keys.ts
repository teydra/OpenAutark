// settings.json section `moonwalk` (shared/model/moonwalk.ts MoonwalkSettings): how Moonwalk works for a person. The section is
// optional: absent, or any key absent, reads as the default. An agent's jobs carry their own pace and limits.
// Owns: these key definitions and their checks. Never: runs a job (runtime/browser/moon-person.ts).

import { MOONWALK_INSTRUCTIONS_MAX, MOONWALK_MINUTES, MOONWALK_MODELS, MOONWALK_SPEEDS, type MoonwalkSettings } from '../../shared/model/moonwalk.ts';
import type { SectionDef } from './schema.ts';

const { min, max } = MOONWALK_MINUTES;

/** The section as settings.json and settings.schema.json show it. */
export const MOONWALK_SECTION: SectionDef = {
  key: 'moonwalk', title: 'Moonwalk – you say what to do on a page, it reads, clicks and types (Settings › Models)', optional: true, keys: [
    { key: 'minutes', type: 'integer', min, max, default: MOONWALK_MINUTES.default,
      about: 'How many minutes one job of the person may take; then it stops and says how far it got' },
    { key: 'speed', type: 'string', options: [...MOONWALK_SPEEDS], default: 'balanced',
      about: 'How fast it acts; deliberate moves the pointer and types at a person\'s pace, so that one can follow it' },
    { key: 'slow', type: 'boolean', options: [true, false], default: false,
      about: 'Older than speed: true reads as deliberate while speed is not set' },
    { key: 'instructions', type: 'string', default: '',
      about: `What it should know or keep to in every job of the person (up to ${MOONWALK_INSTRUCTIONS_MAX} characters)` },
    { key: 'pointer', type: 'string', options: ['own', 'mine'], default: 'own',
      about: 'own leaves the person\'s pointer where it is, wherever the action allows that; mine moves it' },
    { key: 'panel', type: 'string', options: ['left', 'center', 'right'], default: 'center',
      about: 'Where its panel opens at the top of the PC\'s screen' },
    { key: 'model', type: 'string', options: [...MOONWALK_MODELS], default: 'auto',
      about: 'Which model presses; auto takes the quickest that costs least, the others cost more per hour and go first while an account can run them' },
  ],
};

/** Checks the section (each key optional); `bad` throws validate.ts's error. */
export function validateMoonwalk(moonwalk: MoonwalkSettings, bad: (path: string, expected: string) => never): void {
  if (typeof moonwalk !== 'object' || moonwalk === null || Array.isArray(moonwalk)) bad('moonwalk', 'an object');
  const { minutes, slow, speed, instructions, pointer, panel, model } = moonwalk as Record<string, unknown>;
  if (minutes !== undefined && (!Number.isInteger(minutes) || (minutes as number) < min || (minutes as number) > max)) bad('moonwalk.minutes', `an integer ${min}..${max}`);
  if (slow !== undefined && typeof slow !== 'boolean') bad('moonwalk.slow', 'true or false');
  if (speed !== undefined && !(MOONWALK_SPEEDS as readonly unknown[]).includes(speed)) bad('moonwalk.speed', MOONWALK_SPEEDS.join(', '));
  if (instructions !== undefined && (typeof instructions !== 'string' || instructions.length > MOONWALK_INSTRUCTIONS_MAX)) bad('moonwalk.instructions', `text of up to ${MOONWALK_INSTRUCTIONS_MAX} characters`);
  if (pointer !== undefined && pointer !== 'own' && pointer !== 'mine') bad('moonwalk.pointer', 'own or mine');
  if (panel !== undefined && panel !== 'left' && panel !== 'center' && panel !== 'right') bad('moonwalk.panel', 'left, center or right');
  if (model !== undefined && !(MOONWALK_MODELS as readonly unknown[]).includes(model)) bad('moonwalk.model', MOONWALK_MODELS.join(', '));
}
