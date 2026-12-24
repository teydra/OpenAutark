// A stop with several cloud machines: whichever machine has the job, starts, is let go or does not answer, a stopped job begins
// nowhere, "stopped" is said only when it is known, and whoever started it hears of it once.

import assert from 'node:assert/strict';
import test from 'node:test';
import { CloudError } from '../../../src/runtime/cloud/channel.ts';
import { jobRow } from './fake.ts';
import { HOUR, MIN, TWO, world } from './line-world.ts';

const WHY = 'the person stopped all agent work';
const modes = (w: ReturnType<typeof world>, id: string) => w.at(id).sent.flatMap((one) => one.modes);

test('Stop all while a further machine starts: once it is ready it gets nothing, and every job is told of once', async () => {
  const w = world();
  w.add('cj_a'); w.ask('cj_b'); await w.clock.run(MIN);
  w.on.stopped = true; w.jobs.stopAll(WHY);
  assert.deepEqual(w.told, [`cj_a ${WHY}`, `cj_b ${WHY}`]);
  w.starts[0].ready(); await w.clock.run(10 * MIN);
  assert.deepEqual([w.ran('cj_a'), w.ran('cj_b')], [['cm_one'], []]);
  assert.deepEqual(w.states(), { cj_a: 'stopped', cj_b: 'stopped' });
  assert.deepEqual([w.told.length, w.wakes], [2, []]);
});

test('Stop all before the window of a further machine: none opens, also after a restart', async () => {
  const w = world();
  w.add('cj_a'); await w.clock.run(MIN);
  w.ask('cj_b'); w.on.stopped = true; w.jobs.stopAll(WHY);
  await w.clock.run(MIN); w.restart(); await w.clock.run(10 * MIN);
  assert.equal(w.starts.length, 0);
  assert.deepEqual(w.ids(), ['cm_one']);
});

test('a stop that Autark could not tell before it ended is told after the start, and the job without a machine begins nowhere', async () => {
  const w = world();
  w.add('cj_a'); w.ask('cj_b'); await w.clock.run(MIN);
  w.on.dies = true; w.jobs.stopAll(WHY);
  assert.deepEqual(w.told, []);
  w.on.dies = false; w.restart();
  assert.deepEqual([...w.told].sort(), [`cj_a ${WHY}`, `cj_b ${WHY}`]);
  await w.clock.run(10 * MIN); w.restart(); await w.clock.run(10 * MIN);
  assert.deepEqual([w.told.length, w.wakes, w.ran('cj_b')], [2, [], []]);
  assert.deepEqual(w.states(), { cj_a: 'stopped', cj_b: 'stopped' });
});

test('stopped in the moment the second machine takes it: while its files are read nothing goes out, once its script is on its way that machine is told', async () => {
  const w = world(TWO());
  w.add('cj_a'); await w.clock.run(MIN);
  const read = w.reads();
  w.jobs.add(jobRow('cj_b', { files: [{ name: 'a.txt' }], at: w.clock.at })); await w.clock.run(1_000);
  assert.equal(w.jobs.get('cj_b')!.machine, 'cm_two');
  w.jobs.stop('cj_b'); read[0].done(); await w.clock.run(MIN);
  assert.deepEqual([w.states().cj_b, modes(w, 'cm_two')], ['stopped', []]);

  w.add('cj_c'); await w.clock.run(1_000);
  assert.deepEqual([w.states().cj_c, w.jobs.get('cj_c')!.machine], ['sent', 'cm_two']);
  w.jobs.stop('cj_c'); await w.clock.run(5 * MIN);
  assert.equal(w.states().cj_c, 'stopped');
  assert.ok(modes(w, 'cm_two').includes('cancel') && !modes(w, 'cm_one').includes('cancel'));
  assert.deepEqual([w.states().cj_a, w.wakes], ['running', []]);
});

test('Stop all with jobs on two machines, one of them silent: one is stopped, of the other nobody says so', async () => {
  const w = world(TWO());
  w.at('cm_two').turnMs = MIN; // its model does not wait to the end of the job, so nothing there tells of that end by itself
  w.add('cj_a', 'cj_b', 'cj_c'); await w.clock.run(MIN);
  w.at('cm_two').deaf = Infinity;
  w.jobs.stopAll(WHY); await w.clock.run(HOUR);
  assert.deepEqual(w.states(), { cj_a: 'stopped', cj_b: 'failed', cj_c: 'stopped' });
  assert.equal(w.jobs.get('cj_b')!.why, 'not_stopped');
  assert.deepEqual([w.told.length, w.wakes, w.ran('cj_c')], [3, [], []]);
});

test('the machine of a job that is being stopped goes away: the job is not called stopped, and the line goes on elsewhere', async () => {
  const w = world(TWO());
  w.add('cj_a', 'cj_b', 'cj_c'); await w.clock.run(MIN);
  w.at('cm_two').deaf = Infinity;
  w.jobs.stop('cj_b'); await w.clock.run(1_000); w.remove('cm_two');
  assert.deepEqual([w.states().cj_b, w.jobs.get('cj_b')!.why], ['failed', 'not_stopped']);
  await w.clock.run(60 * MIN);
  assert.deepEqual([w.ran('cj_c'), w.wakes], [['cm_one'], ['cj_a', 'cj_c']]);
});

test('a machine that lost a waiting job to another one ends nothing of it, whatever goes wrong there afterwards', async () => {
  const w = world(TWO());
  const read = w.reads();
  w.jobs.add(jobRow('cj_a', { files: [{ name: 'a.txt' }] })); await w.clock.run(100);
  assert.equal(w.jobs.get('cj_a')!.machine, 'cm_one');
  w.machines.fault(w.machines.get('cm_one')!, new CloudError('offline', 'no way there')); await w.clock.run(100);
  assert.equal(w.jobs.get('cj_a')!.machine, 'cm_two');
  read[1].done(); await w.clock.run(MIN);
  assert.equal(w.states().cj_a, 'running');
  w.at('cm_two').deaf = 1; // the stop needs its second try there
  w.jobs.stop('cj_a'); read[0].fail(new Error('EBUSY')); await w.clock.run(10 * MIN);
  assert.deepEqual([modes(w, 'cm_one'), w.ran('cj_a'), w.states().cj_a], [[], ['cm_two'], 'stopped']);
});

test('a part\'s job that ran on the second machine brings its end once, also over a restart', async () => {
  const w = world(TWO());
  w.add('cj_a'); w.jobs.add(jobRow('cj_part', { splitId: 'sp_one', at: w.clock.at }));
  await w.clock.run(MIN); w.restart(); await w.clock.run(60 * MIN);
  assert.deepEqual([w.ran('cj_part'), w.wakes.filter((id) => id === 'cj_part'), w.told], [['cm_two'], ['cj_part'], []]);
});
