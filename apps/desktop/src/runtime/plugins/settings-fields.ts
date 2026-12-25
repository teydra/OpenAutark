// What a plugin asks the person for: "settings" in its plugin.json, one line per field.
//   "town": "string: your town"        a text, and the words the form shows
//   "token": "key?: from your account" a key, kept in the secrets catalog; with ? the plugin can live without it
//   "unit": ["C", "F"]                 a choice
//   "days": { "type": "integer", "default": 3, "description": "how far ahead" }   the long form
// A field that cannot be read becomes a note for the author, which says what to write; the others still work.
// A note names the field and never quotes what stands there: an author may have written a key into it.
// Owns: reading the fields, checking one value against its field, and the words for both. Never: keeps a value
// (settings.ts), or repeats one in a note or an error.

import type { PluginFieldType, PluginValue } from '../../shared/api/methods-plugin-settings.ts';
import { cleanText } from '../../shared/text/clean.ts';

export interface SettingsField {
  name: string;
  type: PluginFieldType;
  /** The author's words, or the name when there are none. */
  label: string;
  optional: boolean;
  choices?: PluginValue[];
  /** The author's value for as long as the person gave none. Never there for a key. */
  default?: PluginValue;
}

export const MAX_FIELDS = 20;
export const MAX_TEXT = 4000;
/** Of a key, in bytes. */
export const MAX_KEY_BYTES = 16 * 1024;
const MAX_LABEL = 200;
const MAX_CHOICES = 100;
const MAX_CHOICE = 200;

const NAME = /^[A-Za-z][A-Za-z0-9_]{0,39}$/;
const TYPES: ReadonlySet<string> = new Set(['string', 'number', 'integer', 'boolean', 'key']);
const SHORT = /^\s*([A-Za-z]+)\s*(\?)?\s*(?::\s*([\s\S]+))?$/;
const LONG_KEYS: ReadonlySet<string> = new Set(['type', 'choices', 'default', 'description', 'optional']);
const HOW = 'Write "string", "number", "integer", "boolean" or "key", with ? behind it when the plugin can live without it and your words after a colon ("string: your town"), or a list to choose from (["C", "F"]).';

/** Any way to write a handle of the secrets catalog. */
export const HANDLE_IN = /secret:\/\//i;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const oneLine = (text: string, max: number): string => {
  const one = cleanText(text).replace(/[\u0000-\u001f\u007f\s]+/g, ' ').trim();
  return one.length > max ? `${one.slice(0, max - 1).replace(/[\ud800-\udbff]$/, '')}…` : one;
};

/** The fields of `settings` in plugin.json, in the author's order, and what the author should know. */
export function readSettings(source: unknown): { fields: SettingsField[]; notes: string[] } {
  const fields: SettingsField[] = [];
  const notes: string[] = [];
  if (source === undefined || source === null) return { fields, notes };
  if (!isRecord(source)) {
    notes.push('plugin.json: "settings" has to name its fields, for example { "town": "string: your town" }.');
    return { fields, notes };
  }
  for (const [name, spec] of Object.entries(source)) {
    if (!NAME.test(name)) {
      notes.push(`plugin.json: the setting "${oneLine(name, 60)}" needs another name: up to 40 letters, digits and _, starting with a letter.`);
      continue;
    }
    if (fields.length === MAX_FIELDS) {
      notes.push(`plugin.json: "settings" can have ${MAX_FIELDS} fields. Those from "${name}" on are left out.`);
      break;
    }
    const field = readField(name, spec, (text) => notes.push(`plugin.json: the setting "${name}" ${text}`));
    if (field) fields.push(field);
  }
  return { fields, notes };
}

