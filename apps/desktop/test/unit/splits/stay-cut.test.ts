// Piece A: what cuts the turn of a part that stays (src/runtime/splits/stop.ts cutPart, stay-life.ts stayTurn). A pause and
// all work stopped put that work off: its lines and notes stay unread, and the next turn has them. The person's Stop says no
// to it: it counts as read. The person closes, removes or gives away the task it stays in: its turn ends now, and so does it.
// Owns: these assertions only. Never: how a line finds the part (the dispatcher's tests), an engine, real waiting.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { STAY_WAIT, awaited } from '../../../src/runtime/splits/stays.ts';
import { AVA, resting, stayWorld, type StayWorld } from './stay-world.ts';

const one = [{ title: 'Backups', brief: 'Look after the backups.' }];
const cuts = (w: StayWorld) => w.lanes.stopped.map((stop) => stop.splitId);
const notes = (w: StayWorld) => w.lanes.turns.at(-1)!.notes.map((note) => note.text).join('\n');
const settled = () => new Promise<void>((resolve) => setImmediate(resolve));

/** It rests, and its second turn has a note and a line of the person. */
function atWork(w: StayWorld) {
  const { groupId, id } = resting(w);
  w.lanes.usable = false;
  w.splits.noteFor(id, 'The server moved to a new address.');
  const line = w.says('Did last night work?');
  w.lanes.free();
  assert.equal(w.starts(id), 2);
  assert.match(notes(w), /The server moved/);
  return { groupId, id, line };
}

/** Its first piece of work runs, and it stays in the task already. */
function first(w: StayWorld) {
  const groupId = w.split(one);
  const { id } = w.row(groupId);
  w.splits.stayWith(id, { conversationId: w.task, taskId: w.task });
  return { groupId, id };
}

// While either holds no lane starts, as at the dispatcher (agents/dispatch-lanes.ts start); `w.lanes.free()` is its end.
const holds: ReadonlyArray<[string, (w: StayWorld) => void]> = [
  ['all work is stopped', (w) => { w.lanes.usable = false; w.bus.emit('work.state', { stopped: true } as never); }],
  ['its agent is paused', (w) => { w.lanes.usable = false; w.bus.emit('agent.upserted', { ...w.org.require(AVA), status: 'paused' }); }],
];

for (const [name, hold] of holds) {
  test(`${name} while it answers: its turn is cut, and the next one has the same line and note`, () => {
    const w = stayWorld();
    const { groupId, id, line } = atWork(w);
    hold(w);
    assert.deepEqual(cuts(w), [id]);
    w.lanes.end(id, 'stopped');
    assert.deepEqual([w.row(groupId).status, w.row(groupId).error, w.stay(id)!.rests], ['queued', STAY_WAIT, true]);
    assert.ok(w.stay(id)!.seen < line.seq, 'nobody answered it');
    assert.equal(w.starts(id), 2, 'nothing starts while it holds');
    w.lanes.free();
    assert.equal(w.starts(id), 3);
    assert.match(notes(w), /The server moved/);
    w.lanes.end(id, 'done', { answer: 'Yes.' });
    w.splits.pump();
    assert.equal(w.stay(id)!.seen, line.seq);
    assert.equal(w.starts(id), 3, 'answered once');
  });

  test(`${name} during its first piece of work: that goes on afterwards, and its origin still waits for it`, () => {
    const w = stayWorld();
    const { groupId, id } = first(w);
    hold(w);
    w.lanes.end(id, 'stopped');
    assert.equal(w.row(groupId).status, 'queued');
    assert.equal(awaited(w.db, w.row(groupId)), true);
    w.lanes.free();
    assert.equal(w.starts(id), 2);
    w.lanes.end(id, 'done', { answer: 'I set them up.' });
    assert.equal(awaited(w.db, w.row(groupId)), false);
  });
}

test('a pause during the last turn its origin asked for: that turn still comes, and ends it', () => {
  const w = stayWorld();
  const { groupId, id } = resting(w);
  w.splits.noteFor(id, 'Finish now and hand over.');
  w.splits.callBack(id, true);
  holds[1]![1](w);
  w.lanes.end(id, 'stopped');
  assert.equal(w.row(groupId).status, 'queued');
  w.lanes.free();
  assert.equal(w.starts(id), 3);
  assert.match(notes(w), /Finish now/);
  w.lanes.end(id, 'done', { answer: 'Finished: handed over.' });
  assert.equal(w.row(groupId).status, 'done');
});

