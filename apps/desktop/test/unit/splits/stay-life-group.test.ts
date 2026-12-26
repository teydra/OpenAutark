// Piece A: a part that stays and its surroundings (src/runtime/splits/gather.ts, wait.ts, runner.ts stop, service.ts watch):
// the main part no longer waits for it once it has rested and hears that the others are back exactly once; which stop and
// which pause is for it; how its place ends it: the task closed or given away, the chat removed.
// Owns: these assertions only. Never: how a line finds the part (the dispatcher's tests), an engine, real waiting.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { AVA, resting, stayWorld, type StayWorld } from './stay-world.ts';

const three = [{ title: 'Backups', brief: 'Look after the backups.' }, { title: 'Press', brief: 'Write.' }, { title: 'Site', brief: 'Build.' }];
/** The wakes that say parts came back, counted and taken by the main part's turn. */
const told = (w: StayWorld) => w.mainReads().claimed.filter((wake) => wake.reason === 'child').length;

test('9: the others are back: the main part is woken once, over several rests and a restart', () => {
  const w = stayWorld();
  const { groupId, id } = resting(w, three);
  assert.equal(told(w), 0, 'two others still work');
  w.lanes.end(w.row(groupId, 2).id, 'done', { answer: 'Finished: written.' });
  assert.equal(told(w), 0);
  w.lanes.end(w.row(groupId, 3).id, 'done', { answer: 'Finished: built.' });
  assert.equal(told(w), 1, 'nobody else is awaited');
  for (const line of ['One', 'Two']) { w.says(line); w.lanes.end(id, 'done', { answer: 'Answered.' }); }
  assert.equal(told(w), 0, 'its rests say nothing');
  const again = w.restart();
  w.says('Three', w.task, again.splits);
  again.lanes.end(id, 'done', { answer: 'Answered.' });
  assert.equal(told(w), 0, 'nor does a restart');
  assert.equal(w.group(groupId).status, 'running');
});

test('9: the last other part comes back while it works on a line: the wake comes at once, not at its next rest', () => {
  const w = stayWorld();
  const { groupId, id } = resting(w, three.slice(0, 2));
  w.says('Did last night work?');
  w.lanes.end(w.row(groupId, 2).id, 'done', { answer: 'Finished: written.' });
  assert.equal(told(w), 1);
  w.lanes.end(id, 'done', { answer: 'Yes.' });
  assert.equal(told(w), 0);
});

test('a part that builds on it starts at its first rest; the group settles when it ends', () => {
  const w = stayWorld();
  const { groupId, id } = resting(w, [three[0]!, { ...three[1]!, after: [1] }]);
  const second = w.row(groupId, 2);
  assert.equal(second.status, 'running');
  w.lanes.end(second.id, 'done', { answer: 'Finished: written.' });
  assert.equal(w.group(groupId).status, 'running');
  w.splits.stop({ splitId: id }, AVA);
  assert.equal(w.row(groupId).status, 'stopped');
  assert.equal(w.stay(id), undefined);
  assert.notEqual(w.group(groupId).status, 'running');
});

test('15: the task it was split in is closed: the part in the other task lives on, its brother ends', () => {
  const w = stayWorld();
  const origin = w.newTask('Move the office');
  const { groupId, id } = resting(w, three.slice(0, 2), { taskId: origin });
  w.s.tasks.finish(origin, { status: 'done', summary: 'Moved.' }, HUMAN_ID);
  assert.equal(w.row(groupId).status, 'queued');
  assert.equal(w.row(groupId, 2).status, 'stopped');
  assert.equal(w.group(groupId).status, 'running');
  w.says('Did last night work?');
  assert.equal(w.starts(id), 2);
});

test('15: Stop in the chat it was split in does not touch it, also not while it works', () => {
  const w = stayWorld();
  const { groupId, id } = resting(w, three.slice(0, 2));
  w.says('Did last night work?');
  w.splits.stop({ conversationId: w.home }, HUMAN_ID, undefined, true);
  assert.deepEqual([w.row(groupId).status, w.row(groupId, 2).status], ['running', 'stopped']);
  assert.ok(!w.lanes.stopped.some((stop) => stop.splitId === id));
});