function readField(name: string, spec: unknown, note: (text: string) => void): SettingsField | undefined {
  if (Array.isArray(spec)) {
    const choices = readChoices(spec, note);
    return choices && { name, type: 'choice', label: labelOf(name, undefined), optional: false, choices };
  }
  if (typeof spec === 'string') return readShort(name, spec, note);
  if (!isRecord(spec)) { note(`cannot be read. ${HOW}`); return undefined; }

  const own = (key: string): unknown => (Object.hasOwn(spec, key) ? spec[key] : undefined);
  const chosen = own('choices');
  let field: SettingsField | undefined;
  if (chosen !== undefined) {
    const choices = Array.isArray(chosen) ? readChoices(chosen, note) : void note('has "choices" that are no list. Write for example ["C", "F"].');
    field = choices && { name, type: 'choice', label: labelOf(name, undefined), optional: false, choices };
  } else if (typeof own('type') === 'string') field = readShort(name, own('type') as string, note);
  else note(`needs a "type" or "choices". ${HOW}`);
  if (!field) return undefined;

  const unknown = Object.keys(spec).filter((key) => !LONG_KEYS.has(key));
  if (unknown.length) note(`has a word that means nothing here: "${oneLine(unknown[0], 40)}". It can have "type" or "choices", "default", "description" and "optional".`);
  const description = own('description');
  if (typeof description === 'string') field.label = labelOf(name, description);
  else if (description !== undefined && description !== null) note('has a "description" that is no text. Write it in quotes.');
  const optional = own('optional');
  if (typeof optional === 'boolean') field.optional = optional;
  else if (optional !== undefined && optional !== null) note('has an "optional" that is not true or false. Write it without quotes.');
  const preset = own('default');
  if (preset !== undefined && preset !== null) {
    if (field.type === 'key') note('is a key and cannot have a "default": everybody who gets the plugin could read it. Take it out; the person gives the key.');
    else if (!fits(field, preset)) note(`has a "default" that does not fit. It takes ${takes(field)}.`);
    else field.default = preset as PluginValue;
  }
  return field;
}

function readShort(name: string, spec: string, note: (text: string) => void): SettingsField | undefined {
  const [, word = '', optional, about] = SHORT.exec(spec) ?? [];
  const type = word.toLowerCase();
  if (!TYPES.has(type)) { note(`cannot be read. ${HOW}`); return undefined; }
  return { name, type: type as PluginFieldType, label: labelOf(name, about), optional: !!optional };
}

function readChoices(list: readonly unknown[], note: (text: string) => void): PluginValue[] | undefined {
  const good = list.every((one) => (typeof one === 'string' ? one.trim() !== '' && one.length <= MAX_CHOICE && !HANDLE_IN.test(one) : typeof one === 'number' && Number.isFinite(one)));
  if (good && list.length > 0 && list.length <= MAX_CHOICES) return [...new Set(list as PluginValue[])];
  note(`has a list that cannot be chosen from. It takes 1 to ${MAX_CHOICES} words or numbers, each up to ${MAX_CHOICE} characters, for example ["C", "F"].`);
  return undefined;
}

const labelOf = (name: string, words: string | undefined): string => oneLine(words ?? '', MAX_LABEL) || name.replace(/_+/g, ' ').trim();

/** Whether a plain value may stand in this field now. A key never does: it stands in the secrets catalog. */
export function fits(field: SettingsField, value: unknown): value is PluginValue {
  switch (field.type) {
    case 'string': return typeof value === 'string' && value.trim() !== '' && value.length <= MAX_TEXT && !HANDLE_IN.test(value);
    case 'number': return typeof value === 'number' && Number.isFinite(value);
    case 'integer': return Number.isSafeInteger(value);
    case 'boolean': return typeof value === 'boolean';
    case 'choice': return field.choices!.includes(value as PluginValue);
    case 'key': return false;
  }
}

/** What to give, as the end of a sentence. */
export function takes(field: SettingsField): string {
  switch (field.type) {
    case 'string': return `a text of up to ${MAX_TEXT} characters, and no key from the secrets catalog`;
    case 'number': return 'a number, without quotes';
    case 'integer': return 'a whole number, without quotes';
    case 'boolean': return 'true or false, without quotes';
    case 'choice': return `one of ${field.choices!.slice(0, 12).map((one) => oneLine(JSON.stringify(one), 60)).join(', ')}${field.choices!.length > 12 ? ' …' : ''}`;
    case 'key': return `a key of up to ${MAX_KEY_BYTES / 1024} KB, or secret:// with the id of one API key, token or password in the secrets catalog`;
  }
}

/** The words for a field in "Needs: …": a key's label often says only where it comes from. */
export function needOf(field: SettingsField): string {
  if (field.type !== 'key' || /key|token|password|secret|passphrase|credential|schlüssel|passwort|kennwort/i.test(field.label)) return field.label;
  return /^(from|for|of|to|at|in|on|with)\b/i.test(field.label) ? `a key ${field.label}` : `${field.label} (a key)`;
}
