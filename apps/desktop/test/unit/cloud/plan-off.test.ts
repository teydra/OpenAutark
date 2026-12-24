// 6.1.18: a Claude plan the person switched off in Settings gets no new cloud job, whatever its machines are doing; what runs there
// is looked after as before, and whoever waits hears once why. With its texts.
// Owns: nothing in production. Never: a real start.

import assert from 'node:assert/strict';
import test from 'node:test';
import { jobHeldNote, machineText } from '../../../src/shared/text/cloud-text.ts';
import { jobRow } from './fake.ts';
import { HOUR, MIN, row, world } from './line-world.ts';

/** Two machines, each on a plan of its own. */
const PLANS = () => [row('cm_one'), row('cm_two', { account: 'acc_two' })];

test('one machine, its plan switched off: no job goes there and who waits hears it once, also over a restart; switched on again they run', async () => {
  const w = world();
  w.turn('acc_one', 'off');
  w.add('cj_a', 'cj_b');
  await w.clock.run(9 * MIN);
  assert.deepEqual([w.at('cm_one').sent.length, w.held, w.jobs.openFor('ag_one', 'task_one')], [0, [], true]);
  await w.clock.run(HOUR);
  assert.deepEqual([[...w.held].sort(), w.jobs.openFor('ag_one', 'task_one')], [['cj_a', 'cj_b'], false], 'told, and the task no longer counts on it');
  w.restart();
  await w.clock.run(HOUR);
  assert.deepEqual([w.at('cm_one').sent.length, w.held.length, w.states()], [0, 2, { cj_a: 'queued', cj_b: 'queued' }]);
  w.turn('acc_one', 'on');
  await w.clock.run(2 * HOUR);
  assert.deepEqual([w.ran('cj_a'), w.ran('cj_b'), w.wakes], [['cm_one'], ['cm_one'], ['cj_a', 'cj_b']]);
  w.turn('acc_one', 'off');
  w.add('cj_c');
  await w.clock.run(HOUR);
  assert.deepEqual([w.ran('cj_c'), w.held.length], [[], 3], 'the next time it is told again');
});

test('two machines on two plans, one switched off: the other takes every job and nobody is told to wait', async () => {
  const w = world(PLANS());
  w.turn('acc_one', 'off');
  w.add('cj_a', 'cj_b', 'cj_c');
  await w.clock.run(1_000);
  assert.deepEqual(w.counts(), { free: 0, busy: 1, starting: 0, waiting: 2 });
  await w.clock.run(3 * HOUR);
  assert.deepEqual([w.ran('cj_a'), w.ran('cj_b'), w.ran('cj_c'), w.at('cm_one').sent.length, w.held], [['cm_two'], ['cm_two'], ['cm_two'], 0, []]);
  w.add('cj_d', 'cj_e');
  await w.clock.run(1_000);
  w.turn('acc_one', 'on'); // cm_two stands idle for long: with no job at this moment it would be let go
  await w.clock.run(HOUR);
  assert.deepEqual([w.ran('cj_d'), w.ran('cj_e')], [['cm_two'], ['cm_one']], 'switched on, it takes the one that waits');
});

test('a job that runs there goes on to its end and can be stopped; the next one waits', async () => {
  const w = world();
  w.add('cj_a', 'cj_b', 'cj_c');
  await w.clock.run(5 * MIN);
  w.turn('acc_one', 'off');
  await w.clock.run(HOUR);
  assert.deepEqual([w.states(), w.wakes, w.ran('cj_b')], [{ cj_a: 'done', cj_b: 'queued', cj_c: 'queued' }, ['cj_a'], []]);
  assert.deepEqual([...w.held].sort(), ['cj_b', 'cj_c'], 'the one that ran was never said to stand still');
  w.turn('acc_one', 'on');
  await w.clock.run(5 * MIN);
  assert.equal(w.states().cj_b, 'running');
  w.turn('acc_one', 'off');
  w.jobs.stop('cj_b');
  await w.clock.run(5 * MIN);
  assert.deepEqual([w.states().cj_b, w.at('cm_one').sent.at(-1)!.modes, w.ran('cj_c')], ['stopped', ['cancel'], []]);
});

