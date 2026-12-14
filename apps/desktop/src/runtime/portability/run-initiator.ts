// Owns: clearing and verifying private run attribution on portable copies before publication.
import type { DatabaseSync } from 'node:sqlite';
import { WorkforceError } from '../../shared/errors.ts';

export function scrubInitiators(db: DatabaseSync): void {
  if (db.prepare("SELECT 1 FROM main.sqlite_schema WHERE name = 'initiator_insertions' COLLATE NOCASE").get()) {
    db.exec('DELETE FROM main.initiator_insertions');
    if (db.prepare('SELECT 1 FROM main.initiator_insertions LIMIT 1').get()) {
      throw new WorkforceError('bad_request', 'Backup source identities could not be cleared.');
    }
  }
  // Legacy copies may lack runs or some columns. Include generated/hidden columns
  // and require complete metadata for an existing table before assuming absence.
  if (!db.prepare("SELECT 1 FROM main.sqlite_schema WHERE name = 'runs' COLLATE NOCASE AND type IN ('table','view')").get()) return;
  const table = db.prepare("PRAGMA main.table_list('runs')").get();
  const columns = db.prepare("PRAGMA main.table_xinfo('runs')").all();
  if (table?.type !== 'table' || !columns.length || table.ncol !== columns.length ||
      columns.some(column => typeof column.name !== 'string')) {
    throw new WorkforceError('bad_request', 'Backup run schema could not be verified.');
  }
  const names = ['initiator_person_id', 'initiator_message_id', 'initiator_message_seq', 'initiator_content_hash'];
  const present = names.filter(name => columns.some(column => String(column.name).toLowerCase() === name));
  if (!present.length) return;
  if (columns.some(column => present.includes(String(column.name).toLowerCase()) && column.hidden !== 0)) {
    throw new WorkforceError('bad_request', 'Backup run schema could not be verified.');
  }
  const dirty = present.map(name => `${name} IS NOT NULL`).join(' OR ');
  db.exec(`UPDATE main.runs SET ${present.map(name => `${name} = NULL`).join(', ')} WHERE ${dirty}`);
  if (db.prepare(`SELECT 1 FROM main.runs WHERE ${dirty} LIMIT 1`).get()) {
    throw new WorkforceError('bad_request', 'Backup run attribution could not be cleared.');
  }
}
