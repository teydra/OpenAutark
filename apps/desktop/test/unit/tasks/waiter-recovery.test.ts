// A wait on a task whose completion came in by sync ends at recovery (tasks/depends.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { center, company } from '../task-center/fixture.ts';
import { TaskOwnership } from '../../../src/runtime/tasks/ownership.ts';

test('a waiter left behind by a synced completion resumes at recovery', () => {
  const h = center();
  company(h);
  const first = h.tasks.create({ title: 'Sign package', assigneeId: 'ag_lea', createdBy: 'ag_lea' });
  const next = h.tasks.create({ title: 'Publish package', assigneeId: 'ag_tom', createdBy: 'ag_tom', dependsOn: [first.id] });
  h.db.run("UPDATE tasks SET status = 'done' WHERE id = ?", [first.id]);
  h.db.run('DELETE FROM wakes');
  new TaskOwnership(h.s).recover();
  assert.equal(h.tasks.get(next.id)?.status, 'open');
  assert.ok(h.wakeRows().some((row) => row.agent_id === 'ag_tom' && row.task_id === next.id));
});
