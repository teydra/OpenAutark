// One line of jobs for all cloud machines (cloud/line.ts, 6.1.12): who takes the next job, and what happens to waiting jobs when a
// machine fails, is used up, signed out or removed. How a further machine comes and goes: further.test.ts.
// Owns: nothing in production. Never: a real start.

import assert from 'node:assert/strict';
import test from 'node:test';
import { CloudError } from '../../../src/runtime/cloud/channel.ts';
import type { CloudJob } from '../../../src/shared/model/cloud-machine.ts';
import { machineText } from '../../../src/shared/text/cloud-text.ts';
import { jobRow, machineRow, offline, T0 } from './fake.ts';
import { HOUR, MIN, row, THREE, TWO, world } from './line-world.ts';

test('one machine: ten jobs run one after the other on it, they all stand there, and none is started', async () => {
  const w = world(undefined, { plan: () => ({ ms: MIN }) });
  const ids = Array.from({ length: 10 }, (_, i) => `cj_${i}`);
  w.add(...ids);
  assert.deepEqual([w.counts(), w.jobs.line.views(w.jobs.open())[0].jobs.length], [{ free: 0, busy: 1, starting: 0, waiting: 9 }, 10]);
  assert.deepEqual(w.jobs.line.stands('cj_9', w.jobs.open()), { machine: 'cm_one', before: 9 });
  await w.clock.run(3 * HOUR);
  assert.deepEqual([w.wakes, w.starts.length, w.ids()], [ids, 0, ['cm_one']], 'and it stays, however long it has no job');
  assert.ok(ids.every((id) => w.ran(id).join() === 'cm_one'));
});

test('a machine says since when it works on its job: since it got it, not since the job was given (23.12.2026: one that had waited 59 minutes in the line looked like one that hung)', async () => {
  const w = world(undefined, { plan: () => ({ ms: 10 * MIN }) });
  w.add('cj_a', 'cj_b', 'cj_c');
  await w.clock.run(15 * MIN);
  const [machine] = w.jobs.line.views(w.jobs.open());
  const job = w.jobs.get('cj_b')!;
  assert.deepEqual([w.states().cj_a, w.states().cj_b, w.states().cj_c], ['done', 'running', 'queued']);
  assert.ok(job.sentAt! >= job.at + 10 * MIN, 'it waited for the first one');
  assert.equal(machineText(machine, String), `Working on "${job.name}" since ${job.sentAt}`);
  // One that waits there for its files is older than the one at work: the machine names the one it works on.
  const waits = { ...machine.jobs[1], id: 'cj_old', name: 'Old', at: job.at - 1 };
  assert.equal(machineText({ ...machine, jobs: [waits, ...machine.jobs] }, String), `Working on "${job.name}" since ${job.sentAt}`);
  assert.equal(machineText({ ...machine, jobs: [waits] }, String), 'Working on "Old"', 'not handed over yet: no time');
});

test('no job goes to a machine that is used up, signed out, failed or starting, and none hangs on it', async () => {
  for (const more of [{ state: 'limit', freeAt: T0 + 5 * HOUR }, { state: 'signed_out' }, { state: 'failed', why: 'offline' }, { state: 'starting' }] as const) {
    const w = world([row('cm_one'), row('cm_two', more)]);
    if (more.state === 'failed') w.at('cm_two').look = async () => { throw offline(); }; // it stays away; one that answers comes back: look-again.test.ts
    w.add('cj_a', 'cj_b', 'cj_c');
    await w.clock.run(2 * HOUR);
    assert.deepEqual([w.ran('cj_b'), w.ran('cj_c'), w.wakes.length], [['cm_one'], ['cm_one'], 3], more.state);
    assert.deepEqual([w.at('cm_two').sent.length, w.held], [0, []], `${more.state}: no job went there or was told that it waits`);
  }
});