test('15: pausing the task it stays in holds it, pausing the one it was split in does not', () => {
  const w = stayWorld();
  const origin = w.newTask('Move the office');
  const { id } = resting(w, three.slice(0, 1), { taskId: origin });
  w.s.tasks.pause(origin, HUMAN_ID);
  w.says('Did last night work?');
  assert.equal(w.starts(id), 2);
  w.lanes.end(id, 'done', { answer: 'Yes.' });
  w.s.tasks.pause(w.task, AVA);
  w.splits.noteFor(id, 'The server moved.');
  assert.equal(w.starts(id), 2, 'its own task is paused');
  w.s.tasks.resume(w.task, HUMAN_ID);
  w.splits.pump();
  assert.equal(w.starts(id), 3);
});

test('Stop in the room it stays in cuts its turn, and it rests', () => {
  const w = stayWorld();
  const { groupId, id } = resting(w);
  w.says('Did last night work?');
  w.splits.stop({ conversationId: w.task }, HUMAN_ID, undefined, true);
  assert.deepEqual(w.lanes.stopped.map((stop) => stop.splitId), [id]);
  w.lanes.end(id, 'stopped');
  assert.equal(w.row(groupId).status, 'queued');
  assert.equal(w.stay(id)!.rests, true);
});

test('all work stopped, or the agent paused: its turn is cut, it rests, its brother ends for good', () => {
  const w = stayWorld();
  const { groupId, id } = resting(w, three.slice(0, 2));
  w.bus.emit('work.state', { stopped: true } as never);
  assert.deepEqual([w.row(groupId).status, w.row(groupId, 2).status], ['queued', 'stopped']);
  assert.equal(w.stay(id)!.rests, true);
  assert.equal(w.group(groupId).status, 'running');
});

for (const [name, act] of [
  ['closed by the person', (w: StayWorld) => { w.s.tasks.finish(w.task, { status: 'done', summary: 'Done.' }, HUMAN_ID); }],
  ['closed by the agent', (w: StayWorld) => { w.s.tasks.finish(w.task, { status: 'done', summary: 'Done.' }, AVA); }],
] as const) {
  test(`its task is ${name} while it rests: it is done with its last words, without another turn`, async () => {
    const w = stayWorld();
    const { groupId, id } = resting(w);
    act(w);
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.equal(w.row(groupId).status, 'done');
    assert.equal(w.stay(id), undefined);
    assert.equal(w.starts(id), 1);
    assert.equal(w.group(groupId).status, 'settled');
  });
}

test('its task is closed by the agent while it works: that turn runs to its end, then it is done', async () => {
  const w = stayWorld();
  const { groupId, id } = resting(w);
  w.says('Did last night work? Then close this.');
  w.s.tasks.finish(w.task, { status: 'done', summary: 'Done.' }, AVA);
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(w.row(groupId).status, 'running');
  assert.deepEqual(w.lanes.stopped, [], 'by a person it is cut: stay-cut.test.ts');
  w.lanes.end(id, 'done', { answer: 'Yes, and closed.' });
  assert.equal(w.row(groupId).status, 'done');
  assert.equal(w.stay(id), undefined);
});

test('its task goes to a colleague: it ends, and nothing left there wakes the main part', async () => {
  const w = stayWorld();
  const { groupId, id } = resting(w);
  w.lanes.usable = false;
  w.says('Did last night work?');
  await w.s.tasks.give(w.task, 'ag_ben', HUMAN_ID);
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(w.row(groupId).status, 'done');
  assert.equal(w.stay(id), undefined);
  assert.equal(w.wakeNotes('message').length, 0);
});

test('its chat is removed: it is done, and nothing starts', () => {
  const w = stayWorld();
  const where = w.s.chats.create({ agentIds: [AVA], createdBy: 'human', title: 'Side' }).id;
  const groupId = w.split(three.slice(0, 1));
  const id = w.row(groupId).id;
  w.splits.stayWith(id, { conversationId: where });
  w.lanes.end(id, 'done', { answer: 'Ready.' });
  w.s.chats.remove(where);
  assert.equal(w.row(groupId).status, 'done');
  assert.equal(w.stay(id), undefined);
});

test('its end is asked before a restart: the turn after it still ends it', () => {
  const w = stayWorld();
  const { groupId, id } = resting(w);
  w.lanes.usable = false;
  w.splits.callBack(id, true);
  w.splits.noteFor(id, 'Finish now and hand over.');
  const again = w.restart();
  assert.equal(w.starts(id, again.lanes), 1);
  again.lanes.end(id, 'done', { answer: 'Finished: handed over.' });
  assert.equal(w.row(groupId).status, 'done');
  assert.equal(w.stay(id), undefined);
});
