// Piece A: the life of a part that stays (src/runtime/splits/runner.ts, stay-life.ts, service.ts): when its turn is over it
// rests, and neither the pump nor an app start wakes it; a line, its command's word, a note or its end each start it once;
// ten days of lines leave it alive; a failed turn gets the same again; a failure for good hands its lines to the main part.
// Owns: these assertions only. Never: how a line finds the part (the dispatcher's tests), an engine, real waiting.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { STAY_WAIT } from '../../../src/runtime/splits/stays.ts';
import { SPLIT_LIMITS } from '../../../src/shared/model/splits.ts';
import { AVA, resting, stayWorld } from './stay-world.ts';

test('its turn over it rests: queued, no lane, its session kept; the group goes on', () => {
  const w = stayWorld();
  const groupId = w.split([{ title: 'Backups', brief: 'Look after the backups.' }]);
  const id = w.row(groupId).id;
  w.splits.stayWith(id, { conversationId: w.task, taskId: w.task });
  w.db.run(`INSERT INTO engine_sessions (agent_id, conversation_id, engine, session_ref, updated_at) VALUES (?, ?, 'claude', 'ses_1', 0)`, [AVA, `split:${id}`]);
  w.lanes.end(id, 'done', { answer: 'I set them up.' });
  assert.deepEqual([w.row(groupId).status, w.row(groupId).error, w.row(groupId).attempts], ['queued', STAY_WAIT, 0]);
  assert.equal(w.stay(id)!.rests, true);
  assert.equal(w.lanes.lanes.has(id), false);
  assert.equal(w.group(groupId).status, 'running');
  assert.equal(w.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM engine_sessions WHERE conversation_id = ?', [`split:${id}`])!.n, 1, 'its next turn goes on in the same session');
});

test('8: a resting part is started by neither the pump nor an app start; a line starts it once', () => {
  const w = stayWorld();
  const { id } = resting(w);
  for (let i = 0; i < 5; i++) w.splits.pump();
  assert.equal(w.starts(id), 1, 'the pump leaves it alone');
  const again = w.restart();
  assert.equal(w.starts(id, again.lanes), 0, 'so does an app start');
  w.says('Did last night work?', w.task, again.splits);
  again.splits.pump();
  assert.equal(w.starts(id, again.lanes), 1);
  again.lanes.end(id, 'done', { answer: 'Yes.' });
  again.splits.pump();
  assert.equal(w.starts(id, again.lanes), 1, 'read: no second turn for the same line');
});

test('8: a note and its end each start it once', () => {
  const w = stayWorld();
  const { groupId, id } = resting(w);
  w.splits.noteFor(id, 'The server moved to a new address.');
  assert.equal(w.starts(id), 2);
  assert.match(w.lanes.turns.at(-1)!.notes.map((note) => note.text).join('\n'), /The server moved to a new address\./);
  w.lanes.end(id, 'done', { answer: 'Noted.' });
  w.splits.pump();
  assert.equal(w.starts(id), 2, 'the note was read');
  w.splits.callBack(id, true);
  w.splits.noteFor(id, 'Finish now and hand over.');
  assert.equal(w.starts(id), 3, 'its end costs it one last turn');
  w.lanes.end(id, 'done', { answer: 'Finished: ten nights backed up.' });
  assert.equal(w.row(groupId).status, 'done');
  assert.equal(w.stay(id), undefined);
});

test('11: compacting was the last thing it did: one more turn, then it rests', () => {
  const w = stayWorld();
  const { id } = resting(w);
  w.says('Did last night work?');
  w.lanes.end(id, 'failed', { retryable: true, goesOn: true, error: 'It goes on from its own handover.' });
  assert.equal(w.starts(id), 3);
  assert.equal(w.stay(id)!.rests, false);
  w.lanes.end(id, 'done', { answer: 'Yes.' });
  w.splits.pump();
  assert.equal(w.starts(id), 3);
  assert.equal(w.stay(id)!.rests, true);
});

test('17: a note reaches it, the turn with it fails: the next turn has the note again', () => {
  const w = stayWorld();
  const { id } = resting(w);
  w.splits.noteFor(id, 'The server moved to a new address.');
  w.lanes.end(id, 'failed', { retryable: true, error: 'The model did not answer.' });
  assert.equal(w.starts(id), 3);
  const texts = () => w.lanes.turns.at(-1)!.notes.map((note) => note.text).join('\n');
  assert.match(texts(), /The server moved to a new address\./);
  w.lanes.end(id, 'done', { answer: 'Noted.' });
  w.says('Did last night work?');
  assert.doesNotMatch(texts(), /The server moved/, 'read once, it is gone');
});

test('6b: it fails for good with a line unread: the main part has one wake that names it', () => {
  const w = stayWorld();
  const { groupId, id } = resting(w);
  const line = w.says('Did last night work?');
  for (let i = 0; i < SPLIT_LIMITS.attempts; i++) w.lanes.end(id, 'failed', { retryable: true, error: 'The model did not answer.' });
  assert.equal(w.row(groupId).status, 'failed');
  assert.equal(w.stay(id), undefined);
  const wakes = w.wakeNotes('message');
  assert.equal(wakes.length, 1);
  assert.equal(wakes[0]!.conversation_id, w.task);
  assert.match(wakes[0]!.note!, new RegExp(`#${line.seq}\\b`));
});
