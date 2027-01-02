// The open work a line is about (src/runtime/tasks/related.ts, Quests round 20.11.2026): a to-do's words find its quest, a
// lone to-do is found by its own words, finished work stays out ("Only me" work counts like any other), skip and limit, changes are
// read at the next call (new to-do, new title, a finished quest), kinds, and the per-call cost for 500 unfinished tasks.
// Owns: these assertions only. Never: the task service (rows are written as the 110 schema has them).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate } from '../../../src/runtime/db/migrate.ts';
import { relatedWork } from '../../../src/runtime/tasks/related.ts';

const T = 1_700_000_000_000;

interface Row { id: string; kind?: 'quest' | 'todo'; parent?: string; title: string; notes?: string; status?: string; owner?: string; by?: string; private?: boolean; ledger?: object; doneWhen?: string }

function setup(rows: Row[]) {
  const db = new Db(':memory:');
  migrate(db);
  for (const row of rows) add(db, row);
  return { db, s: { db } }; // one services object: the index lives as long as it (WeakMap)
}

function add(db: Db, row: Row): void {
  db.run(`INSERT INTO tasks (id, kind, parent_id, title, notes, status, assignee_kind, assignee_id, created_by, done_when, ledger, private, rev, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`, [row.id, row.kind ?? 'todo', row.parent ?? null, row.title, row.notes ?? '', row.status ?? 'open',
    row.owner === 'human' ? 'human' : 'agent', row.owner === 'human' ? null : row.owner ?? 'ag_ava', row.by ?? 'human', row.doneWhen ?? null,
    JSON.stringify(row.ledger ?? {}), row.private ? 1 : 0, T, T]);
}

const QUESTS: Row[] = [
  { id: 'task_release', kind: 'quest', title: 'Release 0.4', owner: 'ag_ava', doneWhen: 'Installer on the website' },
  { id: 'task_sign', parent: 'task_release', title: 'Windows-Installer signieren', owner: 'ag_ava' },
  { id: 'task_notes', parent: 'task_release', title: 'Release-Notes schreiben', owner: 'ag_ben', status: 'done' },
  { id: 'task_books', kind: 'quest', title: 'Buchhaltung November', owner: 'ag_cleo', ledger: { facts: ['Belege kommen per Mail von Larsen'] } },
  { id: 'task_invoice', parent: 'task_books', title: 'Rechnung an Larsen Marine', owner: 'human' },
  { id: 'task_call', title: 'Zahnarzt anrufen', owner: 'human' },
  { id: 'task_old', kind: 'quest', title: 'Signatur-Zertifikat kaufen', status: 'done' },
];

const ids = (hits: Array<{ id: string }>) => hits.map((hit) => hit.id);

test("a to-do's words find its quest; a lone to-do is found by its own words; finished work is none", () => {
  const { s } = setup(QUESTS);
  assert.deepEqual(ids(relatedWork(s, 'Die Signierung unter Windows klappt nicht')), ['task_release']);
  assert.deepEqual(ids(relatedWork(s, 'neue Rechnungen von Larsen')), ['task_books']);
  assert.deepEqual(ids(relatedWork(s, 'Release-Notes')), ['task_release'], "a finished to-do's title still says what its quest is about");
  assert.deepEqual(ids(relatedWork(s, 'Belege per Mail')), ['task_books'], 'facts count');
  assert.deepEqual(ids(relatedWork(s, 'Installer website')), ['task_release'], 'done-when counts');
  assert.deepEqual(ids(relatedWork(s, 'beim Zahnarzt')), ['task_call']);
  assert.deepEqual(relatedWork(s, 'Zertifikat kaufen'), [], 'a finished quest is no open work');
  assert.deepEqual(relatedWork(s, '   '), []);
});
