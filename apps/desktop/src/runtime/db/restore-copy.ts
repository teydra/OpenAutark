// Owns: revalidation at the boundary where a copied database is about to become live.
import { copyFileSync, lstatSync, renameSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { WorkforceError } from '../../shared/errors.ts';

/** A snapshot restores history, not proof that this runtime authenticated a run's initiating account. */
export function clearRestoredRunInitiators(file: string): void {
  if (!lstatSync(file).isFile()) throw new WorkforceError('bad_request', 'The copied database is not a regular file.');
  const db = new DatabaseSync(file);
  try {
    if (db.prepare("SELECT 1 FROM pragma_table_info('runs') WHERE name = 'initiator_person_id'").get()) {
      db.exec('UPDATE runs SET initiator_person_id = NULL WHERE initiator_person_id IS NOT NULL');
      if (db.prepare('SELECT 1 FROM runs WHERE initiator_person_id IS NOT NULL LIMIT 1').get()) {
        throw new WorkforceError('bad_request', 'Restored run attribution could not be cleared.');
      }
    }
  } finally { db.close(); }
}

const SIDECARS = ['-wal', '-shm', '-journal'];

export function isSnapshotSidecar(name: string, database: string): boolean {
  return SIDECARS.some((suffix) => name.toLowerCase() === database.toLowerCase() + suffix);
}

export function assertStandaloneSnapshot(file: string): void {
  if (SIDECARS.some((suffix) => lstatSync(file + suffix, { throwIfNoEntry: false }))) {
    throw new WorkforceError('bad_request', 'The backup contains SQLite sidecars.');
  }
}

/** With SQLite closed, keep the old main file in place until the atomic replacement succeeds. */
export function promoteSnapshot(staged: string, live: string, previous: string): void {
  assertStandaloneSnapshot(staged);
  if (lstatSync(live, { throwIfNoEntry: false })) copyFileSync(live, previous);
  const moved: string[] = [];
  try {
    for (const suffix of SIDECARS) {
      const entry = lstatSync(live + suffix, { throwIfNoEntry: false });
      if (!entry) continue;
      if (!entry.isFile()) throw new Error('Invalid SQLite sidecar');
      renameSync(live + suffix, previous + suffix);
      moved.push(suffix);
    }
    renameSync(staged, live);
  } catch (error) {
    const failures: unknown[] = [];
    for (const suffix of moved.reverse()) {
      try { renameSync(previous + suffix, live + suffix); } catch (failure) { failures.push(failure); }
    }
    if (failures.length) throw new AggregateError([error, ...failures], `Could not restore SQLite sidecars from ${previous}`);
    throw error;
  }
}
