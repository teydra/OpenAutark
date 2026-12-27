// One at a time on this PC: a step that companies share, each in a runtime of its own, runs in one of them only. The lock is
// SQLite's on an empty file: the system drops it when its holder ends, however that happens. The file stays, and what a
// killed holder leaves beside it (<file>-journal) goes with the next lock. Its folder is made when it is missing, so the lock
// never depends on who made it. It is a courtesy: where it cannot be had in time, or no file can lie there, the step runs
// all the same, and `missed` tells the caller, who can log it.
// Owns: taking, waiting for and giving back that lock, and its folder. Never: deletes the file, or knows what it guards.

import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as sleep } from 'node:timers/promises';

const SQLITE_BUSY = 5;
/** How often a taken lock is asked for again. */
const AGAIN_MS = 25;

/** The lock on `file`, waited for up to `waitMs`; undefined: go on without it. */
async function take(file: string, waitMs: number): Promise<DatabaseSync | undefined> {
  const end = performance.now() + waitMs;
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 }).catch(() => undefined); // none: opening it says so
  for (;;) {
    let db: DatabaseSync | undefined;
    try {
      db = new DatabaseSync(file, { timeout: 0 });
      db.exec('BEGIN EXCLUSIVE');
      return db;
    } catch (error) {
      try { db?.close(); } catch { /* never opened */ }
      const busy = ((error as { errcode?: number }).errcode ?? 0) % 256 === SQLITE_BUSY;
      if (!busy || performance.now() >= end) return undefined;
    }
    await sleep(AGAIN_MS);
  }
}

/** Runs `work` while nobody else on this PC runs theirs on the same `file` (undefined: there is nobody to wait for). */
export async function aloneOnPc<T>(file: string | undefined, work: () => Promise<T>, { waitMs = 3000, missed }: { waitMs?: number; missed?: () => void } = {}): Promise<T> {
  const lock = file === undefined ? undefined : await take(file, waitMs);
  if (file !== undefined && !lock) missed?.();
  try { return await work(); } finally { lock?.close(); }
}
