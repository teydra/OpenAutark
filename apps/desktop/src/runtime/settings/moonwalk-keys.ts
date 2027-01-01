// settings.json section `moonwalk` (shared/model/moonwalk.ts MoonwalkSettings): where the panel stands that the person dragged,
// the model they chose in Settings › Models, and whether recordings show the panel. The section is optional. An older file may still hold speed, slow, instructions, pointer
// or minutes: reading leaves them out.
// Owns: these key definitions and their check. Never: runs a job (runtime/browser/moon-person.ts).

import { MOONWALK_MODELS, type MoonwalkSettings } from '../../shared/model/moonwalk.ts';
import type { SectionDef } from './schema.ts';

/** The section as settings.json and settings.schema.json show it. */
export const MOONWALK_SECTION: SectionDef = {
  key: 'moonwalk', title: 'Moonwalk – you say what to do on a page or in a program, it reads, clicks and types', optional: true, keys: [
    { key: 'panel', type: 'string', options: ['left', 'center', 'right'], default: 'center',
      about: 'Where its panel opens at the top of the PC\'s screen; dragging the panel sets it' },
    { key: 'model', type: 'string', options: [...MOONWALK_MODELS], default: 'auto',
      about: 'Which model presses; auto takes the quickest that costs least, the others cost more per hour and go first while an account can run them' },
    { key: 'showInRecordings', type: 'boolean', options: [true, false], default: false,
      about: 'Screenshots and screen recordings show its panel, for example to film how it works; holds from the next time the panel opens' },
  ],
};

/** Checks the section; `bad` throws validate.ts's error. */
export function validateMoonwalk(moonwalk: MoonwalkSettings, bad: (path: string, expected: string) => never): void {
  if (typeof moonwalk !== 'object' || moonwalk === null || Array.isArray(moonwalk)) bad('moonwalk', 'an object');
  const { panel, model, showInRecordings } = moonwalk as Record<string, unknown>;
  if (panel !== undefined && panel !== 'left' && panel !== 'center' && panel !== 'right') bad('moonwalk.panel', 'left, center or right');
  if (model !== undefined && !(MOONWALK_MODELS as readonly unknown[]).includes(model)) bad('moonwalk.model', MOONWALK_MODELS.join(', '));
  if (showInRecordings !== undefined && typeof showInRecordings !== 'boolean') bad('moonwalk.showInRecordings', 'true or false');
}
