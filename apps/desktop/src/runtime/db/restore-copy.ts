// Owns: revalidation at the boundary where a copied database is about to become live.
import { lstatSync } from 'node:fs';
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
