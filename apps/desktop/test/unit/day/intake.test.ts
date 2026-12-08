// The one intake of a person's line (runtime/tasks/quick.ts, Quests round 20.11.2026; task router 07.12.2026): a line that
// names nobody is placed at once by the router (here the only agent); "Only me" or a confirmed time keeps it the person's
// own to-do and wakes nobody; a retry makes nothing twice; Send to… hands the line straight to an agent.
// Owns: checks of that flow only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { agent, dayFixture } from './fixture.ts';

const EVENING = Date.parse('2026-10-26T21:30:00Z'); // Monday 22:30 in Berlin
const secretary = () => agent('ag_sec', 'Sara', { role: 'Secretary', template: 'secretary', mode: 'secretary', createdAt: 1 });

test('a line that names nobody is placed at once, its owner woken once on it', async () => {
  const f = dayFixture({ now: EVENING });
  f.org.add(secretary());
  const { task } = await f.line({ text: 'Steuern machen\nmit allen Belegen' });
  assert.deepEqual([task.title, task.notes, task.kind, task.assigneeKind, task.assigneeId, task.conversationId], ['Steuern machen', 'mit allen Belegen', 'todo', 'agent', 'ag_sec', undefined]);
  const wakes = f.wakes.list('ag_sec');
  assert.equal(wakes.length, 1);
  assert.equal(wakes[0].taskId, task.id, 'woken on the task');
});

test('"Only me": the line stands at once as the person\'s own to-do, at the time and in the quest they chose; nobody is woken', async () => {
  const f = dayFixture({ now: EVENING });
  f.org.add(secretary());
  const quest = f.tasks.create({ kind: 'quest', title: 'Umzug', doneWhen: 'Wir wohnen in der neuen Wohnung', assigneeKind: 'human', createdBy: HUMAN_ID });
  const at = Date.parse('2026-10-27T08:00:00Z');
  const { task } = await f.line({ text: 'Umzugswagen buchen\nmit Fahrer', at, minutes: 45, quest: quest.id, private: true });
  assert.deepEqual([task.title, task.notes, task.assigneeKind, task.widget?.type, task.private, task.conversationId], ['Umzugswagen buchen', 'mit Fahrer', 'human', 'confirm', true, undefined]);
  assert.deepEqual([task.parentId, task.at, task.minutes], [quest.id, at, 45]);
  await f.line({ text: 'Zahnarzt', at });
  assert.equal(f.wakes.list('ag_sec').length, 0, 'a line that stays theirs is sorted by nobody');
});

test('a retry makes nothing twice; an empty or too long line is refused', async () => {
  const f = dayFixture({ now: EVENING });
  f.org.add(secretary());
  const first = await f.line({ text: 'Bank', clientId: 'c1' });
  const again = await f.line({ text: 'Bank', clientId: 'c1' });
  assert.equal(again.task.id, first.task.id);
  await assert.rejects(f.line({ text: '   ' }));
  await assert.rejects(f.line({ text: 'x'.repeat(9000) }));
});

test('"Only me" by default with "AI helps" off (Settings › day.aiHelps); the line\'s own choice wins either way', async () => {
  const f = dayFixture({ now: EVENING });
  f.org.add(secretary());
  f.setDay({ aiHelps: false });
  assert.equal((await f.line({ text: 'Steuerberater anrufen' })).task.private, true, 'the default');
  assert.equal((await f.line({ text: 'Rechnung schreiben', private: false })).task.private, undefined, 'an explicit false');
  f.setDay({ aiHelps: true });
  assert.equal((await f.line({ text: 'Rechnung prüfen' })).task.private, undefined);
  assert.equal((await f.line({ text: 'Zahnarzt', private: true })).task.private, true);
});

test('without any agent the to-do stays the person\'s; Send to… hands it to an agent – a time into its notes, no `at`', async () => {
  const f = dayFixture({ now: EVENING });
  const { task } = await f.line({ text: 'Rasen mähen' });
  assert.equal(task.assigneeKind, 'human');
  f.org.add(agent('ag_tom', 'Tom'));
  const handed = await f.line({ text: 'Schnitt fertig machen', target: { kind: 'agent', id: 'ag_tom' } });
  assert.deepEqual([handed.task.assigneeKind, handed.task.assigneeId], ['agent', 'ag_tom']);
  const timed = await f.line({ text: 'Video hochladen', at: Date.parse('2026-10-27T14:00:00Z'), target: { kind: 'agent', id: 'ag_tom' } });
  assert.equal(timed.task.at, undefined, 'agent work has no time of its own');
  assert.match(timed.task.notes, /^Time the person gave it: Tue 27 Oct 15:00$/m, 'the person\'s time stays, in the zone of the day');
});