test('switched off while a job\'s files are read: the other machine takes it, and with none nothing of it goes out', async () => {
  for (const rows of [PLANS(), [row('cm_one')]]) {
    const w = world(rows); const read = w.reads();
    w.jobs.add(jobRow('cj_f', { files: [{ name: 'a.txt' }], at: w.clock.at }));
    await w.clock.run(100);
    w.turn('acc_one', 'off');
    for (let i = 0; i < 6; i += 1) { for (const one of read.splice(0)) one.done(); await w.clock.run(100); }
    await w.clock.run(HOUR);
    assert.deepEqual([w.at('cm_one').sent.length, w.ran('cj_f'), w.held], rows.length > 1 ? [0, ['cm_two'], []] : [0, [], ['cj_f']]);
  }
});

test('switched off between two messages of one job: the second waits, and the job runs once when the plan is on again', async () => {
  const w = world(); const read = w.reads();
  w.jobs.add(jobRow('cj_f', { files: [{ name: 'big.bin' }], at: w.clock.at }));
  await w.clock.run(100);
  read[0].done(Buffer.alloc(6_000_000, 7));
  await w.clock.run(100);
  assert.deepEqual([w.states().cj_f, w.at('cm_one').sent.length], ['sent', 1]);
  w.turn('acc_one', 'off');
  await w.clock.run(HOUR);
  assert.deepEqual([w.at('cm_one').sent.length, w.ran('cj_f'), w.held], [1, [], ['cj_f']]);
  w.turn('acc_one', 'on');
  await w.clock.run(2 * HOUR);
  assert.deepEqual([w.states().cj_f, w.ran('cj_f'), w.wakes], ['done', ['cm_one'], ['cj_f']]);
});

test('a job that needs an earlier one\'s files waits for that machine, though another is free', async () => {
  const w = world(PLANS());
  w.add('cj_a');
  await w.clock.run(HOUR);
  assert.deepEqual(w.ran('cj_a'), ['cm_one']);
  w.turn('acc_one', 'off');
  w.jobs.add(jobRow('cj_next', { machine: 'cm_one', after: 'cj_a', session: 'session_fake', at: w.clock.at }));
  await w.clock.run(HOUR);
  assert.deepEqual([w.ran('cj_next'), w.held], [[], ['cj_next']]);
  w.turn('acc_one', 'on');
  await w.clock.run(HOUR);
  assert.deepEqual(w.ran('cj_next'), ['cm_one']);
});

test('what a reader sees: the plan is switched off, beside a job that still runs, and never in place of a worse state', () => {
  type View = Parameters<typeof machineText>[0];
  const off = 'This Claude plan is switched off in Settings › Models';
  const text = (state: View['state'], jobs: View['jobs'] = []) => machineText({ state, since: 1, off: 1, jobs }, String);
  const job = (state: 'queued' | 'running') => ({ id: 'cj_a', name: 'Tests', state, at: 1, agentId: 'ag_one', ...(state === 'running' ? { sentAt: 5 } : {}) });
  assert.deepEqual([text('ready'), text('asleep'), text('limit'), text('working', [job('queued')])], [off, off, off, off]);
  assert.equal(text('working', [job('queued'), job('running')]), `Working on "Tests" since 5. ${off}`);
  assert.equal(text('signed_out'), 'Claude Code is signed out on this PC');
  assert.match(text('failed'), /^Not reachable/);
  const note = (state: 'ready' | 'signed_out') => jobHeldNote({ id: 'cj_a', name: 'Tests' }, { state });
  assert.match(note('ready'), /^My cloud job "Tests" \(cj_a\) stands still: the Claude plan of its machine is switched off in Settings › Models.*its end still comes by itself after that\.$/);
  assert.match(note('signed_out'), /signed out on this PC.*after the sign-in\.$/);
});
