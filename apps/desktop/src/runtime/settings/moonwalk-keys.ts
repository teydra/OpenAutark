// settings.json section `moonwalk` (shared/model/moonwalk.ts MoonwalkSettings): where the panel stands that the person dragged.
// The section is optional. An older file may still hold speed, slow, instructions, pointer or minutes: reading leaves them out.
// Owns: this key definition and its check. Never: runs a job (runtime/browser/moon-person.ts).

import type { MoonwalkSettings } from '../../shared/model/moonwalk.ts';
import type { SectionDef } from './schema.ts';

/** The section as settings.json and settings.schema.json show it. */
export const MOONWALK_SECTION: SectionDef = {
  key: 'moonwalk', title: 'Moonwalk – you say what to do on a page or in a program, it reads, clicks and types', optional: true, keys: [
    { key: 'panel', type: 'string', options: ['left', 'center', 'right'], default: 'center',
      about: 'Where its panel opens at the top of the PC\'s screen; dragging the panel sets it' },
  ],
};

/** Checks the section; `bad` throws validate.ts's error. */
export function validateMoonwalk(moonwalk: MoonwalkSettings, bad: (path: string, expected: string) => never): void {
  if (typeof moonwalk !== 'object' || moonwalk === null || Array.isArray(moonwalk)) bad('moonwalk', 'an object');
  const { panel } = moonwalk as Record<string, unknown>;
  if (panel !== undefined && panel !== 'left' && panel !== 'center' && panel !== 'right') bad('moonwalk.panel', 'left, center or right');
}
