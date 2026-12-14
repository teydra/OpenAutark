// Owns: clearing and verifying private run attribution on portable copies before publication.
import type { DatabaseSync } from 'node:sqlite';
import { WorkforceError } from '../../shared/errors.ts';

export function scrubInitiators(db: DatabaseSync): void {
  // Legacy copies may lack runs or the column. Include generated/hidden columns
  // and require complete metadata for an existing table before assuming absence.
  if (!db.prepare("SELECT 1 FROM main.sqlite_schema WHERE name = 'runs' COLLATE NOCASE AND type IN ('table','view')").get()) return;
  const table = db.prepare("PRAGMA main.table_list('runs')").get();
  const columns = db.prepare("PRAGMA main.table_xinfo('runs')").all();
  if (table?.type !== 'table' || !columns.length || table.ncol !== columns.length ||
      columns.some(column => typeof column.name !== 'string')) {
    throw new WorkforceError('bad_request', 'Backup run schema could not be verified.');
  }
  const attribution = columns.find(column => /^initiator_person_id$/i.test(String(column.name)));
  if (!attribution) return;
  if (attribution.hidden !== 0) throw new WorkforceError('bad_request', 'Backup run schema could not be verified.');
  db.exec('UPDATE main.runs SET initiator_person_id = NULL WHERE initiator_person_id IS NOT NULL');
  if (db.prepare('SELECT 1 FROM main.runs WHERE initiator_person_id IS NOT NULL LIMIT 1').get()) {
    throw new WorkforceError('bad_request', 'Backup run attribution could not be cleared.');
  }
}
