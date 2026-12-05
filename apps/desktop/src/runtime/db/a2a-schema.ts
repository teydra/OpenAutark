// A2A downgrade protection (Konrad #2283 / Felix #446, 05.12.2026; it replaces the schema step 129 that every data file got). The
// Autark before A2A (0.3.29 and older, schema 128) must not open data that holds a foreign agent's request, its parts or the
// intake agent: it would run them as ordinary work with ordinary tools. Its door is the schema check – a data file above its
// schema is refused before a row is read ("newer than this app", db/migrate.ts; the same compare guards a backup's manifest and
// a repair copy). So the number 129 is not a migration any more but a marker: raised to 129 with the first A2A data – a key, a
// request, the intake agent, A2A's kv, a raised version floor – and at every open when such data is found (migrate.ts), never
// before. Data without A2A stays at 128 and the way back to 0.3.29 stays open. Copies made of marked data (VACUUM INTO keeps
// `meta`) carry it. This release opens 129 (migrate.ts KNOWN_SCHEMA); no migration ever takes 129 – the next takes 130.
// Owns: the marker number, what counts as A2A data in the database, and raising the number. Never: lowers it, or reads a row of it.

import type { Db } from './database.ts';

export const A2A_SCHEMA = 129;

/** What counts as A2A data (a2a/keys.ts, a2a/identity.ts INTAKE_MARK, a2a/marks.ts KV_NS, devices/floor.ts FLOOR_KV): the first row of any makes the data file 129. */
const A2A_DATA = [
  `SELECT 1 FROM tokens WHERE kind = 'a2a' LIMIT 1`,
  `SELECT 1 FROM tasks WHERE source LIKE 'a2a:%' LIMIT 1`,
  `SELECT 1 FROM agents WHERE template = 'a2a-intake' LIMIT 1`,
  `SELECT 1 FROM kv WHERE ns = 'a2a' LIMIT 1`,
  `SELECT 1 FROM kv WHERE ns = 'devices' AND key = 'floor' LIMIT 1`,
] as const;

/** Whether the database holds any A2A data. A table that cannot be read counts as data (fail-closed: the marker only ever keeps an older Autark out). */
export function holdsA2aData(db: Db): boolean {
  try { return A2A_DATA.some((sql) => db.get(sql, []) !== undefined); } catch { return true; }
}

/** The schema number the data file carries (0: none). */
export function schemaOf(db: Db): number {
  const value = Number(db.get<{ value: string }>(`SELECT value FROM meta WHERE key = 'schema'`)?.value);
  return Number.isFinite(value) ? value : 0;
}

/** Raises the data file's schema number to the A2A marker; never lowers it. Part of the caller's transaction when it has one. */
export function markA2aData(db: Db): void {
  db.run(`INSERT INTO meta (key, value) VALUES ('schema', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value WHERE CAST(meta.value AS INTEGER) < CAST(excluded.value AS INTEGER)`, [String(A2A_SCHEMA)]);
}
