// The route files of the secrets catalog (owner 29.10.2026, secrets as a catalog like skills:
// "a catalog like a skill": a few routes, one file per route listing several entries): <data>/secrets/<route>.md –
// front matter `route:` plus a note, then one section per entry:
//   ## <name>
//   - id: <id>                      (the handle is secret://<id>)
//   - kind: <kind>
//   - tags: <tag>; <tag>            (usage tags, information only)
//   - source: <site or tool>        (where the value came from – provenance only)
//   - fields: <field> · <kind> · secret://<id>; …   (a login or card)
//   <description>
// Round Schlank 27.11.2026 (owner: one source of truth per thing): these files are the one store of what describes an
// entry – its name, description, tags, source and route (the file it is in); the table holds only what belongs to the
// value (kind, cipher, hint, a group's fields, uses). Like a skill: a person, an editor or an AI reads and edits each
// entry here; the value stays encrypted in the vault under the same id and is never in a file. The kind and fields lines
// are written from the stored value for reading; a section's kind counts only for an entry without a value ("value
// missing", written by hand or by an AI; its value is stored with secrets.save or in Settings).
// Owns: rendering, parsing and the normal form of a description. Never: a value, a hash, a hint or a cipher in the text;
// reads or writes files.

import { MAX_SECRET_TAG, MAX_SECRET_TAGS, SECRET_ROUTE } from '../../shared/model/security.ts';
import { parseFrontMatter } from '../skills/frontmatter.ts';

/** Names of the .md files the folder may hold (a route) – also what a backup carries. */
export const FILE_ID = /^[A-Za-z0-9_-]{1,80}$/;
/** The files are the store of every description: large enough for a catalog of thousands of entries. */
export const FILE_LIMITS = { maxBytes: 16 * 1024 * 1024, maxChars: 16_000_000 } as const;
const NOTE = '# The secrets of this route, like a skill index – never a value (values stay encrypted in the app; agents use secret://<id>). Edit a name (## heading), a description, the tags or the source; move a section to another route file to move the entry. id, kind and fields come from the stored value.';
const MAX_NAME = 120;
const MAX_PURPOSE = 4000;

/** What describes one entry (a single secret or a group) – kept only in its route file. */
export interface SecretMeta {
  name: string;
  purpose: string;
  route: string;
  tags: string[];
  source?: string;
  /** The kind its section states – used only while the entry has no stored value ("value missing"). */
  kind?: string;
}

/** What the table knows of an entry with a stored value: its kind and, for a group, its fields. */
export interface SecretFacts {
  id: string;
  kind: string;
  /** A group's fields as "<field> · <kind> · secret://<id>"; [] for a single secret. */
  fields: string[];
  /** A group's field ids (a field is no entry of its own). */
  fieldIds: string[];
}

export const fileName = (key: string) => `${key}.md`;

/** The key a file name stands for (undefined for other files, e.g. a rejected copy). */
export function idOfFile(name: string): string | undefined {
  const match = /^(.+)\.md$/i.exec(name);
  return match && !/\.rejected$/i.test(match[1]) && FILE_ID.test(match[1]) ? match[1] : undefined;
}

/** The route a file name stands for: <route>.md with a valid route name (undefined for others). */
export function routeOfFile(name: string): string | undefined {
  const key = idOfFile(name);
  return key !== undefined && SECRET_ROUTE.test(key) ? key : undefined;
}

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim();
const split = (value: string, by: RegExp) => value.split(by).map((part) => part.trim()).filter(Boolean);
const lines = (text: string) => text.trim().split('\n').map((line) => line.replace(/\s+$/, '')).join('\n');

/** A description as its file keeps it (what a write and a read of it agree on); `cut` tells whether a limit shortened it. */
export function normalMeta(meta: SecretMeta): { meta: SecretMeta; cut: boolean } {
  const name = oneLine(meta.name);
  const purpose = lines(meta.purpose);
  const all = meta.tags.map((tag) => oneLine(tag).replace(/;/g, ',')).filter(Boolean);
  const tags = all.filter((tag, index) => all.findIndex((seen) => seen.toLowerCase() === tag.toLowerCase()) === index);
  const source = oneLine(meta.source ?? '');
  const kept = tags.slice(0, MAX_SECRET_TAGS).map((tag) => tag.slice(0, MAX_SECRET_TAG));
  const cut = name.length > MAX_NAME || purpose.length > MAX_PURPOSE || tags.length > MAX_SECRET_TAGS || tags.some((tag) => tag.length > MAX_SECRET_TAG);
  return {
    meta: { name: name.slice(0, MAX_NAME), purpose: purpose.slice(0, MAX_PURPOSE), route: meta.route, tags: kept, ...(source ? { source: source.slice(0, 200) } : {}), ...(meta.kind ? { kind: meta.kind } : {}) },
    cut,
  };
}

