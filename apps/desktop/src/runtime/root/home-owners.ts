// This PC's record of persons and sign-in homes: <Autark Companies>/.profiles/owners.db. It holds the one look at the old
// companies that tells their persons apart (root/person.ts) and, per plan home, every person who ever ran it – so it
// still says whose a home is when the account row, the company or its name is gone. Local to the PC: no backup, no sync.
// A home or company it does not name is unknown. A damaged record throws and is never rebuilt; a lost one starts anew as
// `lost`: who ran what before is unknown from then on, as today's names and rows would prove less than it did.
// 23.12.2026: also the plans a person removed from themselves, by key and time, so that every company of theirs here drops them
// (accounts/removed-logins.ts). That table is made with its first row; a version that does not know it leaves it alone.
// Owns: that file, its marker, its schema and its transactions. Never: decides who a person is, or touches a home or a company.
import { existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { privateFile, SIDECARS } from '../../host/company-ownership.ts';

const SCHEMA = `
  CREATE TABLE pc(one INTEGER PRIMARY KEY CHECK (one = 1), lost INTEGER NOT NULL CHECK (lost IN (0, 1))) STRICT;
  CREATE TABLE companies(folder TEXT PRIMARY KEY, stamp TEXT NOT NULL CHECK (stamp <> ''), person TEXT NOT NULL CHECK (person <> ''), store TEXT NOT NULL CHECK (store <> '')) STRICT;
  CREATE TABLE homes(home TEXT PRIMARY KEY, sure INTEGER NOT NULL CHECK (sure IN (0, 1)), synced INTEGER NOT NULL CHECK (synced IN (0, 1))) STRICT;
  CREATE TABLE users(home TEXT NOT NULL REFERENCES homes(home), person TEXT NOT NULL CHECK (person <> ''), may INTEGER NOT NULL CHECK (may IN (0, 1)), PRIMARY KEY (home, person)) STRICT, WITHOUT ROWID;
  PRAGMA user_version = 1;`;

/** The person and plan store of a company by its folder's name – of an old one as first seen, of one that started since as
 * at its last start; `stamp`: that very folder. */
export type Seen = Map<string, { stamp: string; id: string; storeId: string }>;

const fileOf = (dir: string) => path.join(dir, '.profiles', 'owners.db');
const markerOf = (dir: string) => path.join(dir, '.profiles', 'owners.made');
export const hasOwners = (dir: string): boolean => (statSync(fileOf(dir), { throwIfNoEntry: false })?.size ?? 0) > 0;
/** Whether a record was ever made here, also when its file is gone. */
export const hadOwners = (dir: string): boolean => existsSync(markerOf(dir));

const versionOf = (db: DatabaseSync) => db.prepare('PRAGMA user_version').get()?.user_version;
const unreadable = () => new Error('Unreadable record of this PC\'s persons');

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
  let result: T;
  try {
    const version = versionOf(db);
    if (version === 0 && !db.prepare('SELECT 1 FROM sqlite_schema').get()) {
      db.exec(SCHEMA);
      begin(db);
    } else if (version !== 1 || Object.values(db.prepare('PRAGMA quick_check(1)').get() ?? {})[0] !== 'ok') throw unreadable();
    result = work(db);
    db.exec('COMMIT');
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch { /* already rolled back */ }
    throw error;
  }
  if (!hadOwners(dir)) writeFileSync(markerOf(dir), '', { mode: 0o600 });
  return result;
}

/** One look into the record, which waits for no other reader and changes nothing; undefined: there is none yet. */
export function readOwners<T>(dir: string, work: (db: DatabaseSync) => T): { got: T } | undefined {
  if (!hasOwners(dir)) return undefined;
  using db = new DatabaseSync(fileOf(dir), { readOnly: true, timeout: 5000 });
  db.exec('BEGIN');
  if (versionOf(db) !== 1) throw unreadable();
  return { got: work(db) };
}

export const seenIn = (db: DatabaseSync): Seen => new Map(db.prepare('SELECT folder, stamp, person, store FROM companies').all().map((row) =>
  [String(row.folder), { stamp: String(row.stamp), id: String(row.person), storeId: String(row.store) }] as const));

