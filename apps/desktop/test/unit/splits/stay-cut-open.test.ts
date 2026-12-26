// Piece A: what a pause, or all work stopped, does to work a staying part has open besides its lines and notes
// (src/runtime/splits/stop.ts cutPart, stay-life.ts toPause and hush, commands.ts pause): a command or cloud job it left
// running, the word of one its turn began with, and a turn that goes on from its own handover. Nobody said no to any of it,
// so the next turn has it.
// Owns: these assertions only. Never: lines and notes (stay-cut.test.ts), an engine, real waiting.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { STAY_WAIT } from '../../../src/runtime/splits/stays.ts';
import { AVA, resting, stayWorld, type StayWorld } from './stay-world.ts';

const holds: ReadonlyArray<[string, (w: StayWorld) => void]> = [
  ['all work is stopped', (w) => { w.lanes.usable = false; w.bus.emit('work.state', { stopped: true } as never); }],
  ['its agent is paused', (w) => { w.lanes.usable = false; w.bus.emit('agent.upserted', { ...w.org.require(AVA), status: 'paused' }); }],
];
const WORD = 'My background command "npm test" (bg_1) ended – exit 0.';
/** What the last started turn had in its input. */
const input = (w: StayWorld) => w.lanes.turns.at(-1)!.notes.map((note) => note.text).join('\n');

/** It rests after a turn that left something running: a command of this process, or a cloud job. */
function leftOpen(w: StayWorld, cloud = false) {
  const stopped: string[] = [];
  const { groupId, id } = resting(w);
  w.says('Run the tests.');
  assert.equal(w.starts(id), 2);
  Object.assign(w.s, { cloud: { jobs: { stop: (job: string) => { stopped.push(job); }, openFor: () => false } } });
  w.splits.commandStarted(id, cloud ? { id: 'bg_1', command: 'npm test', cloud: true } : { id: 'bg_1', command: 'npm test', log: 'C:\\logs\\bg_1.log', stop: () => { stopped.push('bg_1'); } });
  w.lanes.end(id, 'done', { answer: 'They run. I tell you how they end.' });
  assert.deepEqual([w.row(groupId).status, w.starts(id)], ['queued', 2]);
  return { groupId, id, stopped };
}

for (const [name, hold] of holds) {
  test(`${name} during the turn a command's end began: the next turn has that word`, () => {
    const w = stayWorld();
    const { groupId, id } = leftOpen(w);
    w.splits.commandEnded(id, 'bg_1', WORD);
    assert.equal(w.starts(id), 3);
    assert.ok(input(w).includes(WORD));
    hold(w);
    w.lanes.end(id, 'stopped');
    assert.deepEqual([w.row(groupId).status, w.row(groupId).error], ['queued', STAY_WAIT]);
    w.lanes.free();
    assert.equal(w.starts(id), 4);
    assert.ok(input(w).includes(WORD), input(w));
    w.lanes.end(id, 'done', { answer: 'All green.' });
    w.splits.pump();
    assert.equal(w.starts(id), 4, 'it reads that word once');
  });

  for (const cloud of [false, true]) {
    test(`${name} while it rests and its ${cloud ? 'cloud job' : 'command'} runs: that is stopped, and its next turn hears so`, () => {
      const w = stayWorld();
      const { id, stopped } = leftOpen(w, cloud);
      hold(w);
      assert.deepEqual(stopped, ['bg_1']);
      assert.equal(w.starts(id), 2, 'nothing starts while it holds');
      w.lanes.free();
      assert.equal(w.starts(id), 3);
      assert.match(input(w), new RegExp(`My ${cloud ? 'cloud job' : 'background command'} "npm test" \\(bg_1\\) did not run to its end\\. Stopped: `));
      w.lanes.end(id, 'done', { answer: 'I start them again tomorrow.' });
      w.splits.commandEnded(id, 'bg_1', WORD);
      assert.equal(w.starts(id), 3, 'its late end is no second word');
    });
  }

  test(`${name} during a turn that goes on from its own handover: that work goes on afterwards`, () => {
    const w = stayWorld();
    const { groupId, id } = resting(w);
    w.says('Restore the whole archive.');
    assert.equal(w.starts(id), 2);
    w.lanes.end(id, 'failed', { retryable: true, goesOn: true, error: 'It goes on from its own handover.' });
    assert.equal(w.starts(id), 3, 'it goes on at once');
    hold(w);
    w.lanes.end(id, 'stopped');
    assert.equal(w.row(groupId).status, 'queued');
    w.lanes.free();
    assert.equal(w.starts(id), 4, 'the cut work goes on');
    w.lanes.end(id, 'done', { answer: 'It is restored.' });
    w.splits.pump();
    assert.deepEqual([w.starts(id), w.stay(id)!.rests, w.stay(id)!.goesOn], [4, true, undefined], 'and then it rests');
  });
}

