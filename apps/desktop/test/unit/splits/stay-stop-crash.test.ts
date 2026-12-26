// Piece A: the app ends right after a person's Stop, before the cut turn of a staying part reported its end (src/runtime/splits/
// stays.ts stopStay, reconcile.ts). The Stop stands in the part's stay, so the next start does what that end would have done:
// it rests with all it was stopped at read, or it ends where its place is gone or it had been called back. A pause says no to
// nothing: after a crash that turn runs again.
// Owns: these assertions only. Never: a Stop without a crash (stay-cut.test.ts), an engine, real waiting.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { STAY_WAIT } from '../../../src/runtime/splits/stays.ts';
import { AVA, resting, stayWorld, type StayWorld } from './stay-world.ts';

const settled = () => new Promise<void>((resolve) => setImmediate(resolve));
const stopThere = (w: StayWorld) => w.splits.stop({ conversationId: w.task }, HUMAN_ID, undefined, true);
const close = async (w: StayWorld) => { w.s.tasks.finish(w.task, { status: 'done', summary: 'Done.' }, HUMAN_ID); await settled(); };

/** It rested before, and its second turn has a note and a line of the person. */
function atWork(w: StayWorld) {
  const { groupId, id } = resting(w);
  w.lanes.usable = false;
  w.splits.noteFor(id, 'The server moved to a new address.');
  const line = w.says('Did last night work?');
  w.lanes.free();
  assert.equal(w.starts(id), 2);
  return { groupId, id, line };
}

test('stopped where it stays, then a crash: it rests with that line and note read, and the next line starts it', () => {
  const w = stayWorld();
  const { groupId, id, line } = atWork(w);
  stopThere(w);
  const { splits, lanes } = w.restart();
  splits.pump();
  assert.equal(w.starts(id, lanes), 0, 'what the person stopped does not run again');
  assert.deepEqual([w.row(groupId).status, w.row(groupId).error, w.stay(id)!.rests], ['queued', STAY_WAIT, true]);
  assert.deepEqual([w.stay(id)!.seen, w.stay(id)!.notes], [line.seq, []]);
  w.says('And tonight?', w.task, splits);
  assert.equal(w.starts(id, lanes), 1);
  w.restart();
  assert.equal(w.row(groupId).status, 'queued', 'the Stop held for its own turn only: this one runs again');
  assert.notEqual(w.row(groupId).error, STAY_WAIT);
});

test('stopped before its turn had read anything, then a crash: what waited for it is read as well', () => {
  const w = stayWorld();
  const { id, line } = atWork(w);
  const { given: _given, had: _had, ...early } = w.stay(id)!;
  w.db.run('UPDATE kv SET value = ? WHERE ns = ? AND key = ?', [JSON.stringify(early), 'split.stay', `${AVA} ${w.task}`]);
  assert.equal(w.stay(id)!.had, undefined);
  stopThere(w);
  const { splits, lanes } = w.restart();
  splits.pump();
  assert.equal(w.starts(id, lanes), 0);
  assert.deepEqual([w.stay(id)!.seen, w.stay(id)!.notes], [line.seq, []]);
});

test('a pause, then a crash: that turn runs again with the same line and note', () => {
  const w = stayWorld();
  const { id, line } = atWork(w);
  w.bus.emit('agent.upserted', { ...w.org.require(AVA), status: 'paused' });
  const { splits, lanes } = w.restart();
  splits.pump();
  assert.equal(w.starts(id, lanes), 1);
  assert.match(lanes.turns.at(-1)!.notes.map((note) => note.text).join('\n'), /The server moved/);
  assert.ok(w.stay(id)!.seen < line.seq);
});

test('the person closes its task while it works there, then a crash: it is done with its last words', async () => {
  const w = stayWorld();
  const { groupId, id } = atWork(w);
  await close(w);
  assert.equal(w.row(groupId).status, 'running');
  const { lanes } = w.restart();
  assert.deepEqual([w.row(groupId).status, w.stay(id), w.starts(id, lanes)], ['done', undefined, 0]);
  assert.equal(w.group(groupId).status, 'settled');
});

test('the person closes its task during its first piece of work, then a crash: it is stopped, and its origin hears so', async () => {
  const w = stayWorld();
  const groupId = w.split([{ title: 'Backups', brief: 'Look after the backups.' }]);
  const { id } = w.row(groupId);
  w.splits.stayWith(id, { conversationId: w.task, taskId: w.task });
  await close(w);
  const { splits, lanes } = w.restart();
  assert.deepEqual([w.row(groupId).status, w.stay(id), w.starts(id, lanes)], ['stopped', undefined, 0]);
  assert.equal(w.mainReads(splits).claimed.filter((wake) => wake.reason === 'child').length, 1);
});

test('stopped in the last turn its origin asked for, then a crash: it ends', () => {
  const w = stayWorld();
  const { groupId, id } = resting(w);
  w.splits.noteFor(id, 'Finish now and hand over.');
  w.splits.callBack(id, true);
  assert.equal(w.starts(id), 2);
  stopThere(w);
  const { lanes } = w.restart();
  assert.deepEqual([w.row(groupId).status, w.stay(id), w.starts(id, lanes)], ['stopped', undefined, 0]);
});

test('its cloud job ends with that Stop, although the cloud machines are there only after the parts', () => {
  const w = stayWorld();
  const { id } = atWork(w);
  const jobs = { stopped: [] as string[], open: () => [{ id: 'job_1', splitId: id, name: 'npm test', state: 'running' as const, stopping: jobs.stopped.includes('job_1') }],
    get: (job: string) => jobs.open().find((one) => one.id === job), stop: (job: string) => { jobs.stopped.push(job); }, openFor: () => false };
  Object.assign(w.s, { cloud: { jobs } });
  w.splits.commandStarted(id, { id: 'job_1', command: 'npm test', cloud: true });
  stopThere(w);
  Object.assign(w.s, { cloud: undefined });
  const { splits, lanes } = w.restart();
  assert.deepEqual(jobs.stopped, []);
  Object.assign(w.s, { cloud: { jobs } });
  splits.settleCommands();
  assert.deepEqual(jobs.stopped, ['job_1']);
  assert.deepEqual(w.db.all("SELECT key FROM kv WHERE ns = 'split.command'"), [], 'its end comes to nobody');
  assert.equal(w.starts(id, lanes), 0);
});
