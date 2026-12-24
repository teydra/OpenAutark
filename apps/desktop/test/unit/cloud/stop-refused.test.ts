// 6.1.18: what the fifth review of 24.12.2026 found: a machine that cannot write a cancel down refuses it, and that says nothing about the
// script there; a machine removed while it reads a job's files; a plan switched off during the last look before a job is given up.
// Owns: nothing in production (runtime/cloud/answers.ts, hand-over.ts, calls.ts). Never: a cancel that gets no answer at all (hand-over.test.ts).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { CloudJob } from '../../../src/shared/model/cloud-machine.ts';
import { jobRow, offline, T0 } from './fake.ts';
import { HOUR, MIN, TWO, world } from './line-world.ts';

type World = ReturnType<typeof world>;
const count = (w: World, mode: string) => w.at('cm_one').sent.flatMap((message) => message.modes).filter((one) => one === mode).length;

test('the machine refuses the cancel: the job is watched to its end, also over a restart, and only then the next one goes out', async () => {
  for (const reached of ['sent', 'running'] as const) for (const restarts of [false, true]) {
    const name = `${reached}, restart ${restarts}`;
    const w = world(); w.at('cm_one').full = true;
    w.add('cj_a', 'cj_b');
    await w.clock.run(reached === 'sent' ? 100 : 30_000);
    assert.equal(w.states().cj_a, reached, name);
    w.jobs.stop('cj_a');
    if (restarts) w.restart();
    await w.clock.run(20 * MIN - (w.clock.at - T0));
    assert.deepEqual([w.states(), count(w, 'cancel') > 0, count(w, 'run')], [{ cj_a: 'running', cj_b: 'queued' }, true, 1], name);
    await w.clock.run(HOUR);
    assert.deepEqual([w.states(), w.ran('cj_a'), w.ran('cj_b'), w.wakes], [{ cj_a: 'stopped', cj_b: 'done' }, ['cm_one'], ['cm_one'], ['cj_b']], name);
  }
});

test('the machine refuses the cancel of a script nobody saw there: it is not called stopped', async () => {
  for (const restarts of [false, true]) {
    const w = world(); const machine = w.at('cm_one'); machine.full = true; machine.deaf = 1;
    w.add('cj_a');
    await w.clock.run(100);
    w.jobs.stop('cj_a');
    if (restarts) w.restart();
    await w.clock.run(HOUR);
    assert.deepEqual([w.states(), w.jobs.get('cj_a')!.why, count(w, 'cancel') > 0], [{ cj_a: 'failed' }, 'not_stopped', true], `restart ${restarts}`);
  }
});

test('its stop cannot be kept here and its cancel is refused there: it is watched on, and "stopped" waits for its end', async (t) => {
  const w = world(); w.at('cm_one').full = true;
  w.add('cj_a', 'cj_b');
  await w.clock.run(100);
  const set = w.kv.set.bind(w.kv); let full = true;
  t.mock.method(w.kv, 'set', (...row: Parameters<typeof set>) => { if (full && row[1] === 'cj_a' && (row[2] as CloudJob).stopping) throw new Error('disk full'); set(...row); });
  assert.throws(() => w.jobs.stopAll('Stop all'), /disk full/);
  await w.clock.run(8 * MIN);
  assert.deepEqual([w.states(), count(w, 'cancel') > 0], [{ cj_a: 'running', cj_b: 'stopped' }, true]);
  full = false;
  await w.clock.run(HOUR);
  assert.deepEqual([w.states(), w.ran('cj_a'), w.wakes], [{ cj_a: 'stopped', cj_b: 'stopped' }, ['cm_one'], []]);
});

test('a machine removed while it reads the files of a job: the other one takes it, whether that is free or busy', async () => {
  for (const busy of [true, false]) {
    const w = world(TWO(), { plan: () => ({ ms: 5 * MIN }) }); const reads = w.reads();
    if (busy) w.add('cj_a');
    await w.clock.run(100);
    w.jobs.add(jobRow('cj_file', { files: [{ name: 'x.bin' }], at: w.clock.at }));
    await w.clock.run(100);
    assert.deepEqual([w.states().cj_file, reads.length], ['queued', 1]);
    w.remove(busy ? 'cm_two' : 'cm_one');
    await w.clock.run(100);
    reads[0].done();
    await w.clock.run(100);
    assert.deepEqual([w.states().cj_file === 'failed', w.wakes], [false, []], `busy ${busy}`);
    for (let i = 0; i < 20; i += 1) { await w.clock.run(MIN); for (const read of reads) read.done(); }
    assert.deepEqual([w.states().cj_file, w.ran('cj_file')], ['done', [busy ? 'cm_one' : 'cm_two']], `busy ${busy}`);
  }
});

test('only its files are there, and the plan is switched off during the last look before it is given up: it waits for the plan', async () => {
  const w = world(undefined, { plan: () => ({ ms: 2 * MIN }) }); const reads = w.reads(); const machine = w.at('cm_one');
  w.jobs.add(jobRow('cj_a', { files: [{ name: 'big.bin' }], minutes: 10, at: w.clock.at }));
  await w.clock.run(100);
  const look = machine.look.bind(machine); let looks = 0;
  machine.look = async () => { looks += 1; if (looks === 6) w.turn('acc_one', 'off'); throw offline(); };
  reads[0].done(Buffer.alloc(6_000_000, 7));
  await w.clock.run(2 * HOUR);
  assert.deepEqual([w.states(), w.wakes, w.held, looks], [{ cj_a: 'sent' }, [], ['cj_a'], 6]);
  machine.look = look; w.turn('acc_one', 'on');
  await w.clock.run(HOUR);
  assert.deepEqual([w.states(), w.ran('cj_a'), w.wakes], [{ cj_a: 'done' }, ['cm_one'], ['cj_a']]);
});
