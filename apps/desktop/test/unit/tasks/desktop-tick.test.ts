// The Tasks row action at the handler boundary, with invented tasks and the in-memory task store.
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { register } from '../../../src/runtime/rpc/handlers/tasks.ts';
import { methodList } from '../../../src/runtime/rpc/handlers/rpc-methods.ts';
import { sessionInfo } from '../../../src/runtime/rpc/handlers/session.ts';
import { HandlerTable, type HandlerContext } from '../../../src/runtime/rpc/table.ts';
import type { ClientScope } from '../../../src/shared/api/protocol.ts';
import { tickRow } from '../../../src/shared/model/task-check.ts';
import type { Task, TaskView } from '../../../src/shared/model/tasks.ts';
import { agent, harness } from '../chat/harness.ts';

const desktop = { kind: 'owner', desktop: true, person: true } as const;
const method = 'todos.tickDesktop';
const table = new HandlerTable();
register(table);
const check = table.get(method)!.handler;
const hour = 3_600_000;

function fixture(t: TestContext, fields: Partial<Task> = {}) {
  const h = harness();
  t.after(() => h.db.close());
  h.org.add(agent('ag_unit', 'Unit'));
  const now = h.clock.now();
  const task: Task = {
    id: 'task_sample', kind: 'todo', assigneeKind: 'human', createdBy: 'human', title: 'Pack samples', notes: '',
    createdAt: now, updatedAt: now, rev: 0, priority: 0, sort: 0, status: 'open', ledger: {}, ...fields,
  };
  h.tasks.repo.insert(task);
  const ctx = { services: h.services, scope: desktop, signal: new AbortController().signal } as HandlerContext;
  const row = { ...tickRow(task), clientId: 'tap-one' };
  const submit = (params: unknown = row, context = ctx) => check(params as never, context) as TaskView;
  const state = () => ({
    task: h.tasks.require(task.id), writes: h.db.get('SELECT total_changes() AS n'),
    events: h.events.length, notices: h.notified.length, wakes: h.wakeRows(), urgent: h.urgent.length,
  });
  const denied = (code: string, params: unknown = row, context = ctx) => {
    const before = state();
    assert.throws(() => submit(params, context), { code });
    assert.deepEqual(state(), before);
  };
  return { ...h, ctx, task, row, submit, denied };
}

test('the current owner row completes once and publishes the committed result', (t) => {
  const h = fixture(t);
  const published: unknown[] = [];
  h.bus.on('task.upserted', view => published.push([h.db.raw.isTransaction, h.tasks.require(view.id).status, view.rev]));
  const done = h.submit();
  assert.equal(done.status, 'done');
  assert.equal(done.result?.summary, 'Done');
  assert.equal(done.result?.verification, 'reported_by_human');
  assert.equal(done.ledger.changes?.at(-1)?.by, 'human');
  assert.deepEqual(published, [[false, 'done', 1]]);
  h.denied('conflict');
});

test('wrong owner, non-checkbox rows and stale or missing values leave no writes or effects', (t) => {
  for (const other of [{ assigneeId: 'per_other' }, { assigneeKind: 'agent', assigneeId: 'ag_unit' }, { assigneeKind: 'team' }] as const) {
    fixture(t, other).denied('forbidden');
  }
  fixture(t, { kind: 'quest' }).denied('conflict');
  fixture(t, { widget: { type: 'choice' } }).denied('forbidden');
  fixture(t, { createdBy: 'ag_unit', widget: { type: 'confirm' } }).denied('forbidden');
  fixture(t, { ledger: { repeat: 'daily' } }).denied('conflict');
  const h = fixture(t, { rev: 7 });
  h.denied('not_found', { ...h.row, id: 'task_missing' });
  h.denied('conflict', { ...h.row, rev: 6 });
  for (const key of Object.keys(h.row)) {
    const partial: Record<string, unknown> = { ...h.row };
    delete partial[key];
    h.denied('bad_request', partial);
  }
  for (const rev of [null, -1, 0.5, '7', Number.MAX_SAFE_INTEGER]) h.denied('bad_request', { ...h.row, rev });
});

test('a repeating timer advances once, posts one receipt per round and wakes its author only on the first', (t) => {
  const at = Date.UTC(2031, 4, 8, 10);
  const h = fixture(t, {
    createdBy: 'ag_unit', at, ledger: { repeat: '2h' },
    widget: { type: 'timer', label: 'Pack samples', at: new Date(at).toISOString(), repeat: '2h' },
  });
  h.clock.set(at);
  const lines: unknown[] = [];
  const line = h.tasks.line.bind(h.tasks);
  h.tasks.line = (task, note, by) => {
    lines.push([h.db.raw.isTransaction, h.tasks.require(task.id).at, note.details?.round]);
    line(task, note, by);
  };
  const next = h.submit();
  assert.deepEqual([next.status, next.rev, next.at, next.ledger.doneCount, next.ledger.answeredAt], ['open', 1, at + 2 * hour, 1, at]);
  assert.equal(next.widget?.at, new Date(next.at!).toISOString());
  assert.deepEqual(lines, [[false, next.at, 1]]);
  assert.deepEqual(h.wakeRows().map(w => w.reason), ['message']);
  const current = { ...tickRow(next), clientId: 'tap-two' };
  h.denied('conflict', current); // the second tap is too soon
  h.clock.advance(2 * hour); // outside the old double-tap window
  h.denied('conflict'); // the old row
  for (const mismatch of [{ at }, { at: null }, { doneCount: 0 }, { repeatFrom: at }, { repeat: null }, { repeat: 'daily' }]) {
    h.denied('conflict', { ...current, ...mismatch }); // same id and revision
  }
  assert.equal(lines.length, 1);
  h.db.run('DELETE FROM wakes');
  const later = h.submit(current);
  assert.deepEqual([later.at, later.ledger.doneCount], [at + 4 * hour, 2]);
  assert.equal(lines.length, 2);
  assert.deepEqual(h.chats.messages(h.task.id).filter(m => m.kind === 'answer').map(m => m.meta.answer?.blockKey),
    ['task_sample@1', 'task_sample@2']);
  assert.deepEqual(h.wakeRows(), []);
});

test('a lost save makes no room, line, receipt, task event or wake, even for a repeat', (t) => {
  for (const fields of [{}, { at: Date.UTC(2031, 4, 8), ledger: { repeat: 'daily' } }]) {
    const h = fixture(t, { ...fields, createdBy: 'ag_unit', rev: 4 });
    const attempts: unknown[] = [];
    h.tasks.repo.save = (_task, rev) => { attempts.push([h.db.raw.isTransaction, rev]); return false; };
    h.denied('conflict');
    assert.deepEqual(attempts, [[true, 4]]);
  }
});
