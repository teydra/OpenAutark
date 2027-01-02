// Work handed over by name (tasks/create.ts) and a person's to-do freed by recovery (tasks/depends.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { center, company, scriptedDecisions } from '../task-center/fixture.ts';

function setup() {
  const h = center();
  company(h);
  const wakesOf = (agentId: string) => h.dueRows().filter((row) => row.agent_id === agentId).length;
  return { ...h, wakesOf };
}

test('a wait that names the new agent owner is theirs to move: one assignment, no wait on themselves', async () => {
  const h = setup();
  const give = (title: string, extra: Record<string, unknown> = {}) =>
    h.call('ag_mara', 'tasks.add', { title, for: 'Tom', doneWhen: 'Checked', waiting: 'Tom: check it', ...extra });
  const review = h.tasks.get((await give('Review')).data!.taskId as string)!;
  assert.deepEqual([review.status, review.waitingOn, h.wakesOf('ag_tom')], ['open', undefined, 1]);

  const draft = h.tasks.create({ title: 'Draft', assigneeId: 'ag_lea', createdBy: 'ag_lea' });
  h.db.run('DELETE FROM wakes');
  const later = h.tasks.get((await give('Cut', { after: [draft.id] })).data!.taskId as string)!;
  assert.deepEqual([later.status, later.waitingOn?.on, h.wakesOf('ag_tom')], ['waiting', 'task', 0], 'what it comes after stays');
  h.tasks.finish(draft.id, { status: 'done', summary: 'Drafted' }, 'ag_lea');
  assert.deepEqual([h.tasks.get(later.id)!.status, h.wakesOf('ag_tom')], ['open', 1]);
});
