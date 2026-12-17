// F-51 local team pattern library, read-only: built-in patterns (resources/patterns/*.md, read once) and the patterns a
// person saved or imported earlier (rows in team_patterns – the Team › Patterns page that wrote them is gone, round
// Schlank 26.11.2026). Agents read the library through patterns.find / patterns.load (tools.ts) and build a team with
// their own hiring tools. A pattern's text is never trusted as an instruction and grants nothing (a stored row was
// scrubbed of secrets when it was saved; the built-ins are the app's own files).
// Stored rows are parsed once per version (id + updated_at) and only the requested row is read for text – list,
// patterns.find and patterns.load do not re-parse.
// Owns: reading the library. Never: writes, fetches or removes patterns.

import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { WorkforceError } from '../../shared/errors.ts';
import type { PatternProvenance, PatternSource, PatternSummary } from '../../shared/model/team-start.ts';
import type { RuntimeServices } from '../contracts.ts';
import '../contracts/team-start.ts';
import { parsePattern, type ParsedPattern } from './format.ts';

interface Row { id: string; name: string; version: string; source: string; body: string; provenance: string; created_at: number; updated_at: number }
/** A library entry; `text` is kept for built-ins only (stored rows read their body on demand). */
interface Entry { id: string; source: PatternSource; text?: string; parsed: ParsedPattern; provenance?: PatternProvenance; updatedAt: number }
interface Meta { id: string; updated_at: number }

const MAX_ROWS = 200;
export const LOAD_MAX_CHARS = 20_000;

export interface PatternLibraryDeps {
  services: () => RuntimeServices;
  /** resources/patterns */
  dir: string;
}

export class PatternLibrary {
  private readonly deps: PatternLibraryDeps;
  private builtins: Entry[] | undefined;
  /** Stored patterns parsed once per version (id → updated_at; undefined entry: unreadable). */
  private readonly parsed = new Map<string, { updatedAt: number; entry?: Entry }>();

  constructor(deps: PatternLibraryDeps) { this.deps = deps; }

  list(): PatternSummary[] {
    return this.entries().map((entry) => summary(entry));
  }

  /** The pattern's text for an agent (patterns.load), bounded. */
  text(id: string): { entry: PatternSummary; text: string; truncated: boolean } {
    const entry = this.entry(id);
    const body = entry.text ?? this.deps.services().db.get<{ body: string }>('SELECT body FROM team_patterns WHERE id = ?', [id])?.body ?? '';
    return { entry: summary(entry), text: body.slice(0, LOAD_MAX_CHARS), truncated: body.length > LOAD_MAX_CHARS };
  }

  /** One pattern: a built-in, or only the requested row (parsed once per version). */
  private entry(id: string): Entry {
    const found = id.startsWith('builtin:')
      ? this.builtin().find((entry) => entry.id === id)
      : (() => {
        const meta = this.deps.services().db.get<Meta>('SELECT id, updated_at FROM team_patterns WHERE id = ?', [id]);
        return meta ? this.load(meta) : undefined;
      })();
    if (!found) throw new WorkforceError('not_found', 'This pattern does not exist.');
    return found;
  }

  private entries(): Entry[] {
    const rows = this.deps.services().db.all<Meta>('SELECT id, updated_at FROM team_patterns ORDER BY updated_at DESC LIMIT ?', [MAX_ROWS]);
    const live = new Set(rows.map((row) => row.id));
    for (const id of this.parsed.keys()) if (!live.has(id)) this.parsed.delete(id);
    const own = rows.map((row) => this.load(row)).filter((entry): entry is Entry => entry !== undefined);
    return [...this.builtin(), ...own];
  }

  /** A stored row, parsed when it is new or changed since the last call; unreadable rows are logged once per version. */
  private load(meta: Meta): Entry | undefined {
    const cached = this.parsed.get(meta.id);
    if (cached && cached.updatedAt === meta.updated_at) return cached.entry;
    const s = this.deps.services();
    const row = s.db.get<Row>('SELECT * FROM team_patterns WHERE id = ?', [meta.id]);
    if (!row) { this.parsed.delete(meta.id); return undefined; }
    let entry: Entry | undefined;
    try {
      entry = { id: row.id, source: row.source as PatternSource, parsed: parsePattern(row.body), provenance: JSON.parse(row.provenance) as PatternProvenance, updatedAt: row.updated_at };
    } catch (error) { s.log.warn('team pattern unreadable', { id: row.id, error: String(error) }); }
    this.parsed.set(row.id, { updatedAt: row.updated_at, ...(entry ? { entry } : {}) });
    return entry;
  }

  private builtin(): Entry[] {
    if (this.builtins) return this.builtins;
    const out: Entry[] = [];
    let names: string[] = [];
    try { names = readdirSync(this.deps.dir).filter((name) => name.endsWith('.md')).sort(); } catch { names = []; }
    for (const name of names) {
      try {
        const text = readFileSync(path.join(this.deps.dir, name), 'utf8');
        out.push({ id: `builtin:${name.slice(0, -3)}`, source: 'builtin', text, parsed: parsePattern(text), updatedAt: 0 });
      } catch (error) { this.deps.services().log.warn('built-in pattern unreadable', { name, error: String(error) }); }
    }
    this.builtins = out;
    return out;
  }
}

function summary(entry: Entry): PatternSummary {
  return {
    id: entry.id, name: entry.parsed.name, description: entry.parsed.description, version: entry.parsed.version, source: entry.source,
    ...(entry.provenance ? { provenance: entry.provenance } : {}), tags: entry.parsed.tags, agentCount: entry.parsed.roles,
    optional: entry.parsed.optional, updatedAt: entry.updatedAt,
  };
}
