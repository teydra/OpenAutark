// The form for a plugin's settings (PluginSettings.tsx), without anything drawn: what a person has typed, what of it is a change
// and what is wrong with it, and the sentences of the form. The runtime checks each value again; this only saves a detour.
// Owns: those rules and words. Never: calls the runtime, or promises more about a key than Autark does.

import type { PluginField, PluginValue } from '../../shared/api/methods-plugin-settings.ts';
import { saysKey } from '../../shared/model/plugin-access.ts';

/** What a person changed and did not save yet: the text of a field, a switch, or a choice as its `choiceKey`. */
export type Draft = string | boolean;
export type Drafts = Record<string, Draft>;

/** By type as well as name: an author who turns a key into a plain field must not make a typed key readable. */
export const draftKey = (field: PluginField): string => `${field.type}:${field.name}`;
/** 1 and "1" are two choices. */
export const choiceKey = (value: PluginValue): string => JSON.stringify(value);

/** The label is the author's words; the first letter is ours. */
const words = (field: PluginField): string => field.label.trim() || field.name;
export function labelOf(field: PluginField): string {
  const text = words(field);
  const label = text[0]!.toUpperCase() + text.slice(1);
  return field.type === 'key' && !saysKey(text) ? `Key: ${text}` : label;
}

export const isMissing = (field: PluginField): boolean => !field.optional && !field.set;

/** What the plugin still waits for, as one sentence; empty when nothing is missing. `instead`: it stands where the dashboard would. */
export function missingLine(title: string, fields: PluginField[], instead: boolean): string {
  const missing = fields.filter(isMissing).map((field) => (field.type === 'key' && !saysKey(words(field)) ? `a key (${words(field)})` : words(field)));
  if (!missing.length) return '';
  return `${instead ? 'It needs this before its dashboard can open' : `${title} needs this before it can work`}: ${missing.join(', ')}`;
}

/** The keys that are taken out here and stay in the catalog, by name; empty when none does. */
export function stays(keys: readonly string[] = []): string {
  if (!keys.length) return '';
  const [stay, them] = keys.length === 1 ? ['stays', 'it'] : ['stay', 'them'];
  return `${keys.join(', ')} ${stay} in Settings › Secrets: something else may still use ${them}.`;
}

/** A number as people type it, with a point or a comma; undefined when it is none. */
function numberOf(text: string): number | undefined {
  if (!/^[+-]?(\d+([.,]\d*)?|[.,]\d+)$/.test(text)) return undefined;
  const number = Number(text.replace(',', '.'));
  return Number.isInteger(number) && !Number.isSafeInteger(number) ? undefined : number;
}

/** What a field shows: the draft, else what is saved. A key shows its draft alone. */
export function shown(field: PluginField, draft: Draft | undefined): Draft {
  if (draft !== undefined) return draft;
  if (field.type === 'boolean') return field.value === true;
  if (field.type === 'key' || field.value === undefined) return '';
  return field.type === 'choice' ? choiceKey(field.value) : String(field.value);
}

/** What saving would do with a field: `value` to send (null takes the saved one out), or what is wrong; neither when nothing changed. */
export function changeOf(field: PluginField, draft: Draft | undefined): { value?: PluginValue | null; problem?: string } {
  const changed = (value: PluginValue) => (field.set && value === field.value ? {} : { value });
  // A switch nobody touched shows "off", so a plugin that waits for it gets just that.
  if (field.type === 'boolean') return draft === undefined && !isMissing(field) ? {} : changed(draft === true);
  if (typeof draft !== 'string') return {};
  const text = draft.trim();
  if (field.type === 'key') return text ? { value: text } : {}; // an empty one is no wish to remove it: that has its own button
  if (!text) return field.set ? { value: null } : {};
  if (field.type === 'choice') {
    const choice = field.choices?.find((one) => choiceKey(one) === draft);
    return choice === undefined ? {} : changed(choice);
  }
  if (field.type === 'string') return changed(text);
  const number = numberOf(text);
  if (number === undefined) return { problem: 'Enter a number' };
  return field.type === 'integer' && !Number.isInteger(number) ? { problem: 'Enter a whole number' } : changed(number);
}

/** Everything saving would send, and whether something must be corrected first. */
export function changesOf(fields: PluginField[], drafts: Drafts): { values: Record<string, PluginValue | null>; wrong: boolean } {
  const values: Record<string, PluginValue | null> = {};
  let wrong = false;
  for (const field of fields) {
    const { value, problem } = changeOf(field, drafts[draftKey(field)]);
    if (problem) wrong = true;
    if (value !== undefined) values[field.name] = value;
  }
  return { values, wrong };
}
