// The one small routine of identity-sync §3.1: when a merge moved a user's or a device's number, every stamp u.d.c in this
// database that carries the old number is rewritten to the new one – ids and references alike, whole values and quoted
// values inside JSON (`"1.5.3"`), in every table but the devices list. A local stamp's user and device numbers always
// meant one entry here (a list exchange comes before any other unit at a link, merge.ts), so the rewrite is exact.
// Only stamps that are the id of a row are rewritten (and every reference to them): a value that merely looks like one –
// a CLI version "2.1.332" (found in managed_paths and kv on the owner's data, 30.11.2026) – is no row's id and stays.
// Two passes keep unique keys whole while numbers swap (old → "~new" → new); foreign keys are checked at the commit.
// Free-text columns (a message's body, a title) are left alone: a "1.5.3" a person wrote is no id.
// Owns: that rewrite. Never: runs outside the caller's transaction, or touches the devices list or a number column.

import type { Db } from '../db/database.ts';

/** Columns that hold words people or agents wrote, never an id. */
const FREE_TEXT = new Set(['body', 'text', 'title', 'name', 'description', 'summary', 'note', 'status_note', 'instructions', 'error', 'text_preview', 'hint', 'label', 'attachments']);
/** Tables the rewrite never touches: the devices list (no stamp lives there), the schema mark. */
const SKIP = new Set(['devices', 'meta', 'sqlite_sequence']);
const STAMP = /(^|")([1-9]\d{0,8})\.(\d{1,9})\.([1-9]\d{0,14})(?=$|")/g;
const MARKED = /(^|")~(\d{1,9}\.\d{1,9}\.[1-9]\d{0,14})(?=$|")/g;
const SHAPE = `'[1-9]*.[0-9]*.[1-9]*'`;

/** Tables and their text columns the rewrite looks at (FTS shadow tables and BLOB/number columns left out). */
function textColumns(db: Db): Array<{ table: string; columns: string[] }> {
  const tables = db.all<{ name: string; sql: string | null }>(`SELECT name, sql FROM sqlite_master WHERE type = 'table'`);
  const virtual = tables.filter((table) => /^CREATE VIRTUAL TABLE/i.test(table.sql ?? '')).map((table) => table.name);
  const shadow = (name: string) => virtual.some((owner) => name.startsWith(`${owner}_`));
  return tables.filter((table) => !SKIP.has(table.name) && !table.name.startsWith('sqlite_') && !shadow(table.name)).map((table) => ({
    table: table.name,
    columns: db.all<{ name: string; type: string }>(`SELECT name, type FROM pragma_table_info(?)`, [table.name])
      .filter((column) => (column.type === '' || /TEXT/i.test(column.type)) && !FREE_TEXT.has(column.name)).map((column) => column.name),
  })).filter((entry) => entry.columns.length);
}

const quoted = (name: string) => `"${name.replace(/"/g, '""')}"`;
/**
 * The change list (devices/sync/feed.ts): its TEMP triggers note a moved row under its new id while it moves, so its own
 * line can meet that one on (kind, id) – one line per thing stays (17.12.2026: joining by an ID failed with UNIQUE).
 */
const update = (table: string) => (table === 'feed' ? 'UPDATE OR REPLACE' : 'UPDATE');

/**
 * Rewrites every stamp that is a row's id and whose user (`users`: from → to) or device (`devices`) number moved, with every
 * reference to it; returns how many values changed and the ids that moved. Call inside the transaction that moved the numbers.
 */
export function restamp(db: Db, users: ReadonlyMap<number, number>, devices: ReadonlyMap<number, number>): { changed: number; moved: Map<string, string> } {
  const moved = new Map<string, string>(); // old stamp → new stamp
  if (!users.size && !devices.size) return { changed: 0, moved };
  const columns = textColumns(db);
  for (const { table, columns: names } of columns) {
    if (!names.includes('id')) continue;
    for (const { id } of db.all<{ id: string }>(`SELECT id FROM ${quoted(table)} WHERE id GLOB ${SHAPE}`)) {
      const match = /^([1-9]\d{0,8})\.(\d{1,9})\.([1-9]\d{0,14})$/.exec(id);
      if (!match) continue;
      const [user, device] = [Number(match[1]), Number(match[2])];
      if (users.has(user) || devices.has(device)) moved.set(id, `${users.get(user) ?? user}.${devices.get(device) ?? device}.${match[3]}`);
    }
  }
  if (!moved.size) return { changed: 0, moved };
  const mark = (value: unknown): unknown => (typeof value !== 'string' ? value
    : value.replace(STAMP, (whole, lead: string, u: string, d: string, c: string) => { const to = moved.get(`${u}.${d}.${c}`); return to ? `${lead}~${to}` : whole; }));
  const unmark = (value: unknown): unknown => (typeof value === 'string' ? value.replace(MARKED, '$1$2') : value);
  db.raw.function('wf_restamp_mark', { deterministic: true }, mark as (value: unknown) => string);
  db.raw.function('wf_restamp_unmark', { deterministic: true }, unmark as (value: unknown) => string);
  db.exec('PRAGMA defer_foreign_keys = ON'); // a chat's id and its lines' references move in separate statements
  const needles = [...new Set([...users.keys()].map((n) => `${n}.`).concat([...devices.keys()].map((n) => `.${n}.`)))];
  let changed = 0;
  for (const { table, columns: names } of columns) {
    for (const name of names) {
      const col = quoted(name);
      const near = needles.map((needle) => `instr(${col}, '${needle}') > 0`).join(' OR ');
      changed += db.run(`${update(table)} ${quoted(table)} SET ${col} = wf_restamp_mark(${col}) WHERE (${near}) AND wf_restamp_mark(${col}) <> ${col}`).changes;
    }
  }
  for (const { table, columns: names } of columns) {
    for (const name of names) {
      const col = quoted(name);
      db.run(`${update(table)} ${quoted(table)} SET ${col} = wf_restamp_unmark(${col}) WHERE instr(${col}, '~') > 0 AND wf_restamp_unmark(${col}) <> ${col}`);
    }
  }
  return { changed, moved };
}
