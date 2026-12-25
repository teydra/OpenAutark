// 2.1.256: a cloud machine out of reach comes back by itself while a job waits (cloud/look-again.ts), and is left alone otherwise.
// Owns: nothing in production.

import assert from 'node:assert/strict';
import test from 'node:test';
import { LookAgain } from '../../../src/runtime/cloud/look-again.ts';
import type { CloudMachine } from '../../../src/shared/model/cloud-machine.ts';
import { jobRow, offline, T0 } from './fake.ts';
import { HOUR, MIN, row, world } from './line-world.ts';

const lost = (id: string, more: Partial<CloudMachine> = {}) => row(id, { state: 'failed', why: 'slow', ...more });
/** The first machine works for hours, so the second job waits in the line. */
const long = { plan: () => ({ ms: 10 * HOUR }) };
const twoJobs = (w: ReturnType<typeof world>) => { for (const id of ['cj_a', 'cj_b']) w.jobs.add(jobRow(id, { minutes: 600, at: w.clock.at })); };
/** The minutes at which this machine is looked at; `away`: no call gets through to it. */
function watched(w: ReturnType<typeof world>, id: string) {
  const machine = w.at(id); const seen = { at: [] as number[], away: true };
  const look = machine.look.bind(machine); const send = machine.send.bind(machine);
  machine.look = async () => { seen.at.push((w.clock.at - T0) / MIN); if (seen.away) throw offline(); return look(); };
  machine.send = async (...args) => { if (seen.away) throw offline({ unsent: true }); return send(...args); };
  return seen;
}

test('a machine out of reach is back a minute later, without a person, and takes the job that waits', async () => {
  const w = world([row('cm_one'), lost('cm_two')], long);
  twoJobs(w);
  await w.clock.run(MIN - 1);
  assert.deepEqual([w.at('cm_two').looks, w.counts().waiting, w.machines.get('cm_two')!.state], [0, 1, 'failed']);
  await w.clock.run(MIN);
  assert.deepEqual([w.ran('cj_a'), w.ran('cj_b'), w.machines.get('cm_two')!.state, w.counts().waiting], [['cm_one'], ['cm_two'], 'ready', 0]);
});

test('while it stays out of reach the looks grow rare: after 1, 2, 4, 8 and 16 minutes, then every 30', async () => {
  const w = world([row('cm_one'), lost('cm_two')], long);
  const two = watched(w, 'cm_two');
  twoJobs(w);
  await w.clock.run(2 * HOUR);
  assert.deepEqual(two.at, [1, 3, 7, 15, 31, 61, 91]);
  two.away = false;
  await w.clock.run(2 * MIN);
  assert.deepEqual([w.ran('cj_b'), two.at[7]], [['cm_two'], 121]);
});

test('nothing is looked at while no job waits, on a plan that is switched off, without a session, or after "Stop all"', async () => {
  const idle = world([row('cm_one'), lost('cm_two')], long);
  idle.jobs.add(jobRow('cj_a', { minutes: 600 })); // it runs, and none waits behind it
  await idle.clock.run(20 * MIN);
  assert.equal(idle.at('cm_two').looks, 0);

  const none = world([row('cm_one'), lost('cm_two', { session: undefined, why: 'window_closed' })], long);
  twoJobs(none);
  await none.clock.run(2 * HOUR);
  assert.deepEqual([none.at('cm_two').looks, none.starts.length], [0, 0], 'it is not started anew either');

  const off = world([row('cm_one'), lost('cm_two', { account: 'acc_two' })], long);
  off.turn('acc_two', 'off');
  twoJobs(off);
  await off.clock.run(2 * HOUR);
  assert.equal(off.at('cm_two').looks, 0);
  off.turn('acc_two', 'on');
  await off.clock.run(MIN);
  assert.deepEqual(off.ran('cj_b'), ['cm_two'], 'switched on again it is looked at');

  const stopped = world([row('cm_one'), lost('cm_two')], long);
  twoJobs(stopped);
  stopped.on.stopped = true;
  stopped.jobs.stopAll('The person stopped all agent work.');
  await stopped.clock.run(20 * MIN);
  assert.deepEqual([stopped.at('cm_two').looks, stopped.states().cj_b], [0, 'stopped']);
});

test('one look at a time: the next machine is asked once the one before it has answered', async () => {
  const w = world([row('cm_one'), lost('cm_two'), lost('cm_three')], long);
  twoJobs(w);
  let fail = (_error: Error) => {}; let asked = 0;
  w.at('cm_two').look = () => { asked += 1; return new Promise((_, reject) => { fail = reject; }); };
  await w.clock.run(10 * MIN);
  assert.deepEqual([asked, w.at('cm_three').looks], [1, 0]);
  fail(offline());
  await w.clock.run(1_000);
  assert.deepEqual([w.ran('cj_b'), w.machines.get('cm_two')!.why], [['cm_three'], 'offline']);
});

test('with every machine out of reach the line goes on with the first that answers, and the others are asked on', async () => {
  const w = world([lost('cm_one'), lost('cm_two')], long);
  const one = watched(w, 'cm_one'); // it holds the line, so it tries the oldest job, which never leaves this PC
  twoJobs(w);
  w.jobs.add(jobRow('cj_c', { minutes: 600, at: w.clock.at }));
  await w.clock.run(5 * MIN);
  assert.deepEqual([w.jobs.get('cj_a')!.why, w.ran('cj_b'), w.ran('cj_c')], ['not_sent', ['cm_two'], []]);
  one.away = false;
  await w.clock.run(10 * MIN);
  assert.deepEqual([w.ran('cj_a'), w.ran('cj_c')], [[], ['cm_one']]);
});

test('a machine whose own loop ends without a word is asked too; after the close none is', async () => {
  const { clock } = world();
  const asked: string[] = []; let works = true;
  const again = new LookAgain({
    clock, machines: { list: () => [lost('cm_two')], check: async (id) => { asked.push(id); return lost(id); } },
    jobs: { open: () => [jobRow('cj_a')], line: { waits: () => true } as never, works: () => works },
  });
  again.plan();
  await clock.run(5 * MIN);
  assert.deepEqual(asked, [], 'its loop asks it');
  works = false;
  await clock.run(MIN);
  assert.deepEqual(asked, ['cm_two']);
  again.close();
  again.plan();
  await clock.run(2 * HOUR);
  assert.equal(asked.length, 1);
});

test('closed while a look is still under way, it plans none after it', async () => {
  const { clock } = world();
  let asked = 0; let answer = () => {};
  const again = new LookAgain({
    clock, machines: { list: () => [lost('cm_two')], check: (id) => { asked += 1; return new Promise((resolve) => { answer = () => resolve(lost(id)); }); } },
    jobs: { open: () => [jobRow('cj_a')], line: { waits: () => true } as never, works: () => false },
  });
  again.plan();
  await clock.run(MIN);
  again.close();
  answer();
  await clock.run(2 * HOUR);
  assert.equal(asked, 1);
});

test('after a restart of Autark it is asked at once, without any change', async () => {
  const w = world([row('cm_one'), lost('cm_two')], long);
  const two = watched(w, 'cm_two');
  twoJobs(w);
  await w.clock.run(HOUR + 5 * MIN);
  assert.equal(two.at.at(-1), 61);
  w.restart();
  two.away = false;
  await w.clock.run(1_000);
  assert.deepEqual([w.ran('cj_a'), w.ran('cj_b')], [['cm_one'], ['cm_two']]);
});
