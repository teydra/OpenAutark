// settings.json's Models section (key "routing"): the check of its values after a merge (runtime/settings/validate.ts).
// A use is "auto", a model id "<connection or provider>:<model>" (a bare model name from an older client is accepted too),
// for Work also a plan's provider id, for the media uses and embeddings also "off", for tts, speech, embeddings and voice
// also "local", for images also "codex".
// 22.12.2026 (2.1.100, Stanislaus: "… sonst durch Custom Texte"): `notes` holds the person's own text per model, by the name or id
// models.list shows; agents read it in place of our note.
// Owns: these rules and whose note a model gets. Never: checks that a chosen model is connected (an unavailable choice falls back at routing
// time, models/functions.ts and routing/router.ts) or writes settings.

import type { ModelInfo } from '../../shared/model/providers.ts';
import type { RoutingSettings } from '../../shared/model/system.ts';
import { MODEL_USES, OFFABLE_USES, USE_AUTO, USE_OFF } from '../../shared/model/models-uses.ts';

type Bad = (path: string, expected: string) => never;

const COST_MODES: readonly string[] = ['economy', 'balanced', 'best'];
/** A model id, a plan's provider id or "auto"/"off": no white space or control characters. */
const VALUE = /^[^\s\u0000-\u001f]{1,200}$/;

/** routing.notes: every agent reads the text of a model in its table in every turn, so it stays a line. */
export const MODEL_NOTES_MAX = 50;
export const MODEL_NOTE_CHARS = 200;
const NOTE_TEXT = /^[^\u0000-\u001f]*\S[^\u0000-\u001f]*$/;

/** The person's own text for the first of `models` (routes of one model) that has one, by name or id; letter case does not count. */
export function personNote(notes: RoutingSettings['notes'], ...models: ReadonlyArray<Pick<ModelInfo, 'id' | 'model' | 'name'>>): string | undefined {
  if (!notes) return undefined;
  const texts = new Map(Object.entries(notes).map(([name, text]) => [name.trim().toLowerCase(), text.trim()]));
  for (const model of models) {
    const text = [model.id, model.model, model.name].map((name) => texts.get(name.toLowerCase())).find(Boolean);
    if (text) return text;
  }
  return undefined;
}

/** Checks the Models section of a complete Settings object. */
export function validateRouting(routing: RoutingSettings, bad: Bad): void {
  if (!COST_MODES.includes(routing.costMode)) bad('routing.costMode', COST_MODES.join(' | '));
  if (typeof routing.allowPaidFallback !== 'boolean') bad('routing.allowPaidFallback', 'true or false');
  if (routing.notes !== undefined) {
    const notes: unknown = routing.notes;
    const expected = `{ "<model name or id>": "<text up to ${MODEL_NOTE_CHARS} characters, one line>" }, up to ${MODEL_NOTES_MAX} models`;
    if (typeof notes !== 'object' || notes === null || Array.isArray(notes) || Object.keys(notes).length > MODEL_NOTES_MAX) bad('routing.notes', expected);
    for (const [name, text] of Object.entries(notes as object)) {
      if (!name.trim() || name.length > 200 || typeof text !== 'string' || text.length > MODEL_NOTE_CHARS || !NOTE_TEXT.test(text)) bad('routing.notes', expected);
    }
  }
  for (const use of MODEL_USES) {
    const value: unknown = routing[use];
    const expected = `"${USE_AUTO}"${OFFABLE_USES.has(use) ? `, "${USE_OFF}"` : ''} or a model "<connection>:<model>"`;
    if (typeof value !== 'string' || !VALUE.test(value)) bad(`routing.${use}`, expected);
    if (value === USE_OFF && !OFFABLE_USES.has(use)) bad(`routing.${use}`, expected);
  }
}
