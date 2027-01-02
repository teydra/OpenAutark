// Piece A: the place of a part that stays (src/runtime/splits/stay-life.ts, service.ts stayWith): given, changed and let go of
// while it rests, works, or waits for its command; and no part that ended keeps a chat – not one that never came to work,
// nor one the app went down with. Its group ends quietly when the chat it was split in is gone.
// Owns: these assertions only. Never: how a line finds the part (the dispatcher's tests), an engine, real waiting.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { STAY_WAIT } from '../../../src/runtime/splits/stays.ts';
import { resting, stayWorld, type StayWorld } from './stay-world.ts';

/** What the last started turn had in its input. */
const input = (w: StayWorld) => w.lanes.turns.at(-1)!.notes.map((note) => note.text).join('\n');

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

test('the app went down between a part\'s end and its place: the next start frees the chat', () => {
  const w = stayWorld();
  const { id } = resting(w);
  w.deps.repo.updateSplit(id, { status: 'done', endedAt: w.clock.now() });
  assert.notEqual(w.stay(id), undefined);
  w.restart();
  assert.equal(w.stay(id), undefined);
});
