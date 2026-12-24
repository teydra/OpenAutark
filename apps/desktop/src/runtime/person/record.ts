// What this PC keeps of one person's My ID (23.12.2026): <Autark Companies>/.profiles/<person>.my-id.db, beside their profile.
// In it: the person device key, sealed (seal.ts); the key it is about to join with; every entry of every My ID it was ever in,
// each with the day this device first saw it. It lies in no company's folder, so no backup and no sync of a company has it.
// Whoever holds this key is this device to all others, so a record must never look emptier than it was:
// - Each look reads the whole file anew and checks every entry; nothing is kept in memory that could differ from the disk.
// - One change is one transaction, on the disk before anyone hears of it. After a crash or a full disk the old state stands.
// - The marker `.my-id.made` says that there was a record. The marker without the record is `lost`, never `none`.
// - A file that is damaged, or was written by a newer version, is left as it is. Nothing is mended by itself.
// Owns: that file and its marker. Never: opens a sealed key, decides who may be in (shared/person), or writes a key to a log.

import { mkdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { privateFile, SIDECARS } from '../../host/company-ownership.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { entryOk, idOf, isJoin, isKey, restored, type Entries, type Entry, type Verify } from '../../shared/person/index.ts';
import { sqliteCode } from './lock.ts';

const VERSION = 1;
const SCHEMA = `
  CREATE TABLE keys(role TEXT PRIMARY KEY CHECK (role IN ('now', 'next')), key TEXT NOT NULL, sealed BLOB NOT NULL, seal TEXT NOT NULL,
    mark TEXT, root TEXT, let_in_by TEXT, join_value TEXT) STRICT;
  CREATE TABLE entries(n INTEGER PRIMARY KEY, root TEXT NOT NULL, id TEXT NOT NULL, entry TEXT NOT NULL, seen INTEGER NOT NULL,
    before INTEGER NOT NULL CHECK (before IN (0, 1)), UNIQUE (root, id)) STRICT;
  PRAGMA user_version = ${VERSION};`;

/** `now`: the key this device is in with. `next`: made for a join that is not through; with `root` and `by` once it was shown to `by`. */
export type Role = 'now' | 'next';
/** `sealed`: the private half; `seal`: the way it was sealed; `mark`: a sign of the PC it was made on (store.ts). */
export interface KeyRow { key: string; sealed: Uint8Array; seal: string; mark?: string; root?: string; by?: string; join?: string }
/** `seen`: when this device first saw it, by its own clock. `before`: it was there when this device came in. */
export interface Seen { seen: number; before: boolean }
export interface Kept { list: Entries; days: ReadonlyMap<string, Seen> }
/** `lists`: by R, the entries of each My ID this device was ever in. */
export interface Snapshot { now?: KeyRow; next?: KeyRow; lists: ReadonlyMap<string, Kept> }

/** `lost`: there was a record and it is gone. `newer`: a later version of Autark wrote it. */
export type Unusable = 'lost' | 'damaged' | 'newer';
export type Looked = { is: 'none' | Unusable } | { is: 'here'; snapshot: Snapshot };

export interface Writer {
  key(role: Role, row: KeyRow | undefined): void;
  /** Adds what of `list` is not kept yet. An entry that is kept stays as it is, with its day. */
  keep(list: Entries, seen: (entry: Entry) => Seen): void;
}

const SAYS: Record<Unusable, string> = {
  lost: 'The list of your devices is gone from this PC.',
  damaged: 'The list of your devices on this PC is damaged.',
  newer: 'A newer version of Autark wrote the list of your devices. Update Autark on this PC.',
};

/** A record that cannot be used, with why; the person decides what happens then (store.ts startOver). */
export class RecordError extends WorkforceError {
  readonly is: Unusable;
  constructor(is: Unusable, cause?: unknown) {
    super('conflict', SAYS[is], { cause, details: { record: is } });
    this.name = 'RecordError';
    this.is = is;
  }
}

const damaged = (cause?: unknown) => new RecordError('damaged', cause);
/** SQLite says the file itself is broken (CORRUPT, NOTADB) or has other tables than it should (ERROR); anything else, like a full disk or no access, says nothing about it. */
const broken = (error: unknown) => [1, 11, 26].includes(sqliteCode(error) ?? 0);

export class PersonRecord {
  readonly #file: string;
  readonly #marker: string;
  readonly #verify: Verify;
  /** Entries whose signatures held, by their text: a look must not check hundreds of them again each time. */
  readonly #good = new Map<string, Entry>();

  constructor(base: string, verify: Verify) {
    this.#file = base + '.db';
    this.#marker = base + '.made';
    this.#verify = verify;
  }

  /** What is there now. Throws, saying nothing about the record, when it cannot be read at the moment. */
  look(): Looked {
    if (!this.#size()) return { is: this.#absent() };
    try {
      using db = this.#open();
      db.exec('BEGIN');
      const snapshot = this.#read(db);
      return snapshot ? { is: 'here', snapshot } : { is: this.#absent() };
    } catch (error) {
      if (error instanceof RecordError) return { is: error.is };
      if (broken(error)) return { is: 'damaged' };
      throw error;
    }
  }

  /** One change, whole or not at all; begins the record when there was none. Throws RecordError when it cannot be used. */
  change<T>(work: (snapshot: Snapshot, write: Writer) => T): T {
    mkdirSync(path.dirname(this.#file), { recursive: true, mode: 0o700 });
    if (!this.#size() && this.#absent() === 'lost') throw new RecordError('lost');
    try {
      using db = this.#open();
      db.exec('BEGIN IMMEDIATE');
      let result: T;
      try {
        let snapshot = this.#read(db);
        if (!snapshot) {
          if (this.#absent() === 'lost') throw new RecordError('lost');
          db.exec(SCHEMA);
          snapshot = { lists: new Map() };
        }
        result = work(snapshot, writer(db));
        db.exec('COMMIT');
      } catch (error) {
        try { db.exec('ROLLBACK'); } catch { /* already rolled back */ }
        throw error;
      }
      this.#mark();
      return result;
    } catch (error) {
      throw broken(error) ? damaged(error) : error;
    }
  }

  /** Puts a lost or damaged record aside, whole, so that a new one can begin. Only on the person's word. */
  putAside(name: string): void {
    // The database first: a stop in between leaves the marker, so the record is `lost`, and the person is asked again.
    for (const suffix of ['', ...SIDECARS]) if (statSync(this.#file + suffix, { throwIfNoEntry: false })) renameSync(this.#file + suffix, `${this.#file}.${name}${suffix}`);
    rmSync(this.#marker, { force: true });
  }

  #size(): number { return statSync(this.#file, { throwIfNoEntry: false })?.size ?? 0; }
  #absent(): 'none' | 'lost' { return statSync(this.#marker, { throwIfNoEntry: false }) ? 'lost' : 'none'; }

  #open(): DatabaseSync {
    for (const suffix of ['', ...SIDECARS]) privateFile(this.#file + suffix);
    const db = new DatabaseSync(this.#file, { timeout: 5000 }); // never read-only: after a crash the first look rolls back
    try {
      db.exec('PRAGMA synchronous = EXTRA; PRAGMA secure_delete = ON'); // a yes that left this device must be on its disk; a key that was replaced must not
      return db;
    } catch (error) { db.close(); throw error; }
  }

  /** After each good change: a marker that could not be written, or was removed, comes back. */
  #mark(): void {
    try { writeFileSync(this.#marker, '', { mode: 0o600, flag: 'a' }); } catch { /* the record stands; the next change tries again */ }
  }

  #read(db: DatabaseSync): Snapshot | undefined {
    const version = Number(db.prepare('PRAGMA user_version').get()?.user_version);
    if (version > VERSION) throw new RecordError('newer');
    if (version !== VERSION) {
      if (version || db.prepare('SELECT 1 FROM sqlite_schema').get()) throw damaged();
      return undefined;
    }
    if (Object.values(db.prepare('PRAGMA integrity_check(1)').get() ?? {})[0] !== 'ok') throw damaged();
    const keys = new Map(db.prepare('SELECT * FROM keys').all().map((row) => [String(row.role), keyRow(row)]));
    const found = new Map<string, { entry: Entry; day: Seen }[]>();
    for (const row of db.prepare('SELECT * FROM entries ORDER BY n').all()) {
      const entry = this.#entry(String(row.entry));
      if (!entry || entry.root !== row.root || idOf(entry) !== row.id) throw damaged();
      const one = { entry, day: { seen: Number(row.seen), before: row.before === 1 } };
      const list = found.get(entry.root);
      if (list) list.push(one); else found.set(entry.root, [one]);
    }
    const lists = new Map<string, Kept>();
    for (const [root, rows] of found) {
      const list = restored(rows.map(({ entry }) => entry));
      if (!list) throw damaged();
      lists.set(root, { list, days: new Map(rows.map(({ entry, day }) => [idOf(entry), day])) });
    }
    const now = keys.get('now');
    const next = keys.get('next');
    if (!now && (!next || lists.size)) throw damaged(); // every change leaves a key, and a list only comes with the key that is in it
    if (now && !(now.root && lists.get(now.root)?.list.some((entry) => (entry.t === 'open' || entry.t === 'add') && entry.key === now.key))) throw damaged(); // the list it is in with is gone
    if (next && [next.root, next.by, next.join].some((value) => !value) && (next.root || next.by || next.join)) throw damaged();
    return { ...(now ? { now } : {}), ...(next ? { next } : {}), lists };
  }

  #entry(text: string): Entry | undefined {
    const good = this.#good.get(text);
    if (good) return good;
    let value: unknown;
    try { value = JSON.parse(text); } catch { return undefined; }
    const entry = entryOk(value, this.#verify);
    if (entry) this.#good.set(text, entry);
    return entry;
  }
}

function keyRow(row: Record<string, unknown>): KeyRow {
  const { key, sealed, seal, mark, root, let_in_by: by, join_value: join } = row;
  if (!isKey(key) || !(sealed instanceof Uint8Array) || !sealed.length || (root !== null && !isKey(root)) || (by !== null && !isKey(by)) || (join !== null && !isJoin(join))) throw damaged();
  return { key, sealed, seal: String(seal), ...(mark ? { mark: String(mark) } : {}), ...(root ? { root } : {}), ...(by ? { by } : {}), ...(join ? { join } : {}) };
}

function writer(db: DatabaseSync): Writer {
  return {
    key(role, row) {
      db.prepare('DELETE FROM keys WHERE role = ?').run(role);
      if (row) db.prepare('INSERT INTO keys VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(role, row.key, row.sealed, row.seal, row.mark ?? null, row.root ?? null, row.by ?? null, row.join ?? null);
    },
    keep(list, seen) {
      const kept = db.prepare('SELECT 1 FROM entries WHERE root = ? AND id = ?');
      const add = db.prepare('INSERT INTO entries (root, id, entry, seen, before) VALUES (?, ?, ?, ?, ?)');
      for (const entry of list) {
        const id = idOf(entry);
        if (kept.get(entry.root, id)) continue;
        const day = seen(entry);
        add.run(entry.root, id, JSON.stringify(entry), day.seen, day.before ? 1 : 0);
      }
    },
  };
}
