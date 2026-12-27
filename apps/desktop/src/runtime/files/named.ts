// Every stored file something in the database or in settings.json names, read once and kept up to date while it is open.
// files/references.ts answers the same for one file at a time, at about 60 ms each: too slow for thousands of them.
// It knows no kinds of use: each text column of each table counts, so a table added later protects its files by itself. A file
// named by chance or by something long over is named too: it stays, which costs only its place on the disk.
// Left out are tables where naming a file is no use of it (LEFT_OUT, each with its reason). The caller asks about journal rows
// itself, except for notes (including permanent answers) and live turns: any file they name counts here.
// What is written while it is open is noted as it is written (TEMP triggers: this connection only), so nothing has to be read
// twice and no clock is asked. The triggers are made a few tables at a time, and the reading starts once all of them stand. Each
// write of the app pays for them, so whoever opened it closes it as soon as nobody asks. A write must never fail because of it.
// Owns: the reading. Never: decides whether a file may go, or writes to a table.

import { readFileSync } from 'node:fs';
import type { Db } from '../db/database.ts';

const LEFT_OUT = new Set([
  'files', // the card itself
  'tool_outputs', // the marks
  'feed', // the sync's list of every card
  'folder_files', // hashes of what lies in the synced folders, not of stored files
]);
/** kv rows about the clean-up of files itself. */
const LEFT_OUT_KV = new Set(['files.reclaim', 'tool_outputs', 'files.retiring']);
/** The caller checks the library row itself. These columns can name a different file. */
const MEDIA = ['preview_file_id', 'description', 'tags'];
/** One step of the reading stays near this long, so nothing waits for it. */
const CHUNK_MS = 25;
/** How many rows the next step may read, after one of `size` took `ms`. */
export const stepSize = (size: number, ms: number, most: number): number =>
  Math.min(most, Math.max(2, Math.round(size * Math.min(2, CHUNK_MS / Math.max(ms, 1)))));

/** So many tables get their triggers, or lose them, before everything else has its turn. */
const TABLES = 5;

const HEX = /[a-f0-9]{64,}/g;

/** Every file id in a text; in a longer run of hex digits any part may be one. */
export function idsIn(text: string, add: (id: string) => void): void {
  if (text.length < 64) return;
  for (const [run] of text.matchAll(HEX)) for (let at = 0; at + 64 <= run.length && at < 1024; at++) add(run.slice(at, at + 64));
}

/** Hears of each write to a table that is read here: its name and the new values of the columns. */
export type Written = (table: string, values: unknown[]) => void;
interface Table { name: string; sql: string }
interface Source { table: string; columns: string[]; rowid: boolean; next: number; size: number; done: boolean }

const quoted = (name: string) => `"${name.replace(/"/g, '""')}"`;
const sinks = new WeakMap<Db, { add?: Written }>();

/** What the triggers' SQL function hands its values to; the function is registered once per connection. */
function sinkOf(db: Db): { add?: Written } {
  const known = sinks.get(db);
  if (known) return known;
  const sink: { add?: Written } = {};
  db.raw.function('named_files', { varargs: true }, (table: unknown, ...values: unknown[]) => {
    try { sink.add?.(String(table), values); } catch { /* the write goes on */ }
    return null;
  });
  sinks.set(db, sink);
  return sink;
}

export class NamedFiles {
  private readonly db: Db;
  private readonly settingsFile: string;
  private readonly written: Written | undefined;
  private readonly ids = new Set<string>();
  /** The tables whose writes are not heard yet; nothing is read before this is empty. */
  private readonly unheard: Table[];
  private readonly sources: Source[] = [];
  private readonly triggers: string[] = [];
  private runs: string[] | undefined;

  constructor(db: Db, settingsFile: string, written?: Written) {
    this.db = db;
    this.settingsFile = settingsFile;
    this.written = written;
    const tables = db.all<Table>("SELECT name, sql FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite~_%' ESCAPE '~'");
    // A search index and its own tables hold copies of what stands in the tables read here.
    const indexes = tables.filter(({ sql }) => /^\s*CREATE\s+VIRTUAL/i.test(sql)).map(({ name }) => name);
    this.unheard = tables.filter(({ name }) => !LEFT_OUT.has(name) && !indexes.some((index) => name === index || name.startsWith(`${index}_`)));
    sinkOf(db).add = (table, values) => {
      for (const value of values) this.take(value);
      this.written?.(table, values);
    };
  }