test('a limit met on the second machine: the job it was handed stays there, the others go on on the first', async () => {
  const w = world(TWO());
  w.at('cm_two').faults.push(new CloudError('limit', 'x', { freeAt: T0 + 3 * HOUR }));
  w.add('cj_a', 'cj_b');
  await w.clock.run(1_000);
  w.add('cj_c', 'cj_d');
  await w.clock.run(2 * HOUR);
  assert.deepEqual([w.states().cj_b, w.ran('cj_c'), w.ran('cj_d'), w.starts.length], ['sent', ['cm_one'], ['cm_one'], 0]);
  await w.clock.run(2 * HOUR);
  assert.deepEqual([w.ran('cj_b'), w.wakes.length], [['cm_two'], 4]);
});

test('signed out everywhere: who waits hears it once, and the machine that comes back takes the line, not the one that held it', async () => {
  const out = { state: 'signed_out', since: T0 } as const;
  const w = world([row('cm_one', out), row('cm_two', out)]);
  w.add('cj_a', 'cj_b');
  await w.clock.run(HOUR);
  assert.deepEqual([[...w.held].sort(), w.starts.length], [['cj_a', 'cj_b'], 0]);
  await w.machines.check('cm_two');
  await w.clock.run(2 * HOUR);
  assert.deepEqual([w.ran('cj_a'), w.ran('cj_b'), w.held.length], [['cm_two'], ['cm_two'], 2]);
});

test('a machine that comes back after another one took its job leaves that job alone, also when it is stopped by then', async () => {
  for (const stopped of [false, true]) {
    const out = { state: 'signed_out', since: T0 } as const;
    const w = world([row('cm_one', out), row('cm_two', out)]);
    w.add('cj_a', 'cj_b');
    await w.clock.run(5 * MIN);
    await w.machines.check('cm_two');
    await w.clock.run(2 * MIN);
    assert.deepEqual([w.jobs.get('cj_a')!.machine, w.states().cj_a], ['cm_two', 'running']);
    if (stopped) w.jobs.stop('cj_a');
    await w.machines.check('cm_one');
    await w.clock.run(2 * HOUR);
    assert.deepEqual([w.ran('cj_a'), w.ran('cj_b').length, w.states()], [['cm_two'], 1, { cj_a: stopped ? 'stopped' : 'done', cj_b: 'done' }]);
    assert.ok(!w.at('cm_one').sent.some((one) => one.text.includes('cj_a')), 'nothing about it went to the machine that only held it');
  }
});

test('two jobs in the same moment, two free machines: one each, never one twice', async () => {
  const w = world(TWO());
  w.add('cj_a', 'cj_b');
  await w.clock.run(1_000);
  assert.deepEqual(w.jobs.line.views(w.jobs.open()).map((one) => one.jobs.map((job) => job.id)), [['cj_a'], ['cj_b']]);
  await w.clock.run(HOUR);
  assert.deepEqual([w.ran('cj_a'), w.ran('cj_b'), w.starts.length], [['cm_one'], ['cm_two'], 0]);
});

test('jobs that name their machine, as the version before wrote them, go to whichever is free', async () => {
  const w = world([machineRow(), row('cm_two')]); // the first one without the time it was added
  for (const [i, id] of ['cj_a', 'cj_b'].entries()) w.kv.set('cloud.jobs', id, jobRow(id, { at: T0 + i, machine: 'cm_one' }), T0);
  w.restart();
  await w.clock.run(HOUR);
  assert.deepEqual([w.ran('cj_a'), w.ran('cj_b')], [['cm_one'], ['cm_two']]);
});

test('a restart while three jobs run: each comes to its end where it was, once', async () => {
  const w = world(THREE());
  w.add('cj_a', 'cj_b', 'cj_c', 'cj_d');
  await w.clock.run(5 * MIN);
  w.restart();
  await w.clock.run(2 * HOUR);
  assert.deepEqual(['cj_a', 'cj_b', 'cj_c'].map(w.ran), [['cm_one'], ['cm_two'], ['cm_three']]);
  assert.deepEqual([w.ran('cj_d').length, [...w.wakes].sort()], [1, ['cj_a', 'cj_b', 'cj_c', 'cj_d']]);
});