/** One entry's section (canonical: LF, no trailing white space). */
function renderEntry(id: string, meta: SecretMeta, facts: SecretFacts | undefined): string {
  const out = [`## ${meta.name || id}`, `- id: ${id}`, `- kind: ${facts?.kind ?? meta.kind ?? 'api_key'}`];
  if (meta.tags.length) out.push(`- tags: ${meta.tags.join('; ')}`);
  if (meta.source) out.push(`- source: ${meta.source}`);
  if (facts?.fields.length) out.push(`- fields: ${facts.fields.join('; ')}`);
  // A description line that looks like a heading would start a new entry when read back.
  const purpose = meta.purpose.split('\n').map((line) => line.replace(/^(#{1,6}\s)/, ' $1')).join('\n');
  return purpose ? `${out.join('\n')}\n\n${purpose}` : out.join('\n');
}

/** The file text of one route (canonical), its entries by name then id. */
export function renderRouteFile(route: string, entries: ReadonlyArray<{ id: string; meta: SecretMeta; facts?: SecretFacts }>): string {
  const head = ['---', `route: ${route}`, NOTE, '---'].join('\n');
  const sorted = [...entries].sort((a, b) => a.meta.name.localeCompare(b.meta.name) || a.id.localeCompare(b.id));
  return sorted.length ? `${head}\n${sorted.map((entry) => renderEntry(entry.id, entry.meta, entry.facts)).join('\n\n')}` : head;
}

export interface ParsedEntry {
  /** undefined when the section names no id. */
  id?: string;
  /** '' when the heading is empty. */
  name: string;
  purpose: string;
  tags: string[];
  kind?: string;
  source?: string;
}

export interface ParsedRouteFile { route?: string; entries: ParsedEntry[] }

const LINE = /^-\s*(id|kind|tags|source|access|fields)\s*:\s*(.*)$/i;

/** What a route file says (lenient: missing parts read as empty; never throws). */
export function parseRouteFile(text: string): ParsedRouteFile {
  const { data, body } = parseFrontMatter(text);
  const route = typeof data.route === 'string' ? data.route.trim() : undefined;
  const entries: ParsedEntry[] = [];
  let current: { name: string; meta: Map<string, string>; rest: string[]; inMeta: boolean } | undefined;
  const close = () => {
    if (!current) return;
    const meta = current.meta;
    entries.push({
      ...(meta.get('id') ? { id: meta.get('id')!.trim() } : {}), name: current.name, purpose: current.rest.join('\n').trim(),
      tags: split(meta.get('tags') ?? '', /;/), ...(meta.get('kind') ? { kind: meta.get('kind')!.trim() } : {}),
      ...(meta.get('source') ? { source: oneLine(meta.get('source')!) } : {}),
    });
    current = undefined;
  };
  for (const line of body.split('\n')) {
    const heading = /^##\s+(.*)$/.exec(line);
    if (heading && !line.startsWith('###')) { close(); current = { name: oneLine(heading[1]), meta: new Map(), rest: [], inMeta: true }; continue; }
    if (!current) continue; // text before the first entry (a person's note) is not an entry
    const field = current.inMeta ? LINE.exec(line.trim()) : null;
    if (field) { current.meta.set(field[1].toLowerCase(), field[2].trim()); continue; }
    // A blank line after the info lines ends them: a description starting like "- access: …" stays description.
    if (current.inMeta && !line.trim()) { if (current.meta.size) current.inMeta = false; continue; }
    current.inMeta = false;
    current.rest.push(line.replace(/^ (#{1,6}\s)/, '$1'));
  }
  close();
  return { ...(route ? { route } : {}), entries };
}
