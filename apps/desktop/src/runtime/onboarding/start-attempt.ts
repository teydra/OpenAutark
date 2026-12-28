// The settings file is written at once, the rows of a Start only with their transaction, which can still be taken back, also
// by one around it. Then "done" stands in the file and its company is missing. "done" alone cannot say so: a company from
// before the first run, and one whose person closed its chats, look the same. So a Start in a home leaves a small file with
// a number of its own before it saves "done", and the same number in its transaction, as the receipt. The file without its
// receipt is a Start that was taken back; both together are one that is through, and go.
// Owns: that file and its receipt. Never: decides what a Start makes, or touches a folder that has no such file.
import { randomUUID } from 'node:crypto';
import { lstatSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { again } from '../../host/user-home.ts';
import type { Db } from '../db/database.ts';
import { writeAtomic } from '../root/text-doc.ts';
import { KvRepo } from '../store/kv.ts';

export const START_FILE = 'start-pending.json';
const KEPT = { ns: 'company.state', key: 'startKept' } as const;
/** The file is there and cannot be read now. No receipt answers it, so the rows of the company say whether its Start was kept. */
const UNREAD = 'unread';
/** What is larger is something else and is not opened. */
const LARGEST = 1024;

/** In the Start's transaction, before "done" is saved. Throws when the file cannot be written: "done" must not stand without it. */
export function noteStart(db: Db, dir: string, now: number): void {
  const id = randomUUID();
  // Whole: before "done" also after a power cut. On a drive that cannot sync a folder the company could get its Manager alone.
  writeAtomic(path.join(dir, START_FILE), `${JSON.stringify({ version: 1, id })}\n`, undefined, undefined, true);
  keepStart(db, id, now);
}

/** The receipt: in the transaction that makes the company. */
export function keepStart(db: Db, id: string, now: number): void {
  new KvRepo(db).set(KEPT.ns, KEPT.key, id, now);
}

/** The number of a Start whose rows were taken back; undefined: there is none. Asked outside of every transaction. */
export function startTakenBack(db: Db, dir: string): string | undefined {
  const id = read(dir);
  if (id === UNREAD) return id;
  return id !== undefined && id !== new KvRepo(db).get<string>(KEPT.ns, KEPT.key) ? id : undefined;
}

/**
 * Nothing is left to make up for. The file goes first: a receipt alone says nothing, the file alone would. It goes once the
 * company's rows are on the disk, not only committed: after a power cut it must still be there when they are not.
 */
export function forgetStart(db: Db, dir: string): void {
  const file = path.join(dir, START_FILE);
  try {
    if (lstatSync(file, { throwIfNoEntry: false })) {
      const wal = db.get<{ log: number; checkpointed: number }>('PRAGMA wal_checkpoint(PASSIVE)');
      if (wal && wal.log !== wal.checkpointed) return;
      rmSync(file, { force: true });
    }
  } catch { return; } // in use: the next start asks again, and the receipt still answers
  try {
    const kv = new KvRepo(db);
    if (kv.has(KEPT.ns, KEPT.key)) kv.delete(KEPT.ns, KEPT.key);
  } catch { /* alone it says nothing, and the app starts all the same */ }
}

function read(dir: string): string | undefined {
  const file = path.join(dir, START_FILE);
  let text: string;
  try {
    const found = again(() => lstatSync(file, { throwIfNoEntry: false }));
    if (!found?.isFile() || found.size > LARGEST) return undefined;
    text = again(() => readFileSync(file, 'utf8'));
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT' ? undefined : UNREAD;
  }
  try {
    const { version, id } = JSON.parse(text);
    return version === 1 && typeof id === 'string' && id ? id : undefined;
  } catch {
    return undefined;
  }
}
