// tasks.update with quest (tools/builtin/tasks.ts, tasks/service.ts update, tasks/quests.ts checkMove): a top-level to-do
// named as the place becomes a quest once the move stands; a refused move changes nothing.
// Owns: these assertions only. Never: real engines or timers.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ctxFor, setup } from './helpers.ts';
import { taskTools } from '../../../src/runtime/tools/builtin/tasks.ts';
import { runToday } from './today.ts';

function two() {
  const h = setup();
  const t = h.tasks;
  const own = { assigneeId: 'ag_tom', createdBy: 'ag_tom' };
  const move = t.create({ ...own, title: 'Move' });
  const target = t.create({ ...own, title: 'Target' });
  const update = async (id: string, args: Record<string, unknown>) => {
    try { return JSON.stringify(await runToday(taskTools, 'tasks.update', { id, ...args }, ctxFor(h))); } catch (error) { return (error as Error).message; }
  };
  const unchanged = () => assert.deepEqual([t.get(move.id)!.kind, t.get(move.id)!.parentId, t.get(target.id)!.kind], ['todo', undefined, 'todo']);
  return { t, move, target, update, unchanged };
}

test('a to-do named as its own place is refused and stays a to-do', async () => {
  const { move, update, unchanged } = two();
  assert.match(await update(move.id, { quest: move.id }), /cannot go into itself/);
  unchanged();
});

test('a move refused for its blank wait leaves both as they were', async () => {
  const { move, target, update, unchanged } = two();
  assert.match(await update(move.id, { quest: target.id, waiting: ' ' }), /"isError":true/);
  unchanged();
});

test('a move refused for its dependency leaves both as they were', async () => {
  const { move, target, update, unchanged } = two();
  assert.match(await update(move.id, { quest: target.id, after: [target.id] }), /cannot come after/);
  unchanged();
});

test('a move into a closed to-do leaves it a to-do', async () => {
  const { t, move, target, update, unchanged } = two();
  t.finish(target.id, { status: 'done', summary: 'Done' }, 'ag_tom');
  assert.match(await update(move.id, { quest: target.id }), /closed/);
  unchanged();
});

test('a move that stands makes its top-level destination a quest', async () => {
  const { t, move, target, update } = two();
  assert.doesNotMatch(await update(move.id, { quest: target.id }), /isError/);
  assert.equal(t.get(move.id)!.parentId, target.id);
  assert.equal(t.get(target.id)!.kind, 'quest');
  assert.deepEqual(t.get(target.id)!.steps.map((step) => step.title), ['Move']);
});