test('its turn was over as the pause came: what it answered is answered', () => {
  const w = stayWorld();
  const { id, line } = atWork(w);
  holds[1]![1](w);
  w.lanes.end(id, 'done', { answer: 'Yes.' });
  w.lanes.free();
  assert.equal(w.stay(id)!.seen, line.seq);
  assert.equal(w.starts(id), 2);
});

for (const [name, before] of [['', undefined], [', also right after a pause', holds[1]![1]]] as const) {
  test(`the person's Stop where it stays${name}: what it was stopped at counts as read`, () => {
    const w = stayWorld();
    const { id, line } = atWork(w);
    before?.(w);
    w.splits.stop({ conversationId: w.task }, HUMAN_ID, undefined, true);
    w.lanes.end(id, 'stopped');
    w.lanes.free();
    assert.equal(w.stay(id)!.seen, line.seq);
    assert.deepEqual(w.stay(id)!.notes, []);
    assert.equal(w.starts(id), 2, 'no new turn for it');
  });
}

test('no lane is left to cut: it rests at once, with its line unread after a pause and read after a Stop', () => {
  for (const paused of [true, false]) {
    const w = stayWorld();
    const { groupId, id, line } = atWork(w);
    w.lanes.lanes.delete(id);
    if (paused) holds[0]![1](w); else w.splits.stop({ conversationId: w.task }, HUMAN_ID, undefined, true);
    assert.equal(w.row(groupId).status, 'queued');
    assert.equal(w.stay(id)!.seen >= line.seq, !paused);
    w.lanes.free();
    assert.equal(w.starts(id), paused ? 3 : 2);
  }
});

const gone: ReadonlyArray<[string, (w: StayWorld) => unknown]> = [
  ['closes', (w) => w.s.tasks.finish(w.task, { status: 'done', summary: 'Done.' }, HUMAN_ID)],
  ['drops', (w) => w.s.tasks.finish(w.task, { status: 'dropped', summary: 'Not needed any more.' }, HUMAN_ID)],
  ['removes', (w) => w.s.tasks.remove(w.task, HUMAN_ID)],
  ['gives away', (w) => w.s.tasks.give(w.task, 'ag_ben', HUMAN_ID)],
];

for (const [name, act] of gone) {
  test(`the person ${name} the task while it works there: its turn is cut, and it is done with its last words`, async () => {
    const w = stayWorld();
    const { groupId, id } = atWork(w);
    await act(w);
    await settled();
    assert.deepEqual(cuts(w), [id]);
    w.lanes.end(id, 'stopped');
    assert.equal(w.row(groupId).status, 'done');
    assert.equal(w.stay(id), undefined);
    assert.equal(w.group(groupId).status, 'settled');
    assert.equal(w.starts(id), 2);
    assert.equal(w.wakeNotes('message').length, 0, 'what it was stopped at wakes nobody');
  });
}

for (const [name, usable] of [['runs', true], ['waits for its place', false]] as const) {
  test(`the person closes the task while its first piece of work ${name}: it is stopped, and its origin hears so`, async () => {
    const w = stayWorld();
    w.lanes.usable = usable;
    const { groupId, id } = first(w);
    gone[0]![1](w);
    await settled();
    assert.deepEqual(cuts(w), usable ? [id] : []);
    if (usable) w.lanes.end(id, 'stopped');
    assert.equal(w.row(groupId).status, 'stopped');
    assert.equal(w.stay(id), undefined);
    assert.equal(w.mainReads().claimed.filter((wake) => wake.reason === 'child').length, 1);
  });
}

test('the person closes the task while it rests: the server it left running goes on', async () => {
  const w = stayWorld();
  const { groupId, id } = resting(w);
  w.says('Start the server.');
  const stopped: string[] = [];
  w.splits.commandStarted(id, { id: 'bg_1', command: 'npm run serve', stop: (why) => { stopped.push(why); } });
  w.lanes.end(id, 'done', { answer: 'It runs.' });
  gone[0]![1](w);
  await settled();
  assert.equal(w.row(groupId).status, 'done');
  assert.deepEqual(stopped, []);
});

test('the person closes another task of this agent: it works on', async () => {
  const w = stayWorld();
  const other = w.newTask('Move the office');
  const { groupId, id } = atWork(w);
  w.s.tasks.finish(other, { status: 'done', summary: 'Moved.' }, HUMAN_ID);
  await settled();
  assert.equal(w.row(groupId).status, 'running');
  assert.ok(!cuts(w).includes(id));
});
