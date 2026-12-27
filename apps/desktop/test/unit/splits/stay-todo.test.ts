// Piece A: a part stays with a to-do of a quest. Such a to-do has no room of its own (src/runtime/tasks/thread.ts roomOf), so
// the place is the quest's room, and the stay keeps which to-do it is: its end is the part's, that of another to-do is not
// (src/runtime/splits/stay-life.ts, tools/builtin/agents-split-tell.ts settle).
// Owns: these assertions only. Never: the reminders of the main part (stay-todo-check.test.ts), an engine, real waiting.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { splitFacts, splitSection } from '../../../src/runtime/context/split-section.ts';
import { splitThread } from '../../../src/shared/model/splits.ts';
import { AVA, stayWorld, type StayWorld } from './stay-world.ts';
import { wordsRig } from './stay-words-rig.ts';

const beat = () => new Promise<void>((resolve) => setTimeout(resolve, 20));

/** A quest with two to-dos; the part says itself that it stays with the first, and rests there or works on a line. */
async function onTodo(state: 'rests' | 'works') {
  const w = stayWorld();
  const quest = w.newTask('Ten days of reports');
  const todo = (title: string) => w.s.tasks.create({ title, assigneeKind: 'agent', assigneeId: AVA, createdBy: HUMAN_ID, parentId: quest }).id;
  const [mine, other] = [todo('Write the daily report'), todo('Print them')];
  const groupId = w.split([{ title: 'Reports', brief: 'Look after the reports.' }, { title: 'Prints', brief: 'Look after the prints.' }]);
  const id = w.row(groupId).id;
  const r = wordsRig(w);
  const said = await r.tell({ to: 'origin', stay: mine }, { split: r.turnOf(id) });
  assert.equal(said.failed, false, said.text);
  assert.deepEqual([w.stay(id)!.conversationId, w.stay(id)!.taskId], [quest, mine]);
  w.lanes.end(id, 'done', { answer: 'Day one is written.' });
  if (state === 'works') { w.says('Is day two written?', quest); assert.equal(w.starts(id), 2); }
  return { w, r, quest, mine, other, groupId, id };
}

const gone: ReadonlyArray<[string, (w: StayWorld, on: { quest: string; mine: string }) => unknown]> = [
  ['the to-do is done', (w, { mine }) => w.s.tasks.finish(mine, { status: 'done', summary: 'Done.' }, HUMAN_ID)],
  ['the to-do is given to another agent', (w, { mine }) => w.s.tasks.give(mine, 'ag_ben', HUMAN_ID)],
  ['the to-do is removed', (w, { mine }) => w.s.tasks.remove(mine, HUMAN_ID)],
  ['the whole quest is closed', (w, { quest }) => w.s.tasks.finish(quest, { status: 'done', summary: 'Done.' }, HUMAN_ID)],
  ['the whole quest is removed', (w, { quest }) => w.s.tasks.remove(quest, HUMAN_ID)],
];

for (const [name, act] of gone) {
  for (const state of ['rests', 'works'] as const) {
    test(`${name} while the part ${state}: it ends, as with any other task`, async () => {
      const { w, groupId, id, ...on } = await onTodo(state);
      await act(w, on);
      await beat();
      assert.deepEqual(w.lanes.stopped.map((one) => one.splitId), state === 'works' ? [id] : [], 'a person ended it: its turn is cut at once');
      if (state === 'works') w.lanes.end(id, 'stopped');
      assert.equal(w.stay(id), undefined);
      assert.equal(w.row(groupId).status, 'done');
    });
  }
}

test('the quest is given to another agent while the part works on its to-do: the to-do stays with its agent, and the part works on', async () => {
  const { w, quest, groupId, id } = await onTodo('works');
  await w.s.tasks.give(quest, 'ag_ben', HUMAN_ID);
  await beat();
  assert.deepEqual([w.lanes.stopped.length, w.row(groupId).status, Boolean(w.stay(id))], [0, 'running', true]);
});

test('another to-do of the quest is done or given away: the part stays, and lines in the room still come to it', async () => {
  const { w, quest, other, id } = await onTodo('rests');
  await w.s.tasks.give(other, 'ag_ben', HUMAN_ID);
  w.s.tasks.finish(other, { status: 'done', summary: 'Printed.' }, HUMAN_ID);
  await beat();
  w.says('Is day two written?', quest);
  assert.equal(w.starts(id), 2);
  assert.ok(w.stay(id));
});

test('the part goes from one to-do to the next: the same room, what it has read stays read, and the end of the first is nothing to it', async () => {
  const { w, r, quest, mine, other, groupId, id } = await onTodo('works');
  const before = w.stay(id)!;
  const said = await r.tell({ to: 'origin', stay: other }, { split: r.turnOf(id) });
  assert.equal(said.failed, false, said.text);
  assert.deepEqual(w.stay(id), { ...before, taskId: other });
  w.s.tasks.finish(mine, { status: 'done', summary: 'Written.' }, HUMAN_ID);
  await beat();
  assert.equal(w.row(groupId).status, 'running');
  w.lanes.end(id, 'done', { answer: 'Now I print.' });
  assert.equal(w.stay(id)!.rests, true);
  w.says('Two copies, please.', quest);
  assert.equal(w.splits.turnFor(id)!.parentTaskId, other, 'its turn is booked on the to-do it stays with');
});

test('it reads which to-do is its own, and that the room is the whole quest\'s', async () => {
  const { w, r, quest, mine, other, id } = await onTodo('works');
  const words = (todo: string, title: string) => `I stay with “${title}” (${todo}) in the one room of its quest “Ten days of reports” (${quest})`;
  const section = () => splitSection(splitFacts(w.s, splitThread(id))!);
  assert.ok(section().includes(`${words(mine, 'Write the daily report')} since `), section());
  const said = await r.tell({ to: 'origin', stay: other }, { split: r.turnOf(id) });
  assert.ok(said.text.includes(`${words(other, 'Print them')} from now on: new lines there come to me`), said.text);
  await r.tell({ to: 'origin', stay: quest }, { split: r.turnOf(id) });
  assert.ok(section().includes(`I stay with “Ten days of reports” (${quest}) since `), section());
});

test('a second part cannot stay with another to-do of that quest, and reads why', async () => {
  const { w, r, other, groupId, id } = await onTodo('rests');
  const refused = await r.tell({ to: 2, group: groupId, stay: other });
  assert.match(refused.text, /My part #1 “Reports” \(group \S+\) stays there already \(a quest and its to-dos share one room\)\./);
  assert.equal(w.stay(w.row(groupId, 2).id), undefined);
  assert.ok(w.stay(id));
});