  private hear({ name, sql }: Table): void {
    const text = this.db.all<{ name: string; type: string }>(`PRAGMA table_info(${quoted(name)})`)
      .filter(({ type }) => !/^(INTEGER|REAL|BLOB)$/i.test(type)).map((column) => column.name);
    const columns = name === 'media' ? MEDIA : name === 'run_items' ? ['data'] : text;
    if (!columns.length) return;
    this.watch(name, columns);
    this.sources.push({ table: name, columns, rowid: !/\)[^)]*WITHOUT\s+ROWID[^)]*$/i.test(sql), next: Number.MIN_SAFE_INTEGER, size: 20, done: false });
  }

  private watch(table: string, columns: string[]): void {
    const values = [`'${table.replace(/'/g, "''")}'`, ...columns.map((column) => `NEW.${quoted(column)}`)].join(', ');
    // A retirement records its intent before the last check. It is not a new use of the file.
    const filter = table === 'kv' ? " WHEN NEW.ns != 'files.retiring'" : '';
    for (const [name, when] of [[`named_ins_${table}`, 'AFTER INSERT'], [`named_upd_${table}`, `AFTER UPDATE OF ${columns.map(quoted).join(', ')}`]]) {
      this.db.exec(`DROP TRIGGER IF EXISTS temp.${quoted(name)}; CREATE TEMP TRIGGER ${quoted(name)} ${when} ON main.${quoted(table)}${filter} BEGIN SELECT named_files(${values}); END;`);
      this.triggers.push(name);
    }
  }

  /** Reads on until all is read (true) or the time is up (false: call again, it goes on from here). */
  async read(clock: { now(): number }, until: number, pause: () => Promise<void>, going?: () => boolean): Promise<boolean> {
    // First every table is heard, then the first one is read: what is written to one that was read but is not heard would be missed.
    while (this.unheard.length) {
      if (clock.now() >= until || going?.() === false) return false;
      for (const table of this.unheard.splice(0, TABLES)) this.hear(table);
      await pause();
    }
    if (!this.runs && (clock.now() >= until || going?.() === false)) return false;
    this.runs ??= this.db.all<{ id: string }>("SELECT id FROM runs WHERE status IN ('queued', 'running')").map((run) => run.id);
    for (const source of this.sources) {
      while (!source.done) {
        if (clock.now() >= until || going?.() === false) return false;
        this.chunk(source);
        await pause();
      }
    }
    while (this.runs.length) {
      if (clock.now() >= until || going?.() === false) return false;
      for (const { data } of this.db.all<{ data: string }>('SELECT data FROM run_items WHERE run_id = ?', [this.runs[0]])) this.take(data);
      this.runs.shift();
      await pause();
    }
    return true;
  }

  private chunk(source: Source): void {
    const started = performance.now();
    // Do not filter the rows with WHERE: a long stretch without a note has to yield too. Only notes need to
    // cross into JS. Live turns' other rows are read by runs; new writes of any kind are heard by watch().
    const columns = source.table === 'run_items' ? "CASE WHEN kind = 'note' THEN data END AS data" : source.columns.map(quoted).join(', ');
    const from = `FROM main.${quoted(source.table)}`;
    // A table without rowids has no place to go on from: read in one go (none of them is large).
    const rows = source.rowid
      ? this.db.all(`SELECT rowid AS "@row", ${columns} ${from} WHERE rowid > ? ORDER BY rowid LIMIT ?`, [source.next, source.size])
      : this.db.all(`SELECT ${columns} ${from}`);
    for (const row of rows) {
      if (source.table === 'kv' && LEFT_OUT_KV.has(String(row.ns))) continue;
      for (const column of source.columns) this.take(row[column]);
    }
    if (!source.rowid || rows.length < source.size) { source.done = true; return; }
    source.next = Number(rows.at(-1)!['@row']);
    source.size = stepSize(source.size, performance.now() - started, 5000);
  }

  private take(value: unknown): void {
    if (typeof value === 'string') idsIn(value, (id) => { this.ids.add(id); });
  }

  /** No trigger hears settings.json. A copy can keep both size and time, so read it fresh after each pause. */
  look(): void {
    try { this.take(readFileSync(this.settingsFile, 'utf8')); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; // unreadable is not absent
    }
  }

  /** Whether anything read or written so far names the file. */
  has(id: string): boolean {
    return this.ids.has(id);
  }

  /** Hears nothing more from here on; the triggers go a few tables at a time, as they came. */
  async close(pause: () => Promise<void>): Promise<void> {
    const sink = sinks.get(this.db);
    if (sink) sink.add = undefined;
    while (this.triggers.length) {
      for (const name of this.triggers.splice(0, 2 * TABLES)) this.db.exec(`DROP TRIGGER IF EXISTS temp.${quoted(name)}`);
      await pause();
    }
  }
}
