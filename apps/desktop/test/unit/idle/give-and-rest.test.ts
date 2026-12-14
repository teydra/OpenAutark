// End to end: a lead gives a task with its outcome line and rests; the receiver stops with the work open – nothing wakes it by
// itself –, finishes; the lead is woken once with the result – through the real task service, dispatcher, wake queue and
// clock on fake timers (test/unit/dispatcher/fakes.ts).
// Owns: these assertions only. Never: real engines or timers.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agent } from '../chat/harness.ts';
import { flush, openWakes, setup } from '../dispatcher/fakes.ts';
import { myQuestsSection } from '../../../src/runtime/context/quest-text.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';

const DAY = 86_400_000;

test('a lead gives and rests; the receiver stops with the work open and nothing nags it; it finishes; the lead hears the end once', async () => {
  const h = setup(); // Sat 17 Oct 2026 09:00 UTC
  h.org.add(agent('ag_ida', 'Ida'));
  h.org.add(agent('ag_tom', 'Tom', { managerId: 'ag_ida' }));
  h.dispatcher.start();
  const turnOf = (id: string) => h.executor.calls.filter((call) => call.request.agentId === id && !call.done).at(-1);

  // The person gives Ida the work; her turn runs on it.
  const task = h.tasks.create({ title: 'Write the release notes', doneWhen: 'docs/release.md lists every change of 4.2', assigneeKind: 'agent', assigneeId: 'ag_ida', createdBy: HUMAN_ID });
  await flush();
  const ida = turnOf('ag_ida');
  assert.equal(ida?.request.taskId, task.id);

  // Ida gives it to Tom and rests.
  await h.tasks.give(task.id, 'ag_tom', 'ag_ida');
  h.clock.advance(1_000);
  ida!.finish();
  await flush();
  assert.deepEqual(openWakes(h.db).filter((wake) => wake.agent_id === 'ag_ida'), [], 'given away: nothing wakes Ida');
  const idaQuests = myQuestsSection(h.services, 'ag_ida', 'UTC');
  assert.ok(!idaQuests.includes(`${task.id} ·`), `the task left Ida's quests:\n${idaQuests}`);
  assert.match(idaQuests, /Given away: 1 open \(tasks\.list \{given: true\}\)\./);

  // Tom was woken on it; his quests say from whom. He stops without the mark.
  const tom = turnOf('ag_tom');
  assert.equal(tom?.request.taskId, task.id, 'the give woke Tom on the task');
  assert.match(myQuestsSection(h.services, 'ag_tom', 'UTC'), new RegExp(`${task.id} .*Write the release notes · from Ida`));
  h.clock.advance(1_000);
  tom!.finish();
  await flush();
  assert.deepEqual(openWakes(h.db), [], 'open work without a time: no wake is armed');
  h.clock.advance(DAY);
  await flush();
  assert.equal(h.executor.calls.length, 2, 'and none comes a day later');

  h.tasks.finish(task.id, { status: 'done', summary: 'docs/release.md lists the 14 changes of 4.2.' }, 'ag_tom');
  await flush();

  // Ida is woken once with the result.
  const told = h.executor.calls.filter((call) => call.request.agentId === 'ag_ida');
  assert.equal(told.length, 2, 'Ida ran twice: her own turn and the end');
  const note = told[1].request.notes.map((item) => item.text).join('\n');
  assert.match(note, new RegExp(`"Write the release notes" \\(${task.id}\\), which I gave Tom, is done\\.`));
  assert.match(note, /14 changes of 4\.2/);
  told[1].finish();
  await flush();
  assert.deepEqual(openWakes(h.db), []);
  assert.doesNotMatch(myQuestsSection(h.services, 'ag_ida', 'UTC'), /Given away/, 'nothing given away is open any more');
});
