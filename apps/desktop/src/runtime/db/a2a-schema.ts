// A2A downgrade protection (Konrad #2283 / Felix #446 and #449, 05.12.2026; it replaces the schema step 129 that every data file
// got). The Autark before A2A (0.3.29 and older, schema 128) must not open data that holds a foreign agent's request, its parts
// or the intake agent: it would run them as ordinary work with ordinary tools. Its door is the schema check – a data file above
// its schema is refused before a row is read ("newer than this app", db/migrate.ts; the same compare guards a backup's manifest
// and a repair copy). So the number 129 is not a migration any more but a marker: raised to 129 with the first A2A data – a
// key, a request, the intake agent, A2A's kv – and at every open when such data is found (migrate.ts), never before. Data
// without A2A stays at 128 and the way back to 0.3.29 stays open. Copies made of marked data (VACUUM INTO keeps `meta`) carry it.
// This release opens 129 (migrate.ts KNOWN_SCHEMA); no migration ever takes 129 – the next takes 130.
// The marker and the data are one write: triggers on the four tables raise the number in the very statement that writes the
// first row, whoever writes it – the A2A code, the sync of a linked PC, a restore – so a cut-off write leaves neither, and no
// path has to remember it. What is NOT A2A data is the version floor (devices/floor.ts FLOOR_KV): network state this PC keeps
// so its activation does not fall back; an older Autark ignores that kv row, so the floor alone leaves the file at 128.
// Owns: the marker number, what counts as A2A data in the database, the triggers and raising the number. Never: lowers it, or
// reads a row of it.

import type { Db } from './database.ts';

export const A2A_SCHEMA = 129;

/** What counts as A2A data (a2a/keys.ts, a2a/identity.ts INTAKE_MARK, a2a/marks.ts KV_NS): the first row of any makes the data file 129. */
const A2A_DATA = [
  `SELECT 1 FROM tokens WHERE kind = 'a2a' LIMIT 1`,
  `SELECT 1 FROM tasks WHERE source LIKE 'a2a:%' LIMIT 1`,
  `SELECT 1 FROM agents WHERE template = 'a2a-intake' LIMIT 1`,
  `SELECT 1 FROM kv WHERE ns = 'a2a' LIMIT 1`,
] as const;

/** Whether the database holds any A2A data. A table that cannot be read counts as data (fail-closed: the marker only ever keeps an older Autark out). */
export function holdsA2aData(db: Db): boolean {
  try { return A2A_DATA.some((sql) => db.get(sql, []) !== undefined); } catch { return true; }
}

/** The statement that raises the number; never lowers it. The same text runs in the triggers and in markA2aData. */
const RAISE = `UPDATE meta SET value = '${A2A_SCHEMA}' WHERE key = 'schema' AND CAST(value AS INTEGER) < ${A2A_SCHEMA}`;

/** Raises the data file's schema number to the A2A marker; never lowers it. Part of the caller's transaction when it has one. */
export function markA2aData(db: Db): void {
  db.run(RAISE);
}

/** One trigger per way A2A data arises: a row inserted with it, or an existing row turned into it. */
const TRIGGERS: ReadonlyArray<{ table: string; column: string; test: string; sample: string }> = [
  { table: 'tokens', column: 'kind', test: `NEW.kind = 'a2a'`, sample: 'key' },
  { table: 'tasks', column: 'source', test: `NEW.source LIKE 'a2a:%'`, sample: 'request' },
  { table: 'agents', column: 'template', test: `NEW.template = 'a2a-intake'`, sample: 'intake' },
  { table: 'kv', column: 'ns', test: `NEW.ns = 'a2a'`, sample: 'kv' },
];

/**
 * Makes sure the triggers stand (every open, after the migrations: a migration that rebuilds a table carries its triggers over
 * or this puts them back). They fire inside the statement that writes the data, so the marker and the data are written, or
 * rolled back, together. Not a schema step: an older Autark opening an unmarked file ignores them.
 */
export function ensureA2aMarkerTriggers(db: Db): void {
  for (const { table, column, test, sample } of TRIGGERS) {
    db.exec(`CREATE TRIGGER IF NOT EXISTS a2a_marker_${sample}_insert AFTER INSERT ON ${table} WHEN ${test} BEGIN ${RAISE}; END;`);
    db.exec(`CREATE TRIGGER IF NOT EXISTS a2a_marker_${sample}_update AFTER UPDATE OF ${column} ON ${table} WHEN ${test} BEGIN ${RAISE}; END;`);
  }
}