/** A company starts: whose it is, so that this is still known when its binding file is lost. A start that says the same changes nothing. */
export function keepStarted(db: DatabaseSync, folder: string, stamp: string, { id, storeId }: { id: string; storeId: string }): void {
  if (!stamp || db.prepare('SELECT 1 FROM companies WHERE folder = ? AND stamp = ? AND person = ? AND store = ?').get(folder, stamp, id, storeId)) return;
  db.prepare('INSERT OR REPLACE INTO companies VALUES (?, ?, ?, ?)').run(folder, stamp, id, storeId);
}

export function keepSeen(db: DatabaseSync, seen: Seen, lost: boolean): void {
  db.prepare('INSERT INTO pc VALUES (1, ?)').run(lost ? 1 : 0);
  const add = db.prepare('INSERT INTO companies VALUES (?, ?, ?, ?)');
  for (const [folder, { stamp, id, storeId }] of seen) if (stamp) add.run(folder, stamp, id, storeId);
}

/** Whether the record before this one was lost: what this one does not name may be anybody's. */
export const lostIn = (db: DatabaseSync): boolean => db.prepare('SELECT lost FROM pc').get()?.lost !== 0;

/** A company of `person` is found running `home`. After a loss nobody knows who else did: that unknown person is one of its users. */
export function addRun(db: DatabaseSync, home: string, person: string, sure = false): void {
  const unknown = db.prepare('SELECT 1 FROM pc WHERE lost = 1 AND NOT EXISTS (SELECT 1 FROM homes WHERE home = ?)').get(home);
  addUser(db, home, person, { sure });
  if (unknown) addUser(db, home, 'unknown');
}

/** `person` runs `home`. `sure` (no one else ever did) and `synced` (sync made it here) count only for a home new to the
 * record. `again`: it is given to them anew, also after a withdrawal. */
export function addUser(db: DatabaseSync, home: string, person: string, { sure = false, synced = false, again = false } = {}): void {
  db.prepare('INSERT OR IGNORE INTO homes VALUES (?, ?, ?)').run(home, sure ? 1 : 0, synced ? 1 : 0);
  db.prepare(`INSERT INTO users VALUES (?, ?, 1) ON CONFLICT DO ${again ? 'UPDATE SET may = 1' : 'NOTHING'}`).run(home, person);
}

/** A linked PC took the account in `home` back: `person` did run it, but is not offered it any more – also where the record
 * cannot say that sync made the home (it was here first); only deleting its files asks for that (`synced`). */
export function withdrawUse(db: DatabaseSync, home: string, person: string): void {
  db.prepare('UPDATE users SET may = 0 WHERE home = ? AND person = ?').run(home, person);
}

/** `person` was `now` all along: what either ran, one person ran. A withdrawal from either stays. */
export function joinUsers(db: DatabaseSync, person: string, now: string): void {
  db.prepare('INSERT INTO users SELECT home, ?, may FROM users WHERE person = ? ON CONFLICT DO UPDATE SET may = min(may, excluded.may)').run(now, person);
  db.prepare('DELETE FROM users WHERE person = ?').run(person);
  const removed = removedIn(db, person);
  if (!removed.size) return;
  keepRemoved(db, now, removed);
  db.prepare('DELETE FROM removed WHERE person = ?').run(person);
}

const REMOVED_MAX = 200;

/** The plans `person` removed from themselves: key (dismissed.ts) -> when. */
export function removedIn(db: DatabaseSync, person: string): Map<string, number> {
  if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE name = 'removed'").get()) return new Map();
  return new Map(db.prepare('SELECT login, at FROM removed WHERE person = ? ORDER BY at').all(person).map((row) => [String(row.login), Number(row.at)] as const));
}

/** Adds removals; of two for one plan the later counts, and only the newest are kept. */
export function keepRemoved(db: DatabaseSync, person: string, logins: Iterable<readonly [string, number]>): void {
  db.exec('CREATE TABLE IF NOT EXISTS removed(person TEXT NOT NULL, login TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (person, login)) STRICT, WITHOUT ROWID');
  const add = db.prepare('INSERT INTO removed VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET at = max(at, excluded.at)');
  for (const [login, at] of logins) add.run(person, login, at);
  db.prepare('DELETE FROM removed WHERE person = ? AND login NOT IN (SELECT login FROM removed WHERE person = ? ORDER BY at DESC, login LIMIT ?)').run(person, person, REMOVED_MAX);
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
