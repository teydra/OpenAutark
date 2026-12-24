// Jobs of a cloud machine against the fake one (fake.ts): each ends once, by the machine's own word, and wakes its agent once.

import assert from 'node:assert/strict';
import test from 'node:test';
import type { CloudJob } from '../../../src/shared/model/cloud-machine.ts';
import { CloudError } from '../../../src/runtime/cloud/channel.ts';
import { RESULT_BYTES } from '../../../src/runtime/cloud/bring-back.ts';
import { CloudJobs, type JobDeps } from '../../../src/runtime/cloud/jobs.ts';
import { CloudMachines } from '../../../src/runtime/cloud/machines.ts';
import { PIECE_OUT } from '../../../src/runtime/cloud/messages.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { memoryDb } from '../store/helpers.ts';
import { FakeClock, FakeFiles, FakeMachine, hash, jobRow, machineRow, offline, quiet, T0 } from './fake.ts';

const MIN = 60_000;

function world(more: Partial<JobDeps> = {}) {
  const kv = new KvRepo(memoryDb()); const clock = new FakeClock(); const cloud = new FakeMachine(clock); const files = new FakeFiles(); const wakes: CloudJob[] = [];
  kv.set('cloud.machines', 'cm_one', machineRow(), T0);
  let jobs: CloudJobs;
  const machines = new CloudMachines({ kv, channel: cloud, bundle: async () => '/bundle', account: () => 'acc_one', off: () => false, changed: (id) => jobs.poke(id), clock, log: quiet });
  const make = () => new CloudJobs({ kv, channel: cloud, machines, files, wake: (job) => { wakes.push(job); }, changed: () => {}, clean: (text) => text, whole: (act) => { act(); }, clock, log: quiet, ...more });
  jobs = make();
  return { kv, clock, cloud, files, wakes, machines, jobs, again: () => { jobs = make(); return jobs; }, modes: () => cloud.sent.flatMap((one) => one.modes) };
}

test('a short job: one message, no model turn, one wake with its end; the script does not stay here', async () => {
  const w = world();
  w.cloud.plan = () => ({ ms: 5_000, output: 'hello\n' });
  w.jobs.add(jobRow('cj_short'));
  await w.jobs.idle();
  assert.deepEqual(w.modes(), ['run'], 'the hook answered, so nothing was asked of a model');
  const job = w.jobs.get('cj_short')!;
  assert.deepEqual([job.state, job.exit, job.tail, job.ms, job.told, job.script], ['done', 0, 'hello\n', 5_000, true, undefined]);
  assert.deepEqual(w.wakes.map((one) => one.id), ['cj_short']);
  assert.deepEqual(w.files.dropped, ['cj_short']);
});

test('a job of 25 minutes stays awake through one waiting turn and is sent once', async () => {
  const w = world();
  w.cloud.plan = () => ({ ms: 25 * MIN, exit: 3 });
  w.jobs.add(jobRow('cj_long'));
  await w.jobs.idle();
  assert.deepEqual(w.modes(), ['run', 'wait']);
  const job = w.jobs.get('cj_long')!;
  assert.deepEqual([job.state, job.why, job.exit], ['failed', 'exit', 3]);
  assert.equal(w.wakes.length, 1);
  assert.ok(w.cloud.looks < 32, `${w.cloud.looks} looks in 25 minutes`);
});

test('when the model stops waiting too early the hook itself waits, before the machine sleeps', async () => {
  const w = world();
  w.cloud.plan = () => ({ ms: 25 * MIN });
  w.cloud.turnMs = MIN;
  w.jobs.add(jobRow('cj_hold'));
  await w.jobs.idle();
  assert.deepEqual(w.modes(), ['run', 'wait', 'hold']);
  assert.equal(w.jobs.get('cj_hold')!.state, 'done');
});

test('a machine that never answers gets the job twice, then it fails and wakes once', async () => {
  const w = world();
  w.cloud.deaf = 99;
  w.jobs.add(jobRow('cj_deaf'));
  await w.jobs.idle();
  assert.deepEqual(w.modes(), ['run', 'run']);
  assert.deepEqual([w.jobs.get('cj_deaf')!.state, w.jobs.get('cj_deaf')!.why], ['failed', 'no_answer']);
  assert.equal(w.wakes.length, 1);
});

test('a message that got lost is sent again and the job runs once', async () => {
  const w = world();
  w.cloud.deaf = 1;
  w.jobs.add(jobRow('cj_again'));
  await w.jobs.idle();
  assert.equal(w.jobs.get('cj_again')!.state, 'done');
  assert.equal(w.cloud.ran.get('cj_again'), 1);
});

