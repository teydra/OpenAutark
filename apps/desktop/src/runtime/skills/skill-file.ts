// SKILL.md front matter as the skill library reads and writes it: the agentskills.io fields (name,
// description) plus `modes` (top level or under `metadata`) – the modes whose index lists the skill – and `always`
// (name and description in every prompt, for the few skills that must not be missed). B-085: `derived-from` – the public
// library entries a skill was written from ("library:<id>@<rev>"), so knowledge.find with public can name an upstream change.
// Owns: reading those fields and building a SKILL.md text. Never: touches files (skills/service.ts).

import { WorkforceError } from '../../shared/errors.ts';
import { parseYamlSubset, stringList } from './frontmatter.ts';

export const MODE_KEY = /^[a-z0-9][a-z0-9-]{0,63}$/;
const MAX_MODES = 30;

/** Chosen mode keys, trimmed, lowercase, without duplicates; refuses malformed keys. */
export function modeKeys(modes: readonly string[]): string[] {
  const keys = [...new Set(modes.map(mode => mode.trim().toLowerCase()).filter(Boolean))];
  if (keys.length > MAX_MODES) throw new WorkforceError('bad_request', `A skill lists at most ${MAX_MODES} modes.`);
  const bad = keys.find(key => !MODE_KEY.test(key));
  if (bad) throw new WorkforceError('bad_request', `'${bad}' is not a mode key (lowercase letters, digits and hyphens).`);
  return keys;
}

const metadataOf = (data: Record<string, unknown>): Record<string, unknown> =>
  (data.metadata && typeof data.metadata === 'object' ? data.metadata as Record<string, unknown> : {});

/** `modes` at top level or under agentskills `metadata.modes` (the spec keeps extras in metadata). */
export function skillModes(data: Record<string, unknown>): string[] {
  return [...new Set([...stringList(data.modes), ...stringList(metadataOf(data).modes)])];
}

/** `metadata.always: true` (or top level): name and description stand in every prompt this skill's route reaches. */
export function skillAlways(data: Record<string, unknown>): boolean {
  return data.always === true || metadataOf(data).always === true;
}

/** Whitespace folded, control characters dropped (the description is one front matter line). */
export function oneLine(text: string): string {
  return text.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
}

/** `derived-from`: the public entries a skill draws on ("library:<id>@<rev>", older "<source>/<name>@<sha256 prefix>", or what someone wrote by hand). */
export function derivedFromOf(data: Record<string, unknown>): string[] {
  return [...new Set(stringList(data['derived-from']).map(oneLine).filter(Boolean))];
}

/** The key of a derived-from item: "library:<id>" or "<source>/<name>" without the content mark. */
export const derivedKey = (item: string): string => item.replace(/@[0-9a-f]{6,64}$/i, '');

/** `kept` with `added` in: an item of the same source/name is replaced, the order stays. */
export function mergeDerived(kept: readonly string[], added: readonly string[]): string[] {
  const keys = new Set(added.map(derivedKey));
  return [...kept.filter((item) => !keys.has(derivedKey(item))), ...added]; // no cap: a dropped source escapes the update and licence checks
}

/** One front matter level as its entries: a key line with everything indented or listed under it. */
const entries = (yaml: string): string[] => yaml.split(/\n(?=[^\s#-])/).map(entry => entry.trimEnd()).filter(Boolean);
const keyOf = (entry: string): string => /^["']?([^:\n]*?)["']?\s*:/.exec(entry)?.[1] ?? '';

/** The fields of an earlier SKILL.md that skillText does not build itself (licence, version …), as their author wrote them. */
function authorFields(before: string): { top: string[]; meta: string[] } {
  const head = /^\uFEFF?---\n([\s\S]*?)\n---[ \t]*(?:\n|$)/.exec(before.replace(/\r\n/g, '\n'))?.[1] ?? '';
  const top = entries(head).filter(entry => !['name', 'description', 'derived-from', 'modes', 'always', 'metadata'].includes(keyOf(entry)));
  const [first, ...rows] = entries(head).find(entry => keyOf(entry) === 'metadata')?.split('\n') ?? [''];
  const pad = rows.find(row => row.trim())?.search(/\S/) ?? 0;
  const children = first.includes('{') // one-line JSON
    ? Object.entries(metadataOf(parseYamlSubset(first))).map(([key, value]) => `${key}: ${JSON.stringify(value)}`)
    : entries(rows.map(row => row.slice(pad)).join('\n'));
  const meta = children.filter(entry => !['modes', 'always'].includes(keyOf(entry))).flatMap(entry => entry.split('\n').map(row => `  ${row}`));
  return { top, meta };
}

/** SKILL.md text: front matter (name, quoted description, derived-from, metadata: modes, always) + body. `before`: the file being edited. */
export function skillText(name: string, description: string, body: string, modes: readonly string[], always = false, derivedFrom: readonly string[] = [], before = ''): string {
  const author = authorFields(before);
  const head = [`name: ${name}`, `description: ${JSON.stringify(description)}`];
  if (derivedFrom.length) head.push(`derived-from: ${JSON.stringify(derivedFrom)}`);
  head.push(...author.top);
  if (modes.length || always || author.meta.length) head.push('metadata:', ...author.meta);
  if (modes.length) head.push(`  modes: ${JSON.stringify(modes)}`); // quoted: the key 007 is not the number 7
  if (always) head.push('  always: true');
  return `---\n${head.join('\n')}\n---\n\n${body.trim()}\n`;
}
