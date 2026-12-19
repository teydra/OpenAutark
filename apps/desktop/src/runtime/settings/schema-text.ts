// The two texts made from the settings' definitions (schema.ts): <data>/settings.json itself (JSON with a comment line
// above every key, like VS Code's settings.json, always written whole with the current values) and
// <data>/settings.schema.json (JSON Schema of the same keys for editors and scripts; settings.json names it in
// "$schema"). Both say whom a key counts for (shared/model/settings-scope.ts), once at the section when all its keys agree.
// Owns: both texts. Never: defines a key, reads or writes files.

import { MODEL_USES } from '../../shared/model/models-uses.ts';
import { KEY_HANDLE, PROVIDER_ID, PROVIDER_PROTOCOLS } from '../../shared/model/provider-entries.ts';
import { KEPT_PER_COMPANY, scopeOf, type Scope } from '../../shared/model/settings-scope.ts';
import type { Settings } from '../../shared/model/system.ts';
import { SECTIONS, SETTINGS_SCHEMA_FILE, defaultOf, isPlain, sectionDef, type KeyDef, type PcDefaults, type Plain, type SectionDef } from './schema.ts';

// ---------------------------------------------------------------- settings.json

const HEADER = [
  '// Autark settings: every setting of the app with its current value.',
  '// Above each key: what it does, the allowed values and the default. Change a value and save; the app applies it',
  '// within a second. An invalid value is not applied (the last good value stays) and a short notice says why.',
  '// null means the default. The app writes this file again after each change, so these lines stay current.',
  '// Each section or key says whom it counts for: what is the person\'s or this PC\'s changes in all companies on this PC.',
];

/** A value on one line ({ "a": 1 }, ["x", "y"]). */
export function oneLine(value: unknown): string {
  if (Array.isArray(value)) return value.length ? `[${value.map(oneLine).join(', ')}]` : '[]';
  if (isPlain(value)) {
    const entries = Object.entries(value).filter(([, item]) => item !== undefined);
    return entries.length ? `{ ${entries.map(([key, item]) => `${JSON.stringify(key)}: ${oneLine(item)}`).join(', ')} }` : '{}';
  }
  return JSON.stringify(value) ?? 'null';
}

/** A value as written after its key: one line when short, else indented JSON. */
function valueText(value: unknown, indent: string): string {
  const line = oneLine(value);
  return line.length <= 100 ? line : JSON.stringify(value, null, 2).replace(/\n/g, `\n${indent}`);
}

const shown = (value: unknown): string => (typeof value === 'string' ? (value === '' ? '""' : value) : oneLine(value));
const capital = (words: string): string => words.charAt(0).toUpperCase() + words.slice(1);

/** The allowed values of `def` in words. */
function allowedText(def: KeyDef): string | undefined {
  if (def.type === 'number' || def.type === 'integer') return `From ${def.min} to ${def.max}${def.allowed ? ` (${def.allowed})` : ''}`;
  if (def.options && def.type === 'array') return `Any of: ${def.options.join(', ')}`;
  if (def.options) return `Options: ${def.options.map(shown).join(' | ')}`;
  return def.allowed ? capital(def.allowed) : undefined;
}

const WHOSE: Readonly<Record<Scope, string>> = {
  company: 'For the whole company',
  user: 'For the person, in all their companies',
  device: 'For this PC, in all companies on it',
  here: 'For this company on this PC only',
};

/** Whom 'section.key' counts for, in words. */
function whose(path: string): string {
  return Object.hasOwn(KEPT_PER_COMPANY, path) ? 'For the person, each company keeps its own' : WHOSE[scopeOf(path)!];
}

/** Whom a section counts for when all its keys agree – said once, at the section; undefined: each key says it. */
function sectionWhose(section: SectionDef): string | undefined {
  const texts = new Set((section.free ? [''] : section.keys.map((def) => def.key)).map((key) => whose(`${section.key}.${key}`)));
  return texts.size === 1 ? [...texts][0] : undefined;
}

