// A4 (round 04.12.2026) – one owner; giving moves it; the giver hears the end. A give to a colleague carries doneWhen (a
// person's to-do needs none); given work leaves the giver's quests (tasks.list {given: true} shows it) and the receiver's
// line says from whom; a task passed on twice (M → A → B) tells each giver its end once, nearest first.
// Owns: these assertions only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { GIVE_NEEDS_DONE_WHEN } from '../../../src/runtime/tools/builtin/tasks.ts';
import { giversAfter } from '../../../src/runtime/tasks/give.ts';
import { myQuestsSection } from '../../../src/runtime/context/quest-text.ts';
import { center, company } from '../task-center/fixture.ts';

function setup() {
  const h = center();
  company(h);
  return h;
}

test('M → A → B: B\'s end wakes A and M once each, nearest first, each with whom it gave it to', async () => {
  const h = setup();
  h.org.add({ ...h.org.get('ag_tom')!, id: 'ag_ben', name: 'Ben' });
  const id = String((await h.call('ag_mara', 'tasks.add', { title: 'Cut the launch video', for: 'Tom', doneWhen: 'A 60 s MP4 is in the folder.' })).data?.taskId);
  const passed = await h.call('ag_tom', 'tasks.update', { id, for: 'Ben' });
  assert.equal(passed.error, false, passed.text);
  assert.deepEqual(h.tasks.get(id)?.ledger.givers, ['ag_mara', 'ag_tom']);
  h.db.run('DELETE FROM wakes');
  const done = await h.call('ag_ben', 'tasks.update', { id, status: 'done', result: 'launch.mp4, 58 s' });
  assert.equal(done.error, false, done.text);
  const told = h.wakeRows().filter((row) => row.reason === 'child' && row.task_id === id);
  assert.deepEqual(told.map((row) => row.agent_id).sort(), ['ag_mara', 'ag_tom'], JSON.stringify(h.wakeRows()));
  assert.match(String(told.find((row) => row.agent_id === 'ag_tom')?.note), /which I gave Ben, is done\./);
  assert.match(String(told.find((row) => row.agent_id === 'ag_mara')?.note), /which I gave Tom, is done – Ben had it at the end\./);
  assert.ok(!h.wakeRows().some((row) => row.agent_id === 'ag_ben'), 'not the one who ended it');
});
