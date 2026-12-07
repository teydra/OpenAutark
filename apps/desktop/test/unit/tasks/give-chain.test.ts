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

test('a give to a colleague without doneWhen is refused – on add and on update; the person\'s to-do and my own need none', async () => {
  const h = setup();
  const add = await h.call('ag_mara', 'tasks.add', { title: 'Cut the launch video', for: 'Tom' });
  assert.equal(add.error, true);
  assert.equal(add.text, GIVE_NEEDS_DONE_WHEN);
  const team = await h.call('ag_mara', 'tasks.add', { title: 'Cut the launch video', for: 'team' });
  assert.equal(team.text, GIVE_NEEDS_DONE_WHEN, '"team" lands on a colleague too');
  assert.equal((await h.call('ag_mara', 'tasks.add', { title: 'Call the venue', for: 'person' })).error, false, 'the person\'s needs none');
  const mine = await h.call('ag_mara', 'tasks.add', { title: 'Plan the launch' });
  assert.equal(mine.error, false);
  const id = String(mine.data?.taskId);
  const give = await h.call('ag_mara', 'tasks.update', { id, for: 'Lea' });
  assert.equal(give.error, true);
  assert.equal(give.text, GIVE_NEEDS_DONE_WHEN);
  assert.equal(h.tasks.get(id)?.assigneeId, 'ag_mara', 'nothing moved');
  const withIt = await h.call('ag_mara', 'tasks.update', { id, for: 'Lea', doneWhen: 'The launch plan is in the shared folder.' });
  assert.equal(withIt.error, false, withIt.text);
  assert.equal(h.tasks.get(id)?.assigneeId, 'ag_lea');
  assert.match(String(withIt.data?.given), /^Lea owns it now – it left my quests \(a list further up in this session is older\)\. I hear how it ends; tasks\.list \{given: true\} shows it\.$/);
  const own = await h.call('ag_mara', 'tasks.add', { title: 'Plan the press kit' });
  const plain = await h.call('ag_mara', 'tasks.update', { id: String(own.data?.taskId), title: 'Plan the press kit early' });
  assert.equal(plain.data?.given, undefined, 'no give, no `given`');
});

test('given work leaves my quests – one count line, tasks.list {given: true} shows it; the receiver\'s line says from whom', async () => {
  const h = setup();
  const given = await h.call('ag_mara', 'tasks.add', { title: 'Cut the launch video', for: 'Tom', doneWhen: 'A 60 s MP4 is in the folder.' });
  assert.equal(given.error, false, given.text);
  const id = String(given.data?.taskId);
  const mara = myQuestsSection(h.s, 'ag_mara', 'UTC');
  assert.doesNotMatch(mara, /Cut the launch video/);
  assert.match(mara, /Given away: 1 open \(tasks\.list \{given: true\}\)\./);
  const list = await h.call('ag_mara', 'tasks.list', { given: true });
  assert.match(list.text, new RegExp(`^- ${id} · Tom · open since .* · Cut the launch video`));
  assert.equal((await h.call('ag_lea', 'tasks.list', { given: true })).text, 'I gave away nothing that is still open.');
  assert.match(myQuestsSection(h.s, 'ag_tom', 'UTC'), new RegExp(`- ${id} · open since .* · Cut the launch video · from Mara`));
});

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

test('the chain: each giver once, the nearest last, five at most; work made for oneself was given by nobody; the runtime hands nothing on', () => {
  const task = (createdBy: string, assigneeId: string, givers?: string[]) => ({ createdBy, assigneeKind: 'agent' as const, assigneeId, ledger: givers ? { givers } : {} });
  assert.deepEqual(giversAfter(task('ag_mara', 'ag_tom'), 'ag_tom'), ['ag_mara', 'ag_tom']);
  assert.deepEqual(giversAfter(task('ag_tom', 'ag_tom'), 'ag_tom'), ['ag_tom'], 'my own work: I am its first giver');
  assert.deepEqual(giversAfter(task('ag_mara', 'ag_tom', ['ag_mara', 'ag_tom', 'ag_lea']), 'ag_tom'), ['ag_mara', 'ag_lea', 'ag_tom'], 'once, at its newest place');
  assert.deepEqual(giversAfter(task('a', 'f', ['a', 'b', 'c', 'd', 'e']), 'f'), ['b', 'c', 'd', 'e', 'f']);
  assert.deepEqual(giversAfter(task(HUMAN_ID, 'ag_tom'), 'system'), [HUMAN_ID]);
});