/** The comment line of a key: what it does, the allowed values, the default; with its `path`, whom it counts for. */
export function commentOf(def: KeyDef, pc: PcDefaults, path?: string): string {
  const parts = [def.about, allowedText(def)];
  if (!def.keys) {
    const value = defaultOf(def, pc);
    parts.push(`Default: ${value === undefined ? 'null' : shown(value)}${typeof def.default === 'function' ? ' (this PC)' : ''}`);
  }
  if (path) parts.push(whose(path));
  return parts.filter(Boolean).join('. ');
}

interface Member { comments: string[]; key: string; lines: string[] }

/**
 * The members of an object: with `defs`, every defined key in their order with its comment (`asWritten`: only the
 * keys `value` has, as it has them) and then keys no definition knows; without, the value's own keys. `section`: the
 * section whose keys each say whom they count for.
 */
function members(value: unknown, defs: readonly KeyDef[] | undefined, indent: string, pc: PcDefaults, asWritten: boolean, section?: string): Member[] {
  const object = isPlain(value) ? value : {};
  const out: Member[] = [];
  for (const def of defs ?? []) {
    if (asWritten && !(def.key in object)) continue;
    const item = object[def.key];
    const comments = [`${indent}// ${commentOf(def, pc, section && `${section}.${def.key}`)}`];
    if (def.keys && (isPlain(item) || item === undefined)) {
      out.push({ comments, key: def.key, lines: objectLines(item, def.keys, indent, pc, asWritten) });
    } else {
      const shownValue = asWritten ? item : item ?? defaultOf(def, pc) ?? null;
      out.push({ comments, key: def.key, lines: [valueText(shownValue, indent)] });
    }
  }
  for (const [key, item] of Object.entries(object)) {
    if (defs?.some((def) => def.key === key) || item === undefined) continue;
    out.push({ comments: [], key, lines: [valueText(item, indent)] });
  }
  return out;
}

/** `{`, the members (comma-separated, each comment above its key), `}` – the first line follows the key. */
function objectLines(value: unknown, defs: readonly KeyDef[], indent: string, pc: PcDefaults, asWritten: boolean, section?: string): string[] {
  const inner = `${indent}  `;
  const list = members(value, defs, inner, pc, asWritten, section);
  if (!list.length) return ['{}'];
  return ['{', ...joined(list, inner), `${indent}}`];
}

/** The members as lines: comments, `"key": value`, a comma after each but the last. */
function joined(list: readonly Member[], indent: string, gap = false): string[] {
  const lines: string[] = [];
  list.forEach((member, index) => {
    if (gap && index > 0) lines.push('');
    lines.push(...member.comments);
    const [first, ...rest] = member.lines;
    const body = [`${indent}${JSON.stringify(member.key)}: ${first}`, ...rest];
    if (index < list.length - 1) body[body.length - 1] += ',';
    lines.push(...body);
  });
  return lines;
}

/**
 * The text of settings.json: the header, "$schema", then every section with its comment and every key with its
 * comment and current value (a key not set reads null). A section in `rejected` (not applied) is written as it was
 * written, with the reason above it (`why`: section → reason); sections no definition knows follow at the end.
 */
export function settingsText(settings: Settings, pc: PcDefaults, rejected: Plain = {}, why: Readonly<Record<string, string>> = {}): string {
  const top: Member[] = [{ comments: [], key: '$schema', lines: [JSON.stringify(`./${SETTINGS_SCHEMA_FILE}`)] }];
  const reason = (section: string) => `  // Not applied (${why[section] ?? 'an invalid value'}) – the last good values are used until this is fixed.`;
  for (const section of SECTIONS) {
    const written = rejected[section.key];
    const all = sectionWhose(section);
    const comments = [section.title, ...(section.notes ?? []), ...(all ? [all] : [])].map((line) => `  // ${line}`);
    if (written !== undefined) comments.push(reason(section.key));
    const lines = written !== undefined && !isPlain(written)
      ? [valueText(written, '  ')]
      : objectLines(written ?? (settings as unknown as Plain)[section.key], section.keys, '  ', pc, written !== undefined, all ? undefined : section.key);
    top.push({ comments, key: section.key, lines });
  }
  for (const [key, written] of Object.entries(rejected)) {
    if (!sectionDef(key)) top.push({ comments: [reason(key)], key, lines: [valueText(written, '  ')] });
  }
  return [...HEADER, '{', ...joined(top, '  ', true), '}', ''].join('\n');
}

