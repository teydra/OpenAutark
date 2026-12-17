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

test('the router picking the one a wait names hands it to them; a wait on someone else stays', async () => {
  for (const [named, expected] of [['Tom', ['open', undefined, 1]], ['Lea', ['waiting', 'ag_lea', 1]]] as const) {
    const h = center({ decisions: scriptedDecisions((r) => ({ choice: r.options!.find((option) => option.startsWith('Tom –'))!, confidence: 1, by: 'test' })) });
    company(h);
    const row = await h.call('ag_mara', 'tasks.add', { title: 'Review', for: 'team', doneWhen: 'Checked', waiting: `${named}: check it` });
    const task = h.tasks.get(row.data!.taskId as string)!;
    const wakes = h.dueRows().filter((r) => r.agent_id === 'ag_tom' && r.task_id === task.id).length;
    assert.deepEqual([task.assigneeId, task.status, task.waitingOn?.who, wakes], ['ag_tom', ...expected]);
  }
});

test('a person’s to-do freed by a synced end notifies them once, with how it ended', () => {
  for (const [how, words] of [['done', '"Draft" is done.'], ['dropped', '"Draft" was dropped.']]) {
    const h = setup();
    const draft = h.tasks.create({ title: 'Draft', assigneeId: 'ag_lea', createdBy: 'ag_lea' });
    const review = h.tasks.create({ title: 'Review', assigneeKind: 'human', createdBy: 'ag_lea', dependsOn: [draft.id] });
    const notices = () => h.notified.filter((n) => n.taskId === review.id).map((n) => [n.title, n.body]);
    assert.deepEqual(notices(), []);
    h.db.run('UPDATE tasks SET status = ? WHERE id = ?', [how, draft.id]);
    h.ownership.recover();
    h.ownership.recover();
    assert.equal(h.tasks.get(review.id)!.status, 'open');
    assert.deepEqual(notices(), [['Ready: Review', words]]);
  }
});
