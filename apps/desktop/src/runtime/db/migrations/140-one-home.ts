// Migration 140 (12.12.2026, Rebuild C step 1): one home per fact in a task row.
//  - who asked for it: the new column `requester` (shared/model/tasks.ts requesterOf, each step read against its quest);
//  - the tasks a waiting task comes after: its wait (`waiting_on.ids`) – `depends_on` goes (on a row without a wait it had
//    no effect left);
//  - a timer's time: the to-do's `at` – none in its widget;
//  - the checklist: `ledger.checklist` – a row changed only as lines takes them over.
// An agent's note once on its own waiting task moves into the wait at the watcher's first pass (tasks/wait-note.ts), not here:
// a removed schedule has to travel as a removal. Rows are read by toTask, which reads an older PC's shape the same way. Every row keeps its place in the sync (as 131): the
// new shape is no fresh change that would overwrite an edit made on a PC that is offline now. Safe to run twice.
// Owns: that conversion. Never: touches another column.

import type { Db } from '../database.ts';
import { hashOf } from '../../devices/sync/units.ts';
import { json, toTask } from '../../../shared/model/from-row.ts';
import { requesterOf } from '../../../shared/model/tasks.ts';

type Row = Record<string, unknown>;

const rowOf = (db: Db, id: string): Row => db.get<Row>('SELECT * FROM tasks WHERE id = ?', [id])!;
const hasColumn = (db: Db, name: string) => db.all<{ name: string }>('PRAGMA table_info(tasks)').some((column) => column.name === name);

/** What the sync compares of a task row: every column but its soft ones (devices/sync/tables.ts). */
function compared(row: Row): string {
  const out = { ...row };
  delete out.updated_at;
  delete out.client_id;
  return hashOf(out);
}

/** The stored text of a JSON column when `value` says something else than it holds now; undefined when nothing changes. */
function changedJson(stored: unknown, value: unknown): string | null | undefined {
  const next = value === undefined ? null : JSON.stringify(value);
  const now = stored === null ? null : JSON.stringify(json<unknown>(stored, null));
  return next === now ? undefined : next;
}

export function run(db: Db): void {
  const ids = db.all<{ id: string }>('SELECT id FROM tasks ORDER BY parent_id IS NOT NULL').map((row) => row.id); // quests first
  const before = new Map(ids.map((id) => [id, compared(rowOf(db, id))]));
  if (!hasColumn(db, 'requester')) db.exec('ALTER TABLE tasks ADD COLUMN requester TEXT');
  for (const id of ids) {
    const row = rowOf(db, id);
    const task = toTask(row);
    const set: Array<[string, string | number | null]> = [];
    if (row.requester === null) {
      const quest = task.parentId ? db.get<Row>('SELECT * FROM tasks WHERE id = ?', [task.parentId]) : undefined;
      set.push(['requester', requesterOf(task, quest ? toTask(quest) : undefined)]);
    }
    for (const [column, value] of [['waiting_on', task.waitingOn], ['widget', task.widget], ['ledger', task.ledger]] as const) {
      const next = changedJson(row[column], value);
      if (next !== undefined) set.push([column, next]);
    }
    if (row.at === null && task.at !== undefined) set.push(['at', task.at]);
    if (set.length) db.run(`UPDATE tasks SET ${set.map(([column]) => `"${column}" = ?`).join(', ')} WHERE id = ?`, [...set.map(([, value]) => value), id]);
  }
  if (hasColumn(db, 'depends_on')) db.exec('ALTER TABLE tasks DROP COLUMN depends_on');
  for (const id of ids) db.run(`UPDATE sync_units SET h = ? WHERE kind = 'tasks' AND key = ? AND h = ?`, [compared(rowOf(db, id)), id, before.get(id)!]);
}