test('no result after the time: the machine is asked before the job fails, never the clock alone', async () => {
  const w = world();
  w.cloud.plan = () => ({ ms: 10 * MIN });
  w.jobs.add(jobRow('cj_mute', { minutes: 10 }));
  w.clock.during = () => { w.cloud.deaf = 99; }; // it took the job and is never heard of again
  await w.jobs.idle();
  assert.deepEqual([w.jobs.get('cj_mute')!.state, w.jobs.get('cj_mute')!.why], ['failed', 'no_result']);
  assert.ok(w.clock.at >= T0 + 12 * MIN, 'not before its time and two minutes');
  assert.equal(w.modes().at(-1), 'hold', 'its last word was asked for');
  assert.equal(w.wakes.length, 1);
});

test('this PC slept for three hours: the look after it finds the end, so the job is done', async () => {
  const w = world();
  w.cloud.plan = () => ({ ms: 12 * MIN });
  w.jobs.add(jobRow('cj_slept', { minutes: 15 }));
  let slept = false;
  w.clock.during = () => { if (!slept && w.modes().includes('wait')) { slept = true; w.clock.at += 180 * MIN; } };
  await w.jobs.idle();
  assert.ok(slept);
  assert.equal(w.jobs.get('cj_slept')!.state, 'done');
});

test('a job the runner stopped at its time, one the machine lost asleep and one it refused each say so', async () => {
  const late = world();
  late.cloud.plan = () => ({ ms: 90 * MIN });
  late.jobs.add(jobRow('cj_late', { minutes: 5 }));
  await late.jobs.idle();
  assert.deepEqual([late.jobs.get('cj_late')!.state, late.jobs.get('cj_late')!.why], ['failed', 'timeout']);

  for (const minutes of [10, 40]) { // this PC slept, nobody waited there: within the job's time, and past it
    const asleep = world();
    asleep.cloud.plan = () => ({ ms: 25 * MIN });
    asleep.cloud.turnMs = 0;
    let slept = false;
    asleep.clock.during = () => { if (!slept && asleep.modes().includes('wait')) { slept = true; asleep.clock.at += minutes * MIN; } };
    asleep.jobs.add(jobRow('cj_asleep'));
    await asleep.jobs.idle();
    const job = asleep.jobs.get('cj_asleep')!;
    assert.deepEqual([job.state, job.why, job.exit], ['failed', 'asleep', undefined], `${minutes} minutes`);
    assert.equal(asleep.cloud.ran.get('cj_asleep'), 1, 'nothing is run a second time by itself');
  }

  const refused = world();
  refused.cloud.plan = () => ({ refused: 'error' });
  refused.jobs.add(jobRow('cj_refused'));
  await refused.jobs.idle();
  assert.deepEqual([refused.jobs.get('cj_refused')!.why, refused.jobs.get('cj_refused')!.detail], ['refused', 'no bash here']);
});

test('two jobs run one after the other, never two messages at once', async () => {
  const w = world();
  w.cloud.plan = () => ({ ms: 2 * MIN });
  w.jobs.add(jobRow('cj_a'));
  w.jobs.add(jobRow('cj_b', { at: T0 + 1 }));
  await w.jobs.idle();
  assert.deepEqual(w.wakes.map((one) => one.id), ['cj_a', 'cj_b']);
  const first = w.cloud.sent.findIndex((one) => one.text.includes('id="cj_b"'));
  assert.ok(w.cloud.sent.slice(first).every((one) => !one.text.includes('cj_a')), 'the second went out after the first was over');
  assert.ok(w.cloud.sent.every((one) => new Set(one.text.match(/cj_[ab]/g)).size === 1));
});

test('without an open job nothing is looked at and no timer runs', async () => {
  const w = world();
  w.jobs.recover();
  await w.jobs.idle();
  assert.deepEqual([w.clock.naps, w.cloud.looks, w.cloud.sent.length], [0, 0, 0]);
});

test('the wake comes first: one that could not be stored is told after the next start, and then not again', async () => {
  let broken = true; const told: string[] = [];
  const w = world({ wake: (job) => { if (broken) throw new Error('database is locked'); told.push(job.id); } });
  w.jobs.add(jobRow('cj_told'));
  await w.jobs.idle();
  assert.deepEqual([w.jobs.get('cj_told')!.state, w.jobs.get('cj_told')!.told], ['done', undefined]);
  broken = false;
  const next = w.again(); next.recover(); next.recover();
  assert.deepEqual(told, ['cj_told']);
});

