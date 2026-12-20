// Round 84 (I, J): tasks.add reuses my open to-do for the same person only when it is a to-do with the same title
// (compared in JavaScript, so "Überweisung" matches itself) – a quest of that title never swallows a new to-do.
// Owns: these assertions only. Never: a real database file or engines.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { taskTools } from '../../../src/runtime/tools/builtin/tasks.ts';

const add = taskTools.find((tool) => tool.name === 'tasks.save')!;

/** How many to-dos tasks.add creates for `title` while one open row of `kind` and title `stored` stands for the person. */
async function creates(stored: string, kind: string, title: string): Promise<number> {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE tasks(id,created_by,assignee_kind,assignee_id,status,parent_id,title,widget,kind,rev,private,notes,done_when,ledger)');
  db.prepare("INSERT INTO tasks VALUES ('old','Lead','human',NULL,'open',NULL,?,NULL,?,1,0,'',NULL,'{}')").run(stored, kind);
  const old = { id: 'old', title: stored, kind, createdBy: 'Lead', assigneeKind: 'human', status: 'open', priority: 0, rev: 1, ledger: {} };
  let made = 0;
  const services = {
    now: Date.parse('2026-03-28T01:30Z'),
    clock: { now: () => Date.parse('2026-03-28T01:30Z') },
    settings: { get: () => ({ profile: { timezone: 'Europe/Vienna' } }) },
    org: { get: (id: string) => ({ id, name: id }) },
    db: { get: (sql: string, params: unknown[] = []) => db.prepare(sql).get(...(params as never[])), all: (sql: string, params: unknown[] = []) => db.prepare(sql).all(...(params as never[])) },
    tasks: {
      get: (id: string) => (id === 'old' ? old : undefined),
      createTo: async () => { made++; return { ...old, id: 'new', kind: 'todo' }; },
    },
  };
  try {
    const result = await add.run({ title, for: 'person', quest: 'none' }, { services, agent: { id: 'Lead' }, runId: 'probe' } as never);
    assert.match(JSON.stringify(result), /taskId/);
  } finally { db.close(); }
  return made;
}

test('the same to-do with a non-ASCII title is made once', async () => {
  assert.equal(await creates('Überweisung', 'todo', 'Überweisung'), 0);
  assert.equal(await creates('Überweisung', 'todo', '  überweisung '), 0);
});

test('a quest with the same title does not swallow a new to-do', async () => {
  assert.equal(await creates('Invoice', 'quest', 'Invoice'), 1);
});

test('a real matching to-do is still deduplicated, a different title is not', async () => {
  assert.equal(await creates('Invoice', 'todo', 'invoice'), 0);
  assert.equal(await creates('Invoice', 'todo', 'Receipt'), 1);
});
