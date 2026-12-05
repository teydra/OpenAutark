// A2A downgrade protection (Konrad #2283 / Felix #446 and #449, 05.12.2026; it replaces the schema step 129 that every data file
// got). The Autark before A2A (0.3.29 and older, schema 128) must not open data that holds a foreign agent's request, its parts
// or the intake agent: it would run them as ordinary work with ordinary tools. Its door is the schema check – a data file above
// its schema is refused before a row is read ("newer than this app", db/migrate.ts; the same compare guards a backup's manifest
// and a repair copy). So the number 129 is not a migration any more but a marker: raised to 129 with the first A2A data – a
// key, a request, the intake agent, A2A's kv – and at every open when such data is found (migrate.ts), never before. Data
// without A2A stays at 128 and the way back to 0.3.29 stays open. Copies made of marked data (VACUUM INTO keeps `meta`) carry it.
// This release opens 129 (migrate.ts KNOWN_SCHEMA); no migration ever takes 129 – the next takes 130.
// The marker and the data are one write: triggers on the four tables (five ways, Felix #452) raise the number in the very statement that writes the
// first row, whoever writes it – the A2A code, the sync of a linked PC, a restore – so a cut-off write leaves neither, and no
// path has to remember it. What is NOT A2A data is the version floor (devices/floor.ts FLOOR_KV): network state this PC keeps
// so its activation does not fall back; an older Autark ignores that kv row, so the floor alone leaves the file at 128.
// Owns: the marker number, what counts as A2A data in the database, the triggers and raising the number. Never: lowers it, or
// reads a row of it.

import type { Db } from './database.ts';
import { a2aKeySql, HELD_FLAG, KV_NS, LINEAGE_PREFIX, OBJECT_JSON } from '../a2a/marks.ts';

export const A2A_SCHEMA = 129;

/**
 * What counts as A2A data (a2a/keys.ts, a2a/identity.ts INTAKE_MARK, a2a/marks.ts) – the one rule the triggers and the search at
 * an open both read (Felix #452): `is(r)` is the test of a row, `r` its prefix ('NEW.' in a trigger, '' in a search). The first
 * row of any makes the data file 129. Felix #452:
 *  - the kv's `lineage:<task>` note is no A2A data: the sync keeps it for ANY task that came before its parent, so an
 *    ordinary subtask would mark the file. A part of a foreign agent's request is told by its own row instead (Felix #456, #460):
 *    the write boundary puts the key of the request above in the part's ledger (`ledger.a2aOf`, a2a/identity.ts settlePart) –
 *    apart from its origin, which stays what its writer set –, so a part that comes before its request marks like the request,
 *    by marks.ts a2aKeySql: its `source` a2a:<key> (a request) or that ledger mark (a part), on an insert and on an update of
 *    either column. The same rule is the start's floor trace (a2a/floor.ts).
 *  - a former holder's flag on an agent's own row (`permissions.a2aHeld`, a2a/marks.ts) is A2A data, whatever the template: the
 *    row comes by the sync with no request and no kv here. Only the number 1 counts (as marks.ts permissionsHeld reads it).
 */
interface Source { table: string; sample: string; columns: readonly string[]; is: (r: string) => string }
const SOURCES: readonly Source[] = [
  { table: 'tokens', sample: 'key', columns: ['kind'], is: (r) => `${r}kind = 'a2a'` },
  { table: 'tasks', sample: 'request', columns: ['source', 'ledger'], is: (r) => `${a2aKeySql(r)} IS NOT NULL` },
  { table: 'agents', sample: 'intake', columns: ['template'], is: (r) => `${r}template = 'a2a-intake'` },
  { table: 'agents', sample: 'held', columns: ['permissions'], is: (r) => `json_type(${OBJECT_JSON(`${r}permissions`)}, '$.${HELD_FLAG}') IN ('integer', 'real') AND json_extract(${OBJECT_JSON(`${r}permissions`)}, '$.${HELD_FLAG}') = 1` },
  { table: 'kv', sample: 'kv', columns: ['ns', 'key'], is: (r) => `${r}ns = '${KV_NS}' AND substr(${r}key, 1, ${LINEAGE_PREFIX.length}) <> '${LINEAGE_PREFIX}'` },
];

/** Whether the database holds any A2A data. A table that cannot be read counts as data (fail-closed: the marker only ever keeps an older Autark out). */
export function holdsA2aData(db: Db): boolean {
  try { return SOURCES.some(({ table, is }) => db.get(`SELECT 1 FROM ${table} WHERE ${is('')} LIMIT 1`, []) !== undefined); } catch { return true; }
}

/** The statement that raises the number; never lowers it. The same text runs in the triggers and in markA2aData. */
const RAISE = `UPDATE meta SET value = '${A2A_SCHEMA}' WHERE key = 'schema' AND CAST(value AS INTEGER) < ${A2A_SCHEMA}`;

/** Raises the data file's schema number to the A2A marker; never lowers it. Part of the caller's transaction when it has one. */
export function markA2aData(db: Db): void {
  db.run(RAISE);
}

/** Every trigger, by name: one per way A2A data arises – a row inserted with it, or an existing row turned into it. */
function wanted(): Map<string, string> {
  const out = new Map<string, string>();
  for (const { table, sample, columns, is } of SOURCES) {
    const test = is('NEW.');
    out.set(`a2a_marker_${sample}_insert`, `CREATE TRIGGER a2a_marker_${sample}_insert AFTER INSERT ON ${table} WHEN ${test} BEGIN ${RAISE}; END`);
    out.set(`a2a_marker_${sample}_update`, `CREATE TRIGGER a2a_marker_${sample}_update AFTER UPDATE OF ${columns.join(', ')} ON ${table} WHEN ${test} BEGIN ${RAISE}; END`);
  }
  return out;
}
const flat = (sql: string) => sql.replace(/\s+/g, ' ').replace(/;\s*$/, '').trim();

/**
 * Makes sure the triggers stand and say what this release means (every open, after the migrations: a migration that rebuilds
 * a table carries its triggers over or this puts them back; one an earlier build of the rule left is replaced – a trigger that
 * only exists by its name would keep the old rule for good, Felix #452). They fire inside the statement that writes the data,
 * so the marker and the data are written, or rolled back, together. Not a schema step: an older Autark opening an unmarked
 * file ignores them.
 */
export function ensureA2aMarkerTriggers(db: Db): void {
  const standing = new Map(db.all<{ name: string; sql: string }>(`SELECT name, sql FROM sqlite_master WHERE type = 'trigger' AND name LIKE 'a2a\\_marker\\_%' ESCAPE '\\'`).map((row) => [row.name, flat(row.sql)]));
  const rules = wanted();
  for (const name of standing.keys()) if (!rules.has(name)) db.exec(`DROP TRIGGER IF EXISTS ${name}`);
  for (const [name, sql] of rules) {
    if (standing.get(name) === flat(sql)) continue;
    db.exec(`DROP TRIGGER IF EXISTS ${name}`);
    db.exec(`${sql};`);
  }
}
