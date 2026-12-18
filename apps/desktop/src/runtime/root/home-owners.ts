// This PC's record of persons and sign-in homes: <Autark Companies>/.profiles/owners.db. It holds the one look at the old
// companies that tells their persons apart (root/person.ts) and, per plan home, every person who ever ran it – so it
// still says whose a home is when the account row, the company or its name is gone. Local to the PC: no backup, no sync.
// A home or company it does not name is unknown. A damaged record throws and is never rebuilt: today's names and rows
// would prove less than it did.
// Owns: that file, its schema and its transactions. Never: decides who a person is, or touches a home or a company.
import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { privateFile, SIDECARS } from '../../host/company-ownership.ts';

const SCHEMA = `
  CREATE TABLE pc(one INTEGER PRIMARY KEY CHECK (one = 1), owner TEXT CHECK (owner <> ''), clear INTEGER NOT NULL CHECK (clear IN (0, 1))) STRICT;
  CREATE TABLE companies(folder TEXT PRIMARY KEY, generation TEXT NOT NULL CHECK (generation <> ''), name TEXT CHECK (name <> '')) STRICT;
  CREATE TABLE homes(home TEXT PRIMARY KEY, sure INTEGER NOT NULL CHECK (sure IN (0, 1)), synced INTEGER NOT NULL CHECK (synced IN (0, 1))) STRICT;
  CREATE TABLE users(home TEXT NOT NULL REFERENCES homes(home), person TEXT NOT NULL CHECK (person <> ''), may INTEGER NOT NULL CHECK (may IN (0, 1)), PRIMARY KEY (home, person)) STRICT, WITHOUT ROWID;
  PRAGMA user_version = 1;`;

/** Whose the old plan store is (null: not known), whether that is clear enough to give others a store of their own, and
 * each old company's folder with its verified name (null: none was readable). */
export interface Told { owner: string | null; clear: boolean; companies: Map<string, { generation: string; name: string | null }> }

const fileOf = (dir: string) => path.join(dir, '.profiles', 'owners.db');
export const hasOwners = (dir: string): boolean => existsSync(fileOf(dir));

/**
 * One transaction on the record; a second start waits for it, so all come to the same decision. `begin` fills a new
 * record within that same transaction. Throws, with nothing changed, when the record is damaged or cannot be written.
 */
export function withOwners<T>(dir: string, begin: (db: DatabaseSync) => void, work: (db: DatabaseSync) => T): T {
  const file = fileOf(dir);
  mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  for (const suffix of ['', ...SIDECARS]) privateFile(file + suffix);
  using db = new DatabaseSync(file, { timeout: 5000 });
  db.exec('BEGIN IMMEDIATE');
  try {
    const version = db.prepare('PRAGMA user_version').get()?.user_version;
    if (version === 0 && !db.prepare('SELECT 1 FROM sqlite_schema').get()) {
      db.exec(SCHEMA);
      begin(db);
    } else if (version !== 1 || Object.values(db.prepare('PRAGMA quick_check(1)').get() ?? {})[0] !== 'ok') throw new Error('Unreadable record of this PC\'s persons');
    const result = work(db);
    db.exec('COMMIT');
    return result;
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch { /* already rolled back */ }
    throw error;
  }
}

export function toldIn(db: DatabaseSync): Told {
  const pc = db.prepare('SELECT owner, clear FROM pc').get();
  if (!pc) throw new Error('Incomplete record of this PC\'s persons');
  const companies = db.prepare('SELECT folder, generation, name FROM companies').all().map((row) =>
    [String(row.folder), { generation: String(row.generation), name: row.name === null ? null : String(row.name) }] as const);
  return { owner: pc.owner === null ? null : String(pc.owner), clear: pc.clear === 1, companies: new Map(companies) };
}

export function keepTold(db: DatabaseSync, told: Told): void {
  db.prepare('INSERT INTO pc VALUES (1, ?, ?)').run(told.owner, told.clear ? 1 : 0);
  const add = db.prepare('INSERT INTO companies VALUES (?, ?, ?)');
  for (const [folder, { generation, name }] of told.companies) add.run(folder, generation, name);
}

/** `person` runs `home`. `sure` (no one else ever did) and `synced` (sync made it here) count only for a home new to the
 * record. `again`: it is given to them anew, also after a withdrawal. */
export function addUser(db: DatabaseSync, home: string, person: string, { sure = false, synced = false, again = false } = {}): void {
  db.prepare('INSERT OR IGNORE INTO homes VALUES (?, ?, ?)').run(home, sure ? 1 : 0, synced ? 1 : 0);
  db.prepare(`INSERT INTO users VALUES (?, ?, 1) ON CONFLICT DO ${again ? 'UPDATE SET may = 1' : 'NOTHING'}`).run(home, person);
}

/** The PC a synced copy came from took it back: `person` did run it, but is not offered it any more. */
export function withdrawCopy(db: DatabaseSync, home: string, person: string): void {
  db.prepare('UPDATE users SET may = 0 WHERE home = ? AND person = ? AND home IN (SELECT home FROM homes WHERE synced = 1)').run(home, person);
}

/** What a company ran before its person was known is that person's. */
export function movePerson(db: DatabaseSync, from: string, to: string): void {
  if (from === to) return;
  db.prepare('INSERT INTO users SELECT home, ?, may FROM users WHERE person = ? ON CONFLICT DO UPDATE SET may = min(may, excluded.may)').run(to, from);
  db.prepare('DELETE FROM users WHERE person = ?').run(from);
}

/** `users`: everyone who ever ran it, and whether it may still be offered to them. */
export interface HomeRecord { sure: boolean; synced: boolean; users: Map<string, boolean> }

/** Every recorded home with everyone who ever ran it. */
export function homesIn(db: DatabaseSync): Map<string, HomeRecord> {
  const homes = new Map<string, HomeRecord>();
  for (const row of db.prepare('SELECT home, sure, synced FROM homes').all()) homes.set(String(row.home), { sure: row.sure === 1, synced: row.synced === 1, users: new Map() });
  for (const row of db.prepare('SELECT home, person, may FROM users').all()) homes.get(String(row.home))?.users.set(String(row.person), row.may === 1);
  return homes;
}
