// Migration 131 (07.12.2026): the person as a task's owner is stored one way – no assignee id, never 'human' (shared/model/
// tasks.ts ownerOf; toTask reads a row an older PC still sends the same way). A rewritten row keeps its place in the sync:
// where the unit index (122) held the old row's hash it gets the new one, so the rewrite is not stamped as a fresh change
// that would overwrite an edit made on a PC that is offline now.
// Owns: that rewrite. Never: touches another column.

import type { Db } from '../database.ts';
import { hashOf } from '../../devices/sync/units.ts';

/** What the sync compares of a task row: every column but its soft ones (devices/sync/tables.ts). */
function compared(db: Db, id: string): Record<string, unknown> {
  const row = { ...db.get<Record<string, unknown>>('SELECT * FROM tasks WHERE id = ?', [id]) };
  delete row.updated_at;
  delete row.client_id;
  return row;
}

export function run(db: Db): void {
  for (const { id } of db.all<{ id: string }>(`SELECT id FROM tasks WHERE assignee_kind = 'human' AND assignee_id = 'human'`)) {
    const before = hashOf(compared(db, id));
    db.run('UPDATE tasks SET assignee_id = NULL WHERE id = ?', [id]);
    db.run(`UPDATE sync_units SET h = ? WHERE kind = 'tasks' AND key = ? AND h = ?`, [hashOf(compared(db, id)), id, before]);
  }
}
