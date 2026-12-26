// Piece A: the place of a part that stays (src/runtime/splits/stay-life.ts, service.ts stayWith): given, changed and let go of
// while it rests, works, or waits for its command; and no part that ended keeps a chat – not one that never came to work,
// nor one the app went down with. Its group ends quietly when the chat it was split in is gone.
// Owns: these assertions only. Never: how a line finds the part (the dispatcher's tests), an engine, real waiting.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COMMAND_WAIT } from '../../../src/runtime/splits/commands.ts';
import { STAY_WAIT, stays } from '../../../src/runtime/splits/stays.ts';
import { resting, stayWorld, type StayWorld } from './stay-world.ts';

/** What the last started turn had in its input. */
const input = (w: StayWorld) => w.lanes.turns.at(-1)!.notes.map((note) => note.text).join('\n');
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 20));

test('a resting part gets another place: it rests there, a line in the old one is the main part\'s', () => {
  const w = stayWorld();
  const { groupId, id } = resting(w);
  const press = w.newTask('Press');
  w.splits.stayWith(id, { conversationId: press, taskId: press });
  assert.deepEqual([w.stay(id)!.conversationId, w.stay(id)!.rests, w.row(groupId).error], [press, true, STAY_WAIT]);
  assert.equal(w.starts(id), 1, 'a new place alone is nothing to do');
  w.says('Did last night work?');
  assert.equal(w.starts(id), 1);
  w.says('Is the text ready?', press);
  assert.equal(w.starts(id), 2);
  assert.equal(w.splits.turnFor(id)!.parentTaskId, press, 'its turn is booked on the task it stays in');
});

test('a chat another part holds is refused, and the part keeps the place it has', () => {
  const w = stayWorld();
  const { groupId, id } = resting(w, [{ title: 'Backups', brief: 'Look after the backups.' }, { title: 'Press', brief: 'Write.' }]);
  const second = w.row(groupId, 2).id;
  const press = w.newTask('Press');
  w.splits.stayWith(second, { conversationId: press, taskId: press });
  assert.throws(() => w.splits.stayWith(second, { conversationId: w.task, taskId: w.task }), { code: 'conflict' });
  assert.deepEqual([w.stay(id)!.conversationId, w.stay(second)!.conversationId], [w.task, press]);
});

test('a resting part stays nowhere any more: one last turn that says so, and it ends like any other part', () => {
  const w = stayWorld();
  const { groupId, id } = resting(w);
  assert.equal(w.splits.stayWith(id), undefined);
  assert.equal(w.stay(id), undefined);
  assert.equal(w.starts(id), 2);
  assert.match(input(w), /I stay nowhere now/);
  w.lanes.end(id, 'done', { answer: 'Ten nights are backed up.' });
  w.splits.pump();
  assert.equal(w.row(groupId).status, 'done');
  assert.equal(w.starts(id), 2);
});

test('a part at work lets go of its place: it ends with this turn', () => {
  const w = stayWorld();
  const { groupId, id } = resting(w);
  w.says('Did last night work?');
  w.splits.stayWith(id);
  w.lanes.end(id, 'done', { answer: 'Yes. I am through here.' });
  assert.equal(w.row(groupId).status, 'done');
  assert.deepEqual(stays(w.db), []);
});

test('a part that waits for its command gets a place: it rests there, and a line or that command\'s end starts it', () => {
  const w = stayWorld();
  const groupId = w.split([{ title: 'Backups', brief: 'Look after the backups.' }]);
  const id = w.row(groupId).id;
  w.splits.commandStarted(id, { id: 'bg_1', command: 'npm test', stop() {} });
  w.lanes.end(id, 'done', { answer: 'The tests run.' });
  assert.equal(w.row(groupId).error, COMMAND_WAIT);
  w.splits.stayWith(id, { conversationId: w.task, taskId: w.task });
  assert.deepEqual([w.row(groupId).error, w.stay(id)!.rests, w.starts(id)], [STAY_WAIT, true, 1]);
  w.says('How far are you?');
  assert.equal(w.starts(id), 2);
  w.lanes.end(id, 'done', { answer: 'They still run.' });
  assert.equal(w.row(groupId).error, STAY_WAIT, 'an open command does not take it out of its place');
  w.splits.commandEnded(id, 'bg_1', 'My background command "npm test" ended – exit 0.');
  assert.equal(w.starts(id), 3);
  assert.match(input(w), /exit 0/);
});

