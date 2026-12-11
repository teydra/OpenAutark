// End to end (round 04.12.2026, DESIGN P8): a lead gives a task with its outcome line, writes <idle/> and rests; the receiver
// stops without the mark, its check-in asks after half an hour, it finishes; the lead is woken once with the result – through
// the real task service, dispatcher, wake queue and scheduler on fake timers (test/unit/dispatcher/fakes.ts).
// Owns: these assertions only. Never: real engines or timers.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agent } from '../chat/harness.ts';
import { flush, setup } from '../dispatcher/fakes.ts';
import { checkInOf } from '../../../src/runtime/idle/check-in.ts';
import { myQuestsSection } from '../../../src/runtime/context/quest-text.ts';
import { ORIGINS } from '../../../src/shared/model/origin.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';

const MIN = 60_000;

test('a lead gives and rests; the receiver forgets the mark, is asked after half an hour, finishes; the lead hears the end once', async () => {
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
  ida!.finish({ idle: true, worked: true });
  await flush();
  assert.equal(checkInOf(h.services.wakes, 'ag_ida'), undefined, 'given away and idle: no check-in for Ida');
  const idaQuests = myQuestsSection(h.services, 'ag_ida', 'UTC');
  assert.ok(!idaQuests.includes(`${task.id} ·`), `the task left Ida's quests:\n${idaQuests}`);
  assert.match(idaQuests, /Given away: 1 open \(tasks\.list \{given: true\}\)\./);

  // Tom was woken on it; his quests say from whom. He stops without the mark.
  const tom = turnOf('ag_tom');
  assert.equal(tom?.request.taskId, task.id, 'the give woke Tom on the task');
  assert.match(myQuestsSection(h.services, 'ag_tom', 'UTC'), new RegExp(`${task.id} .*Write the release notes · from Ida`));
  h.clock.advance(1_000);
  tom!.finish({ idle: false, worked: true });
  await flush();
  const checkIn = checkInOf(h.services.wakes, 'ag_tom');
  assert.equal(checkIn?.at, h.clock.now() + 30 * MIN, 'asked after half an hour');
  assert.match(checkIn!.note, new RegExp(`^Still open with nothing set to bring me back: \\[\\[tasks 3 ${task.id}:open\\]\\]`)); // a reference: its title is read at delivery

  // The check-in wakes Tom on the task; he finishes it and rests.
  h.clock.advance(checkIn!.at - h.clock.now());
  h.timers.fire();
  await flush();
  const asked = turnOf('ag_tom');
  assert.equal(asked?.request.origin?.source, ORIGINS.checkIn.source);
  assert.equal(asked?.request.taskId, task.id);
  h.tasks.finish(task.id, { status: 'done', summary: 'docs/release.md lists the 14 changes of 4.2.' }, 'ag_tom');
  h.clock.advance(1_000);
  asked!.finish({ idle: true, worked: true });
  await flush();
  assert.equal(checkInOf(h.services.wakes, 'ag_tom'), undefined, 'done and idle: no check-in for Tom');

  // Ida is woken once with the result.
  const told = h.executor.calls.filter((call) => call.request.agentId === 'ag_ida');
  assert.equal(told.length, 2, 'Ida ran twice: her own turn and the end');
  const note = told[1].request.notes.map((item) => item.text).join('\n');
  assert.match(note, new RegExp(`"Write the release notes" \\(${task.id}\\), which I gave Tom, is done\\.`));
  assert.match(note, /14 changes of 4\.2/);
  told[1].finish({ idle: true });
  await flush();
  assert.equal(checkInOf(h.services.wakes, 'ag_ida'), undefined);
  assert.doesNotMatch(myQuestsSection(h.services, 'ag_ida', 'UTC'), /Given away/, 'nothing given away is open any more');
});