test('a waiting job that was stopped never runs, also when the machine that becomes free would have been its next', async () => {
  const w = world(TWO());
  w.add('cj_a', 'cj_b', 'cj_c', 'cj_d');
  await w.clock.run(MIN);
  w.jobs.stop('cj_c');
  await w.clock.run(HOUR);
  assert.deepEqual([w.ran('cj_c'), w.ran('cj_d').length, w.wakes.includes('cj_c')], [[], 1, false]);
});

/** When this machine was looked at, from now on. */
function looksAt(w: ReturnType<typeof world>, id: string): number[] {
  const machine = w.at(id); const look = machine.look.bind(machine); const times: number[] = [];
  machine.look = () => { times.push(w.clock.at); return look(); };
  return times;
}
/** Until `ms` after a look, once the pauses are 60 s long. */
async function pastLook(w: ReturnType<typeof world>, looks: number[], ms: number): Promise<number> {
  await w.clock.run(10 * MIN);
  await w.clock.run(looks.at(-1)! + 60_000 - w.clock.at);
  const last = looks.at(-1)!;
  assert.equal(last, w.clock.at);
  await w.clock.run(ms);
  assert.equal(looks.at(-1), last);
  return last;
}
const pauses = (times: number[]) => times.slice(1).map((at, i) => at - times[i]);
const LONG = { plan: (job: string) => ({ ms: job === 'cj_long' ? 40 * MIN : MIN }) };

test('while a job waits, the end of the one before is seen within 15 s, however long that one ran', async () => {
  for (const [seconds, after] of [200, 437, 700, 985, 1400].flatMap((s) => [[s], [s, 'cj_a']]) as Array<[number, string?]>) {
    const w = world(undefined, { plan: (job) => ({ ms: job === 'cj_a' ? seconds * 1_000 : MIN }) });
    const looks = looksAt(w, 'cm_one');
    w.add('cj_a');
    w.jobs.add(jobRow('cj_b', after ? { after } : {}));
    await w.clock.run(HOUR);
    const given = (id: string) => w.at('cm_one').sent.find((one) => one.modes.includes('run') && one.text.includes(id))!.at;
    const free = given('cj_b') - (given('cj_a') + seconds * 1_000);
    assert.ok(free >= 0 && free <= 15_000, `after ${seconds} s the machine stood free for ${free / 1000} s`);
    const early = pauses(looks.filter((at) => at > given('cj_a') + MIN && at <= given('cj_b')));
    assert.ok(early.every((ms) => ms >= 15_000), `and no look comes sooner: ${early.join()}`);
  }
});

test('while nothing waits for this machine the pauses grow to 60 s and no further, also when another machine takes what comes', async () => {
  const w = world(TWO(), LONG);
  w.add('cj_long');
  const looks = looksAt(w, 'cm_one');
  await w.clock.run(10 * MIN);
  w.add('cj_other'); // the second machine is free and takes it
  await w.clock.run(20 * MIN);
  assert.deepEqual(w.ran('cj_other'), ['cm_two']);
  const steady = pauses(looks.filter((at) => at > T0 + 5 * MIN));
  assert.ok(steady.length > 20 && steady.every((ms) => ms === 60_000), steady.join());
  // Also while the other one still reads the files of what it took.
  w.kv.set('cloud.jobs', 'cj_files', jobRow('cj_files', { at: w.clock.at }), T0);
  assert.equal(w.jobs.line.lookIn('cm_one', 9, w.jobs.open()), 15_000, 'nobody has it yet');
  assert.equal(w.jobs.line.next('cm_two', w.jobs.open())!.id, 'cj_files');
  assert.equal(w.jobs.line.lookIn('cm_one', 9, w.jobs.open()), 60_000);
  w.jobs.close(); w.machines.close(); w.further.close();
});