// ---------------------------------------------------------------- settings.schema.json

function keySchema(def: KeyDef, pc: PcDefaults, path?: string): Plain {
  const out: Plain = { description: commentOf(def, pc, path) };
  if (def.keys) return { ...out, type: 'object', properties: propertiesOf(def.keys, pc), additionalProperties: false };
  const value = defaultOf(def, pc);
  const nullable = value === undefined;
  if (def.type === 'array') {
    Object.assign(out, { type: nullable ? ['array', 'null'] : 'array', ...(def.options ? { items: { enum: def.options }, uniqueItems: true } : {}) }); // nullable: security.webDomains
  } else {
    out.type = nullable ? [def.type, 'null'] : def.type;
    if (def.options && def.type !== 'boolean') out.enum = nullable ? [...def.options, null] : def.options;
  }
  if (def.min !== undefined) out.minimum = def.min;
  if (def.max !== undefined) out.maximum = def.max;
  if (def.maxLength !== undefined) out.maxLength = def.maxLength;
  if (def.pattern !== undefined) out.pattern = def.pattern;
  Object.assign(out, def.schema);
  out.default = value === undefined ? null : value;
  return out;
}

function propertiesOf(defs: readonly KeyDef[], pc: PcDefaults, section?: string): Plain {
  return Object.fromEntries(defs.map((def) => [def.key, keySchema(def, pc, section && `${section}.${def.key}`)]));
}

/** One entry of the providers section (shared/model/provider-entries.ts). */
const PROVIDER_ENTRY_SCHEMA: Plain = {
  type: 'object', additionalProperties: false, description: `An API connection; its id matches ${PROVIDER_ID.source}.`,
  properties: {
    name: { type: 'string' }, protocol: { enum: PROVIDER_PROTOCOLS }, url: { type: 'string' }, key: { type: 'string', pattern: KEY_HANDLE.source }, planAccountId: { type: 'string' },
    models: { type: 'array', items: { oneOf: [{ type: 'string' }, { type: 'object', required: ['id'], additionalProperties: false, properties: { id: { type: 'string' }, name: { type: 'string' }, uses: { type: 'array', items: { enum: MODEL_USES } } } }] } },
  },
};

/** The text of settings.schema.json (JSON Schema draft-07; allowComments/allowTrailingCommas let VS Code accept the comments). */
export function schemaText(pc: PcDefaults): string {
  const properties: Plain = { $schema: { type: 'string', description: 'This JSON Schema (written by the app).' } };
  for (const section of SECTIONS) {
    const all = sectionWhose(section);
    properties[section.key] = {
      description: [section.title, ...(all ? [all] : [])].join('. '), type: 'object',
      properties: propertiesOf(section.keys, pc, all ? undefined : section.key), additionalProperties: section.free ? PROVIDER_ENTRY_SCHEMA : false,
    };
  }
  const schema = {
    $schema: 'http://json-schema.org/draft-07/schema#',
    title: 'Autark settings',
    description: 'Every setting of the app (settings.json beside this file). The app writes this file from the same definitions as the comments in settings.json.',
    allowComments: true,
    allowTrailingCommas: true,
    type: 'object',
    properties,
    additionalProperties: false,
  };
  return `${JSON.stringify(schema, null, 2)}\n`;
}