test('after a restart a job that was handed over is looked for, not sent again', async () => {
  const w = world();
  w.cloud.plan = () => ({ ms: 8 * MIN, output: 'after the restart\n' });
  w.jobs.add(jobRow('cj_restart'));
  await new Promise<void>((resolve) => { w.clock.during = () => { if (w.jobs.get('cj_restart')?.state === 'running') resolve(); }; });
  w.jobs.close(); w.clock.during = undefined;
  await w.jobs.idle();
  assert.equal(w.jobs.get('cj_restart')!.state, 'running', 'a closing app ends no job');
  const next = w.again(); next.recover();
  await next.idle();
  assert.deepEqual([next.get('cj_restart')!.state, next.get('cj_restart')!.tail], ['done', 'after the restart\n']);
  assert.equal(w.modes().filter((mode) => mode === 'run').length, 1);
  assert.equal(w.wakes.length, 1);
});

test('signed out: the job stays, nothing is started until the plan is signed in again', async () => {
  const w = world();
  w.machines.accountChanged({ id: 'acc_one', state: 'ok' });
  w.cloud.faults.push(new CloudError('signed_out', 'Failed to authenticate'));
  w.jobs.add(jobRow('cj_out'));
  await new Promise((resolve) => { setTimeout(resolve, 50); });
  assert.deepEqual([w.machines.get('cm_one')!.state, w.jobs.get('cj_out')!.state], ['signed_out', 'sent']);
  const calls = w.cloud.sent.length + w.cloud.looks;
  await new Promise((resolve) => { setTimeout(resolve, 50); });
  assert.equal(w.cloud.sent.length + w.cloud.looks, calls, 'no call while signed out');
  w.machines.accountChanged({ id: 'acc_one', state: 'ok' }); // the person signed in

  await w.jobs.idle();
  assert.equal(w.jobs.get('cj_out')!.state, 'done');
  assert.equal(w.wakes.length, 1);
});

test('a used-up plan: the job waits for the time Claude named, with one call then', async () => {
  const w = world();
  w.cloud.faults.push(new CloudError('limit', "You've hit your limit", { freeAt: T0 + 90 * MIN }));
  w.jobs.add(jobRow('cj_limit'));
  await w.jobs.idle();
  assert.equal(w.jobs.get('cj_limit')!.state, 'done');
  assert.ok(w.cloud.sent[1].at >= T0 + 90 * MIN, 'nothing went out before the plan was free');
});

test('a used-up plan without a time from Claude: one try every half hour, and the job still gets its whole time after that', async () => {
  const w = world();
  for (let i = 0; i < 6; i += 1) w.cloud.faults.push(new CloudError('limit', 'Claude usage limit reached.'));
  w.cloud.plan = () => ({ ms: 25 * MIN });
  w.jobs.add(jobRow('cj_unnamed'));
  await w.jobs.idle();
  assert.deepEqual(w.cloud.sent.slice(0, 7).map((one) => (one.at - T0) / MIN), [0, 30, 60, 90, 120, 150, 180]);
  assert.deepEqual([w.jobs.get('cj_unnamed')!.state, w.modes().slice(6)], ['done', ['run', 'wait']], 'three hours of waiting are not the job\'s time');
});

test('a plan that was used up for hours before the job went out takes nothing from the job\'s time', async () => {
  const w = world();
  w.cloud.faults.push(new CloudError('limit', "You've hit your limit", { freeAt: T0 + 90 * MIN }));
  w.cloud.plan = () => ({ ms: 25 * MIN });
  w.jobs.add(jobRow('cj_whole'));
  await w.jobs.idle();
  assert.deepEqual([w.jobs.get('cj_whole')!.state, w.jobs.get('cj_whole')!.why], ['done', undefined]);
});

test('a session that no longer exists fails the job and the machine at once', async () => {
  const w = world();
  w.cloud.faults.push(new CloudError('gone', 'Session not found'));
  w.jobs.add(jobRow('cj_gone'));
  await w.jobs.idle();
  assert.deepEqual([w.jobs.get('cj_gone')!.why, w.machines.get('cm_one')!.state, w.machines.get('cm_one')!.why], ['gone', 'failed', 'gone']);
  assert.equal(w.cloud.sent.length, 1);
});

test('no internet: a job that was never sent gives up after a few tries, one that runs there is waited for', async () => {
  const before = world();
  for (let i = 0; i < 20; i += 1) before.cloud.faults.push(offline({ unsent: true }));
  before.jobs.add(jobRow('cj_offline'));
  await before.jobs.idle();
  assert.deepEqual([before.jobs.get('cj_offline')!.why, before.cloud.sent.length, before.machines.get('cm_one')!.why], ['not_sent', 6, 'offline']);

  const during = world();
  during.cloud.plan = () => ({ ms: 20 * MIN });
  let cut = false;
  during.clock.during = () => { if (!cut && during.modes().includes('wait')) { cut = true; for (let i = 0; i < 10; i += 1) during.cloud.faults.push(offline()); } };
  during.jobs.add(jobRow('cj_cut'));
  await during.jobs.idle();
  assert.equal(during.jobs.get('cj_cut')!.state, 'done');
});

