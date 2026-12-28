// A rejoin supersedes the leaves waiting here for that company. The joining app normally withdraws them;
// a sibling checks the same fence before delivery, and the sweep finishes it before the database goes.
// Owns: the on-disk fence and withdrawing old leaves. Never: alters the database, withdraws a device goodbye or sends anything.
import { randomBytes } from 'node:crypto';
import { readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { readMark } from './company-loading.ts';
import { legacyWithdrawal, unprepared } from './follow-legacy.ts';
import { persistChanges } from './replacement-durability.ts';

const PARCEL = /^[0-9a-f]{24}\.json$/;

/** Called under shared ownership at delivery or exclusive ownership before the bin. */
export function pendingWithdrawals(folder: string, db: DatabaseSync, only?: string): Set<string> {
  const keys = new Set<string>();
  if (unprepared(db)) return keys;
  // Look first: setup may retire this mark only AFTER staging the withdrawal below.
  const mark = readMark(folder);
  if (mark === 'held') throw new Error('Cannot read the add mark');
  if (typeof mark === 'object' && (!only || mark.key === only) && legacyWithdrawal(folder, db, mark)) keys.add(mark.key);
  const pending = db.prepare("SELECT key, value FROM kv WHERE ns = 'company' AND key IN ('joining', 'withdrawing')").all();
  for (const row of pending) {
    const value = JSON.parse(String(row.value));
    if (row.key === 'joining') keys.add(value.company);
    else for (const key of value) keys.add(key);
  }
  return keys;
}

/** Later all-device leaves written by this rejoined company, not by the one it replaced. */
export function newerLeaves(db: DatabaseSync): string[] {
  const row = db.prepare("SELECT value FROM kv WHERE ns = 'company' AND key = 'after-rejoin'").get();
  return row ? JSON.parse(String(row.value)) : [];
}

function filesIn(dir: string): string[] {
  try { return readdirSync(dir).filter((entry) => PARCEL.test(entry)); } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
}

/** A read or write failure keeps the fence. An acknowledgement may rewrite an already read file,
 * so make its tombstone durable before deleting it. A goodbye only removes one device and stays. */
export function dropParcelsOf(dir: string, companyKey: string, keep: string[] = []): void {
  for (const name of filesIn(dir)) {
    if (keep.includes(name)) continue;
    const file = path.join(dir, name);
    const text = readFileSync(file, 'utf8');
    let parcel;
    try { parcel = JSON.parse(text); } catch { continue; } // not a readable parcel
    if (parcel?.v !== 1 || parcel.cert?.company !== companyKey || typeof parcel.leave?.user !== 'string' ||
        typeof parcel.leave.by !== 'string' || typeof parcel.leave.at !== 'number' || 'ref' in parcel.leave) continue;
    const temp = `${file}.${randomBytes(12).toString('hex')}.tmp`;
    try {
      writeFileSync(temp, '', { flag: 'wx', mode: 0o600, flush: true });
      renameSync(temp, file + '.withdrawn');
    } catch (error) { rmSync(temp, { force: true }); throw error; }
    persistChanges([], [dir]);
    rmSync(file, { force: true });
  }
}

/** The DB may be the last record of a committed withdrawal. Caller owns the folder through trash. */
export function withdrawBeforeBin(folder: string, dir: string): void {
  if (!filesIn(dir).length) return;
  using db = new DatabaseSync(path.join(folder, 'workforce.db'), { readOnly: true, timeout: 50 });
  for (const key of pendingWithdrawals(folder, db)) dropParcelsOf(dir, key, newerLeaves(db));
}