test('a job that comes in during a long pause brings the next look forward to 15 s after the last, once for many jobs', async () => {
  for (const [into, next] of [[5_000, 15_000], [40_000, 40_000]]) {
    const w = world(undefined, LONG);
    w.add('cj_long');
    const looks = looksAt(w, 'cm_one');
    const last = await pastLook(w, looks, into);
    w.add('cj_b', 'cj_c', 'cj_d');
    await w.clock.run(50_000);
    assert.deepEqual(pauses([last, ...looks.filter((at) => at > last)]).slice(0, 2), [next, 15_000]);
  }
});

test('a job that is stopped in the moment another one comes in is told so at once', async () => {
  for (const first of ['stop', 'add']) {
    const w = world(undefined, LONG);
    w.add('cj_long');
    await pastLook(w, looksAt(w, 'cm_one'), 2_000);
    const at = w.clock.at;
    if (first === 'stop') { w.jobs.stop('cj_long'); w.add('cj_b'); } else { w.add('cj_b'); w.jobs.stop('cj_long'); }
    await w.clock.run(1_000);
    assert.equal(w.at('cm_one').sent.find((one) => one.modes.includes('cancel'))?.at, at, first);
  }
});

test('a job that builds on another waits for its machine, though one is free, and goes first there', async () => {
  const w = world(TWO(), { plan: (job) => ({ ms: job === 'cj_long' ? 20 * MIN : 5 * MIN }) });
  w.add('cj_a', 'cj_long');
  await w.clock.run(MIN);
  w.add('cj_line');
  w.jobs.add(jobRow('cj_child', { machine: 'cm_two', after: 'cj_long', at: w.clock.at }));
  await w.clock.run(12 * MIN);
  assert.deepEqual([w.ran('cj_line'), w.ran('cj_child'), w.states().cj_child], [['cm_one'], [], 'queued'], 'the first machine is free and leaves it');
  w.add('cj_more1', 'cj_more2', 'cj_more3');
  await w.clock.run(HOUR);
  assert.deepEqual([w.ran('cj_child'), w.starts.length], [['cm_two'], 0]);
  const second = [...w.at('cm_two').ran.keys()];
  assert.equal(second[1], 'cj_child', second.join());
});

test('a job that builds on another ends when that machine is removed or started anew, and never runs without its files', async () => {
  const gone = world(TWO());
  gone.add('cj_a', 'cj_b');
  await gone.clock.run(MIN);
  gone.jobs.add(jobRow('cj_child', { machine: 'cm_two', after: 'cj_b' }));
  await gone.clock.run(MIN);
  gone.remove('cm_two');
  await gone.clock.run(HOUR);
  assert.deepEqual([gone.jobs.get('cj_child')!.why, gone.jobs.get('cj_b')!.why, gone.ran('cj_child')], ['gone', 'gone', []]);

  const anew = world([row('cm_one'), row('cm_two', { state: 'starting', startedAt: T0 + MIN })]);
  anew.jobs.add(jobRow('cj_child', { machine: 'cm_two', after: 'cj_b' }));
  await anew.clock.run(10 * MIN);
  await anew.machines.check('cm_two'); // the new session is ready
  await anew.clock.run(HOUR);
  assert.deepEqual([anew.jobs.get('cj_child')!.why, anew.ran('cj_child')], ['lost', []]);
});

test('a machine removed with its job running takes only that job along; the line goes on on the others', async () => {
  const w = world(TWO());
  w.add('cj_a', 'cj_b', 'cj_c');
  await w.clock.run(MIN);
  w.remove('cm_one');
  await w.clock.run(2 * HOUR);
  assert.deepEqual([w.jobs.get('cj_a')!.why, w.ran('cj_b'), w.ran('cj_c'), w.states().cj_c], ['gone', ['cm_two'], ['cm_two'], 'done']);
});

test('with the last machine removed the whole line ends, and each agent hears it once', async () => {
  const w = world();
  w.add('cj_a', 'cj_b');
  await w.clock.run(MIN);
  w.remove('cm_one');
  await w.clock.run(HOUR);
  assert.deepEqual([w.jobs.list().map((job: CloudJob) => [job.state, job.why]), [...w.wakes].sort()], [[['failed', 'gone'], ['failed', 'gone']], ['cj_a', 'cj_b']]);
});