test('a stop: a waiting job never runs, a running one is ended there; nobody is woken', async () => {
  const w = world();
  w.cloud.plan = () => ({ ms: 25 * MIN });
  w.jobs.add(jobRow('cj_run'));
  w.jobs.add(jobRow('cj_queued', { at: T0 + 1 }));
  w.jobs.stop('cj_queued');
  assert.equal(w.jobs.get('cj_queued')!.state, 'stopped');
  w.clock.during = () => { if (w.jobs.get('cj_run')?.state === 'running' && w.modes().includes('wait')) { w.clock.during = undefined; w.jobs.stop('cj_run'); } };
  await w.jobs.idle();
  assert.deepEqual(w.modes(), ['run', 'wait', 'cancel']);
  assert.equal(w.jobs.get('cj_run')!.state, 'stopped');
  assert.equal(w.cloud.ran.get('cj_queued'), undefined);
  assert.deepEqual(w.wakes, []);
});

test('a machine the person removed: its open jobs fail and say so, and nothing more is sent', async () => {
  const w = world();
  w.cloud.plan = () => ({ ms: 25 * MIN });
  w.jobs.add(jobRow('cj_removed'));
  w.clock.during = () => { if (w.jobs.get('cj_removed')?.state === 'running') { w.clock.during = undefined; w.machines.remove('cm_one'); w.jobs.drop('cm_one'); } };
  await w.jobs.idle();
  const sent = w.cloud.sent.length;
  assert.deepEqual([w.jobs.get('cj_removed')!.state, w.jobs.get('cj_removed')!.why, w.wakes.length], ['failed', 'gone', 1]);
  assert.equal(w.cloud.sent.length, sent);
});

test('files: a large one goes over in several messages and arrives whole, results come back checked and only the named ones', async () => {
  const w = world();
  const big = Buffer.alloc(12 * 1024 * 1024, 7); const back = Buffer.alloc(PIECE_OUT * 2 + 5, 'ä€');
  w.files.in.set('cj_files/big one.bin', big);
  w.cloud.plan = () => ({ files: { 'back.bin': back, 'empty.txt': Buffer.alloc(0), 'huge.bin': Buffer.alloc(RESULT_BYTES + 1), 'secret.txt': Buffer.from('nobody asked') } });
  w.jobs.add(jobRow('cj_files', { files: [{ name: 'big one.bin' }], results: ['back.bin', 'empty.txt', 'huge.bin', 'none.txt'].map((name) => ({ name })) }));
  await w.jobs.idle();
  assert.equal(hash(w.cloud.files('cj_files').get('big%20one.bin')!), hash(big));
  assert.ok(w.cloud.sent.every((one) => one.text.length <= 7_500_000), 'under what one message may hold');
  assert.deepEqual([...w.files.saved.keys()], ['cj_files/back.bin', 'cj_files/empty.txt']);
  assert.equal(hash(w.files.saved.get('cj_files/back.bin')!), hash(back));
  const [ok, empty, huge, none] = w.jobs.get('cj_files')!.results;
  assert.equal(ok.path, '/ws/cloud/cj_files/back.bin');
  assert.equal(empty.bytes, 0);
  assert.match(huge.problem!, /too large/);
  assert.match(none.problem!, /no such file/);
});

test('a result that arrives changed is not written', async () => {
  const w = world();
  w.cloud.plan = () => ({ files: { 'a.txt': Buffer.from('as it was there') } });
  w.cloud.spoil = () => Buffer.from('as somebody else wants it');
  w.jobs.add(jobRow('cj_spoiled', { results: [{ name: 'a.txt' }] }));
  await w.jobs.idle();
  assert.equal(w.files.saved.size, 0);
  assert.match(w.jobs.get('cj_spoiled')!.results[0].problem!, /changed/);
});

test('more of an ended job\'s output is fetched from the machine, not while it works', async () => {
  const w = world();
  const output = 'x'.repeat(50_000) + 'the part I want';
  w.cloud.plan = (id) => (id === 'cj_out1' ? { output } : { ms: 25 * MIN });
  w.jobs.add(jobRow('cj_out1'));
  await w.jobs.idle();
  assert.deepEqual(await w.jobs.output(w.jobs.get('cj_out1')!, 50_000, 100), { text: 'the part I want', from: 50_000, size: output.length });
  w.jobs.add(jobRow('cj_busy'));
  await assert.rejects(w.jobs.output(w.jobs.get('cj_out1')!, 0, 10), /works on a job/);
  await w.jobs.idle();
});
