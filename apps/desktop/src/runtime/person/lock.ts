// Which process speaks for the person device key when several companies are open on a PC (My ID, 23.12.2026): the one that
// holds this lock at the root. It is a transaction left open on a database file of its own, which SQLite and the system give
// back the moment the process ends, also when it crashes; so there is no stale lock to judge and no process id to trust.
// The next process asks again by itself and gets it.
// Owns: the lock. Never: deletes its file (a process that waits could hold the old one), or says what may be done with it.

import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { privateFile, SIDECARS } from '../../host/company-ownership.ts';

export interface Lock { release(): void }

/** SQLite's own number for what went wrong, without its finer half; undefined: another kind of error. */
export const sqliteCode = (error: unknown): number | undefined => {
  const code = (error as { errcode?: unknown } | null)?.errcode;
  return typeof code === 'number' ? code & 0xff : undefined;
};
const BUSY = 5;

/** The lock in `file`; undefined: another process, or another holder in this one, has it. */
export function holdLock(file: string): Lock | undefined {
  mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  for (const suffix of ['', ...SIDECARS]) privateFile(file + suffix);
  const db = new DatabaseSync(file, { timeout: 0 });
  try {
    db.exec('BEGIN EXCLUSIVE');
  } catch (error) {
    db.close();
    if (sqliteCode(error) === BUSY) return undefined;
    throw error;
  }
  let held = true;
  return { release: () => { if (held) { held = false; db.close(); } } };
}
