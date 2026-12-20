// tasks.update on a task that already waits or is paused (tools/builtin/tasks.ts, tasks/service.ts update): a call without a
// new wait line keeps the wait as it stands, and one that ends a pause saves everything else it says.
// Owns: these assertions only. Never: real engines or timers.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ctxFor, setup } from './helpers.ts';
import { taskTools } from '../../../src/runtime/tools/builtin/tasks.ts';
import { runToday } from './today.ts';

function quest() {
  const h = setup();
  const t = h.tasks;
  const own = { assigneeId: 'ag_tom', createdBy: 'ag_tom' };
  const q = t.create({ ...own, title: 'Quest', kind: 'quest' });
  const a = t.create({ ...own, title: 'Build', parentId: q.id });
  const b = t.create({ ...own, title: 'Deploy', parentId: q.id, dependsOn: [a.id] });
  const update = (id: string, args: Record<string, unknown>) => runToday(taskTools, 'tasks.update', { id, ...args }, ctxFor(h));
  return { h, t, a, b, update };
}

test('status waiting without a new line keeps the wait on its tasks, which still ends with them', async () => {
  const { t, a, b, update } = quest();
  const before = t.get(b.id)!.waitingOn;
  assert.equal((await update(b.id, { status: 'waiting', notes: 'Needs QA' })).isError, undefined);
  assert.deepEqual(t.get(b.id)!.waitingOn, before);
  assert.equal(t.get(b.id)!.notes, 'Needs QA');
  t.finish(a.id, { status: 'done', summary: 'Built' }, 'ag_tom');
  assert.equal(t.get(b.id)!.status, 'open');
  assert.match(JSON.stringify(await update(b.id, { status: 'waiting' })), /in one line \(waiting\)/);
});

test('status waiting on a paused task leaves it paused', async () => {
  const { t, a, update } = quest();
  const paused = t.pause(a.id, 'human').waitingOn;
  assert.equal((await update(a.id, { status: 'waiting' })).isError, undefined);
  assert.deepEqual(t.get(a.id)!.waitingOn, paused);
});

test('status open ends a pause and saves the rest of the call', async () => {
  const { t, a, update } = quest();
  t.pause(a.id, 'human');
  assert.equal((await update(a.id, { status: 'open', title: 'Build v2', fact: 'Use v2', notes: 'New scope' })).isError, undefined);
  const after = t.get(a.id)!;
  assert.deepEqual([after.status, after.waitingOn, after.title, after.notes, after.ledger.facts], ['open', undefined, 'Build v2', 'New scope', ['Use v2']]);
});

test('ending a pause from a stale revision is refused and stays paused', () => {
  const { t, a } = quest();
  const rev = t.get(a.id)!.rev;
  t.pause(a.id, 'human');
  assert.throws(() => t.update(a.id, { status: 'open', title: 'Stale' }, 'ag_tom', rev), { code: 'conflict' });
  assert.equal(t.get(a.id)!.waitingOn?.on, 'paused');
});