test('without its place a resting part waits on for the command it left running', () => {
  const w = stayWorld();
  const { groupId, id } = resting(w);
  w.says('Test it.');
  w.splits.commandStarted(id, { id: 'bg_1', command: 'npm test', stop() {} });
  w.lanes.end(id, 'done', { answer: 'The tests run.' });
  w.splits.stayWith(id);
  assert.deepEqual([w.stay(id), w.row(groupId).error, w.starts(id)], [undefined, COMMAND_WAIT, 2]);
  w.splits.commandEnded(id, 'bg_1', 'My background command "npm test" ended – exit 0.');
  assert.equal(w.starts(id), 3);
});

test('a part that never came to work keeps no place: skipped, or without a folder of its own', async () => {
  const w = stayWorld();
  const groupId = w.split([{ title: 'Backups', brief: 'Look after the backups.' }, { title: 'Press', brief: 'Write.', after: [1] }]);
  const [first, second] = [w.row(groupId).id, w.row(groupId, 2).id];
  w.splits.stayWith(second, { conversationId: w.task, taskId: w.task });
  w.lanes.end(first, 'failed', { error: 'The disk is gone.' });
  assert.equal(w.row(groupId, 2).status, 'skipped');
  assert.equal(w.stay(second), undefined);

  // the same while the queue is just being worked off: the second attempt of the first part ends as it starts
  const w1 = stayWorld();
  const both = w1.split([{ title: 'Backups', brief: 'Look after the backups.' }, { title: 'Press', brief: 'Write.', after: [1] }]);
  const [broken, waits] = [w1.row(both).id, w1.row(both, 2).id];
  w1.splits.stayWith(waits, { conversationId: w1.task, taskId: w1.task });
  const start = w1.lanes.startSplit.bind(w1.lanes);
  w1.lanes.startSplit = (input) => { const answer = start(input); w1.lanes.end(input.splitId, 'failed', { error: 'The disk is gone.' }); return answer; };
  w1.lanes.end(broken, 'failed', { retryable: true, error: 'The model did not answer.' });
  assert.deepEqual([w1.starts(broken), w1.row(both, 2).status], [2, 'skipped']);
  assert.equal(w1.stay(waits), undefined);

  const w2 = stayWorld();
  w2.git.openError = 'fatal: no such branch';
  const own = w2.split([{ title: 'Backups', brief: 'Look after the backups.', worktree: true }]);
  w2.splits.stayWith(w2.row(own).id, { conversationId: w2.task, taskId: w2.task });
  await settle();
  assert.equal(w2.row(own).status, 'failed');
  assert.deepEqual(stays(w2.db), []);
});

test('the app went down between a part\'s end and its place: the next start frees the chat', () => {
  const w = stayWorld();
  const { id } = resting(w);
  w.deps.repo.updateSplit(id, { status: 'done', endedAt: w.clock.now() });
  assert.notEqual(w.stay(id), undefined);
  w.restart();
  assert.equal(w.stay(id), undefined);
});

test('the chat it was split in is deleted: it lives on, and its end later wakes nobody there', async () => {
  const w = stayWorld();
  const { groupId, id } = resting(w);
  w.s.chats.remove(w.home);
  await settle();
  assert.deepEqual([w.row(groupId).status, w.group(groupId).status], ['queued', 'running']);
  w.says('Did last night work?');
  assert.equal(w.starts(id), 2, 'it still answers in its task');
  w.lanes.end(id, 'done', { answer: 'Yes.' });
  w.splits.callBack(id, true);
  w.lanes.end(id, 'done', { answer: 'Finished: ten nights backed up.' });
  assert.equal(w.row(groupId).status, 'done');
  assert.equal(w.group(groupId).status, 'stopped');
  assert.deepEqual(w.wakeNotes().filter((wake) => wake.conversation_id === w.home), []);
});