/** At work on a line, with a command it started in this turn. */
function atWork() {
  const w = stayWorld();
  const stopped: string[] = [];
  const { groupId, id } = resting(w);
  w.says('Run the tests.');
  w.splits.commandStarted(id, { id: 'bg_1', command: 'npm test', log: 'C:\\logs\\bg_1.log', stop: () => { stopped.push('bg_1'); } });
  return { w, groupId, id, stopped };
}
const byItself: ReadonlyArray<[string, Parameters<StayWorld['lanes']['end']>[2]]> = [
  ['to go on from its own handover', { retryable: true, goesOn: true, error: 'It goes on from its own handover.' }],
  ['to be tried again', { retryable: true, error: 'The connection was lost.' }],
];
const stop = (w: StayWorld) => { w.splits.stop({ conversationId: w.task }, 'human', undefined, true); };

for (const [how, end] of byItself) {
  for (const [name, hold] of holds) {
    test(`${name} as its turn ends by itself, ${how}: its command ends too, and the next turn hears so`, () => {
      const { w, groupId, id, stopped } = atWork();
      hold(w);
      w.lanes.end(id, 'failed', end);
      assert.deepEqual([stopped, w.row(groupId).status, w.starts(id)], [['bg_1'], 'queued', 2]);
      w.lanes.free();
      assert.equal(w.starts(id), 3);
      assert.match(input(w), /My background command "npm test" \(bg_1\) did not run to its end\. Stopped: /);
    });
  }

  test(`the person's Stop as its turn ends by itself, ${how}: it rests, its command ends, and only a new line starts it`, () => {
    const { w, groupId, id, stopped } = atWork();
    stop(w);
    w.lanes.end(id, 'failed', end);
    assert.deepEqual([stopped, w.row(groupId).error, w.starts(id), w.stay(id)!.goesOn], [['bg_1'], STAY_WAIT, 2, undefined]);
    w.splits.pump();
    assert.equal(w.starts(id), 2);
    w.says('Now only the short ones.');
    assert.equal(w.starts(id), 3);
  });
}

test('the person\'s Stop as its turn ends well: what it said stands, and its command ends', () => {
  const { w, groupId, id, stopped } = atWork();
  stop(w);
  w.lanes.end(id, 'done', { answer: 'They run.' });
  w.splits.pump();
  assert.deepEqual([stopped, w.row(groupId).error, w.starts(id)], [['bg_1'], STAY_WAIT, 2]);
});

const closed: ReadonlyArray<[string, (w: StayWorld) => unknown]> = [
  ['is done', (w) => w.s.tasks.finish(w.task, { status: 'done', summary: 'Done.' }, 'human')],
  ['is removed', (w) => w.s.tasks.remove(w.task, 'human')],
  ['goes to another agent', (w) => w.s.tasks.give(w.task, 'ag_ben', 'human')],
];
for (const [name, act] of closed) {
  test(`its task ${name} by the person's hand as its first turn ends well with a command open: that command ends, and it has no further turn`, async () => {
    const w = stayWorld();
    const stopped: string[] = [];
    const groupId = w.split([{ title: 'Backups', brief: 'Look after the backups.' }]);
    const { id } = w.row(groupId);
    w.splits.stayWith(id, { conversationId: w.task, taskId: w.task });
    w.splits.commandStarted(id, { id: 'bg_1', command: 'npm test', log: 'C:\\logs\\bg_1.log', stop: () => { stopped.push('bg_1'); } });
    await act(w);
    await new Promise<void>((resolve) => setTimeout(resolve, 20));
    w.lanes.end(id, 'done', { answer: 'They run. I tell you how they end.' });
    w.splits.commandEnded(id, 'bg_1', WORD);
    w.splits.pump();
    assert.deepEqual([stopped, w.row(groupId).status, w.starts(id), w.stay(id)], [['bg_1'], 'done', 1, undefined]);
  });
}

for (const order of ['before', 'after'] as const) {
  test(`the person's Stop ${order} a pause, both before the turn has ended: what was stopped does not come back`, () => {
    const { w, id, stopped } = atWork();
    if (order === 'before') stop(w);
    holds[1][1](w);
    if (order === 'after') stop(w);
    w.lanes.end(id, 'stopped');
    w.lanes.free();
    w.splits.pump();
    assert.deepEqual([stopped, w.starts(id), w.stay(id)!.rests], [['bg_1'], 2, true]);
  });
}

test('the person\'s Stop in a turn that goes on from its own handover: that work is over, and it rests', () => {
  const w = stayWorld();
  const { id } = resting(w);
  w.says('Restore the whole archive.');
  w.lanes.end(id, 'failed', { retryable: true, goesOn: true, error: 'It goes on from its own handover.' });
  assert.equal(w.starts(id), 3);
  w.splits.stop({ conversationId: w.task }, 'human', undefined, true);
  w.lanes.end(id, 'stopped');
  w.lanes.free();
  assert.deepEqual([w.starts(id), w.stay(id)!.rests, w.stay(id)!.goesOn], [3, true, undefined]);
});
