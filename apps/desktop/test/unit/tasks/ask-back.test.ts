// An ask to the person dropped without their word asks back instead of vanishing (runtime/tasks/ask-back.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { center, company } from '../task-center/fixture.ts';

function setup() {
  const h = center();
  company(h);
  return h;
}

test('an ask to the person dropped by an agent asks back its maker and its quest owner', async () => {
  const h = setup();
  const quest = h.tasks.create({ kind: 'quest', title: 'Release 0.3.22', createdBy: 'ag_mara', assigneeId: 'ag_mara' });
  const ask = h.tasks.create({ title: 'Plug in the signing stick', assigneeKind: 'human', createdBy: 'ag_tom', parentId: quest.id });
  h.db.run('DELETE FROM wakes');
  const dropped = await h.call('ag_tom', 'tasks.update', { id: ask.id, status: 'dropped', result: 'Signing moved to next week' });
  assert.equal(dropped.error, false, dropped.text);
  assert.match(String(dropped.data?.askBack), /was dropped without their answer/);
  const back = h.wakeRows().filter((row) => String(row.note).includes('was dropped'));
  assert.deepEqual(back.map((row) => row.agent_id), ['ag_mara'], 'the quest owner; the dropper reads it in its tool answer');
  assert.equal(back[0].task_id, quest.id);

  const other = h.tasks.create({ title: 'Choose the icon', assigneeKind: 'human', createdBy: 'ag_tom' });
  h.db.run('DELETE FROM wakes');
  h.tasks.finish(other.id, { status: 'dropped', summary: 'Not needed' }, 'ag_mara');
  assert.deepEqual(h.wakeRows().filter((row) => String(row.note).includes('was dropped')).map((row) => row.agent_id), ['ag_tom']);

  const mine = h.tasks.create({ title: 'Call the venue', assigneeKind: 'human', createdBy: 'ag_tom' });
  h.db.run('DELETE FROM wakes');
  h.tasks.finish(mine.id, { status: 'dropped', summary: 'Cannot do it' }, HUMAN_ID);
  assert.equal(h.wakeRows().filter((row) => String(row.note).includes('was dropped')).length, 0, "the person's own decline is no silent drop");
});
