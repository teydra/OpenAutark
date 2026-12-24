// 2.1.204 (23.12.2026): the person's "Stop all" (agents/work-stop.ts) ends every cloud job as it ends every command: one that runs,
// one that waits for its turn, one without a task, and one that is still being prepared. Who started it reads that once.
// Owns: these checks with the real latch, jobs and wake queue (part-world.ts). Never: that a wake waits for the Resume – that is
// files/shell-stop-all.test.ts – or for a paused task: tasks/stop-notices.test.ts.

import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { recoverTurns } from '../../../src/runtime/agents/turn-wakes.ts';
import { bindWorkStop, endWork, WorkStop } from '../../../src/runtime/agents/work-stop.ts';
import { CloudError } from '../../../src/runtime/cloud/channel.ts';
import { HELD_MS } from '../../../src/runtime/cloud/jobs.ts';
import { cloudTools } from '../../../src/runtime/cloud/tools.ts';
import { REMOVED_REASON, setRemovedHere } from '../../../src/runtime/devices/removed-here.ts';
import { DevicesRepo } from '../../../src/runtime/devices/repo.ts';
import { SplitServiceImpl } from '../../../src/runtime/splits/service.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { record } from '../devices/sync-net.ts';
import { CHAT, part, splitAndEnd } from '../splits/fixture.ts';
import { app, jobWakes, rowsOf, statusOf, textOf, tick, times, type App } from './part-world.ts';

const modes = (a: App) => a.machine.sent.flatMap((message) => message.modes);
/** Only a job that still waited here is known to be stopped at that moment. */
const told = (name: string, id: string, how = 'was told to stop') => `My cloud job "${name}" (${id}) ${how}: the person had stopped all agent work.`;
/** The queue joins the notes of one chat into one wake: each note by itself. */
const notes = (a: App) => jobWakes(a).flatMap((wake) => wake.split('\n\n')).sort();

function stage(t: TestContext) {
  const a = app(t);
  Object.assign(a.w.lanes, { setHalted() {}, haltAll: () => ({ runIds: [] }) });
  const stop = new WorkStop({ services: () => a.w.services });
  bindWorkStop(a.w.services, stop);
  return { a, stop };
}

test('"Stop all" ends the job that runs and the one behind it; each tells its agent once, also after a restart', async (t) => {
  const { a, stop } = stage(t);
  const runs = await a.start();
  const waits = await a.start(undefined, { name: 'Build', behind: true });
  stop.stop();
  assert.equal(a.jobs().get(waits.id)!.state, 'stopped', 'at once');
  await a.until('stopped', runs.id);
  const both = [told('Tests', runs.id), told('Build', waits.id, 'was stopped')].sort();
  assert.deepEqual([a.machine.ran.has(waits.id), modes(a).includes('cancel'), notes(a)], [false, true, both]);
  a.restart('jobs first');
  await a.end();
  assert.deepEqual(notes(a), both);
});

test('5.1.19: this device left its company: its cloud jobs end too, for that reason, and then the work of its turns', async (t) => {
  const { a } = stage(t);
  const order: string[] = [];
  const runs = await a.start();
  const waits = await a.start(undefined, { name: 'Build', behind: true });
  Object.assign(a.w.lanes, { haltAll: () => ({ runIds: [], endWork: () => order.push(a.jobs().get(waits.id)!.state) }) });
  endWork(a.w.services, REMOVED_REASON);
  assert.deepEqual(order, ['stopped'], 'after the jobs');
  await a.until('stopped', runs.id);
  assert.deepEqual([a.machine.ran.has(waits.id), modes(a).includes('cancel')], [false, true]);
  assert.equal(notes(a).length, 2);
  for (const note of notes(a)) assert.match(note, /: this device was removed from the company\.$/);
});

test('5.1.19: a job that is still being prepared when this device leaves its company is not given, and nothing says the person stopped it', async (t) => {
  const { a } = stage(t);
  const given = cloudTools[0].run({ script: 'echo test' }, a.ctx());
  endWork(a.w.services, REMOVED_REASON);
  assert.equal(textOf(await given as never), 'All agent work here ended while its files were read. Nothing was sent.');
  await tick();
  const [job] = a.jobs().list();
  assert.deepEqual([job.state, modes(a), notes(a)], ['stopped', [], [`My cloud job "Job" (${job.id}) was stopped: this device was removed from the company.`]]);
});

test('5.1.19: Autark ends after it kept that this device left and before it reached the jobs: the next start ends them, and none begins', async (t) => {
  const { a } = stage(t);
  const runs = await a.start();
  const waits = await a.start(undefined, { name: 'Build', behind: true });
  const self = record('dev_self00000001', { self: true, publicKey: 'own-key' });
  new DevicesRepo(a.w.db).upsert(self);
  a.restart('jobs first', () => setRemovedHere(a.w.db, { key: 'own-key', at: 1, by: 'other-key' }, 1));
  await a.end();
  assert.deepEqual([a.jobs().get(runs.id)!.state, a.jobs().get(waits.id)!.state], ['stopped', 'stopped']);
  assert.deepEqual([a.machine.ran.has(waits.id), modes(a).includes('cancel'), notes(a).length], [false, true, 2]);
  for (const note of notes(a)) assert.match(note, /: this device was removed from the company\.$/);
});

test('a job that was stopped before says nothing more, and a part is stopped with its job', async (t) => {
  const { a, stop } = stage(t);
  splitAndEnd(a.w, [part('A')]);
  const [one] = a.w.lanes.started;
  const own = await a.start(one);
  const before = await a.start(undefined, { name: 'Build', taskId: 'task_one', behind: true });
  await a.stop(before.id);
  stop.stop();
  await a.until('stopped', own.id);
  assert.equal(statusOf(a, one), 'stopped');
  assert.deepEqual([jobWakes(a), rowsOf(a)], [[], []]);
});

test('the job of a part that had ended: its line says it is told to stop, not that it runs, without a restart', async (t) => {
  const { a, stop } = stage(t);
  splitAndEnd(a.w, [part('A')]);
  const [one] = a.w.lanes.started;
  const job = await a.start(one);
  a.w.lanes.end(one, 'done', { answer: 'Finished: the tests run in the cloud.' });
  assert.equal(statusOf(a, one), 'done');
  stop.stop();
  await a.until('stopped', job.id);
  stop.resume();
  assert.deepEqual(rowsOf(a).map((row) => row.note), [told('Tests', job.id)]);
  const read = a.w.splits.pendingResults('ag_ava', CHAT)!.text;
  assert.ok(read.includes(told('Tests', job.id)));
  assert.doesNotMatch(read, /still runs/);
});

test('a job that is still being prepared at that moment is not given, and its agent reads so; after the Resume the next one runs', async (t) => {
  const { a, stop } = stage(t);
  const given = cloudTools[0].run({ script: 'echo test' }, a.ctx());
  stop.stop();
  assert.equal(textOf(await given as never), 'The person stopped all agent work while its files were read. Nothing was sent.');
  await tick();
  const [job] = a.jobs().list();
  assert.deepEqual([job.state, modes(a), notes(a)], ['stopped', [], [told('Job', job.id, 'was stopped')]], 'the turn that would read the answer ended with that stop');
  stop.resume();
  const { id } = await a.start();
  assert.equal(a.jobs().get(id)!.state, 'running');
  a.restart('jobs first');
  await a.end();
  assert.equal(notes(a).filter((note) => note.includes(job.id)).length, 1);
});

test('a Resume that comes while it is still being prepared does not give it either', async (t) => {
  const { a, stop } = stage(t);
  const given = cloudTools[0].run({ script: 'echo test' }, a.ctx());
  stop.stop();
  stop.resume();
  await given;
  await tick();
  const [job] = a.jobs().list();
  assert.deepEqual([job.state, modes(a), notes(a)], ['stopped', [], [told('Job', job.id, 'was stopped')]]);
});

test('Autark ends right after the first word it kept of such a job: after the start it does not run, and its agent reads the stop once', async (t) => {
  const { a, stop } = stage(t);
  const given = cloudTools[0].run({ script: 'echo test' }, a.ctx());
  stop.stop();
  stop.resume();
  const set = KvRepo.prototype.set;
  const crash = t.mock.method(KvRepo.prototype, 'set', function (this: KvRepo, ...row: Parameters<typeof set>) {
    set.apply(this, row);
    if (row[0] === 'cloud.jobs') throw new Error('Autark ended here');
  });
  await assert.rejects(given, /Autark ended here/);
  crash.mock.restore();
  a.restart('jobs first');
  await a.end();
  const [job] = a.jobs().list();
  assert.deepEqual([job.state, job.script, modes(a), notes(a)], ['stopped', undefined, [], [told('Job', job.id, 'was stopped')]]);
});

test('the one a stopped part was preparing is told to nobody: that part is stopped, and its origin sees that', async (t) => {
  const { a, stop } = stage(t);
  splitAndEnd(a.w, [part('A')]);
  const [one] = a.w.lanes.started;
  const given = cloudTools[0].run({ script: 'echo test' }, a.ctx(one));
  stop.stop();
  a.w.splits.stop({ splitId: one }, 'ag_ava');
  await given;
  await tick();
  assert.deepEqual([a.jobs().list().map((job) => job.state), modes(a), jobWakes(a), rowsOf(a)], [['stopped'], [], [], []]);
});

/** The job of a main turn on a machine whose plan has been signed out for so long that its agent was told: "stands still … its end still comes". */
async function standsStill(t: TestContext) {
  const { a, stop } = stage(t);
  const { id } = await a.start();
  a.clock.held = () => true;
  a.machine.faults.push(new CloudError('signed_out', 'signed out'));
  for (const ms of [0, HELD_MS]) { a.clock.at += ms; a.jobs().poke('cm_one'); for (let i = 0; i < 20; i++) await tick(); }
  assert.match(jobWakes(a).join(), /stands still/);
  return { a, stop, id };
}

test('a job that stood still for a sign-in and is stopped: the word that its end still comes goes, read by a cut turn or not', async (t) => {
  for (const taken of [false, true]) {
    const { a, stop, id } = await standsStill(t);
    if (taken) assert.equal(a.w.wakes.claim('ag_ava').length, 1);
    stop.stop();
    a.w.wakes.reconcile(); // a turn that took it was cut
    assert.deepEqual(notes(a), [told('Tests', id)]);
    a.restart('jobs first');
    assert.deepEqual(notes(a), [told('Tests', id)]);
  }
  const { a, id } = await standsStill(t);
  await a.stop(id);
  assert.deepEqual(jobWakes(a), [], 'its agent stopped it: nothing is left to say');
});

test('Autark ends in the moment that job is stopped: the word goes with a stop that was kept, and stays while the job goes on', async (t) => {
  for (const kept of [true, false]) {
    const { a, id } = await standsStill(t);
    const set = KvRepo.prototype.set; let ended = false; // from the job's own row on nothing is written any more
    const crash = t.mock.method(KvRepo.prototype, 'set', function (this: KvRepo, ...row: Parameters<typeof set>) {
      if (!ended && (row[0] !== 'cloud.jobs' || kept)) set.apply(this, row);
      ended ||= row[0] === 'cloud.jobs';
      if (ended) throw new Error('Autark ended here');
    });
    assert.throws(() => a.jobs().stopAll('the person had stopped all agent work'), /Autark ended here/);
    crash.mock.restore();
    a.restart('jobs first');
    const left = notes(a);
    assert.equal(left.length, 1, left.join());
    if (kept) assert.deepEqual(left, [told('Tests', id)]); else assert.match(left[0], /stands still/);
  }
});

test('a job that cannot be stopped at the start keeps nothing else from starting: it is watched again and its end is told', async (t) => {
  const { a, stop } = stage(t);
  const { id } = await a.start();
  const warned = t.mock.method(a.w.services.log, 'warn', () => {});
  const set = KvRepo.prototype.set;
  let fails = true;
  t.mock.method(KvRepo.prototype, 'set', function (this: KvRepo, ...row: Parameters<typeof set>) {
    if (fails && row[0] === 'cloud.jobs') throw new Error('disk full');
    set.apply(this, row);
  });
  stop.stop(); // the latch is kept, the job's own stop is not
  const settled = t.mock.fn(() => { fails = false; }); // the last step of the start
  a.restart('jobs first', () => {
    const next = new WorkStop({ services: () => a.w.services });
    bindWorkStop(a.w.services, next);
    next.restore();
    assert.equal(next.stopped, true);
    t.mock.method(SplitServiceImpl.prototype, 'settleCommands', settled);
  });
  assert.ok(settled.mock.callCount() > 0);
  assert.ok(warned.mock.calls.some((call) => String((call.arguments as unknown[])[0]) === 'cloud jobs not stopped at the start'));
  await a.end();
  assert.notEqual(a.jobs().get(id)!.state, 'running');
  assert.equal(jobWakes(a).filter((note) => note.includes(id)).length, 1);
});
test('its end takes the place of that word, also for a turn that took it and is cut', async (t) => {
  for (const taken of [false, true]) {
    const { a } = await standsStill(t);
    if (taken) assert.equal(a.w.wakes.claim('ag_ava').length, 1);
    await a.w.services.cloud!.machines.check('cm_one');
    await a.end();
    a.w.wakes.reconcile();
    const left = jobWakes(a).join('\n\n');
    assert.equal(times(left), 1, left);
    assert.doesNotMatch(left, /stands still/);
  }
});

test('Autark ends in "Stop all" before it reached the parts: the next start stops them and their job, and the Resume starts none', async (t) => {
  for (const order of ['parts first', 'jobs first'] as const) {
    const { a, stop } = stage(t);
    splitAndEnd(a.w, [part('A'), part('B')]);
    const both = [...a.w.lanes.started];
    const job = await a.start(both[0]);
    Object.assign(a.w.lanes, { haltAll: () => { throw new Error('Autark ended here'); } });
    assert.throws(() => stop.stop(), /Autark ended here/);
    assert.deepEqual([both.map((id) => statusOf(a, id)), a.jobs().get(job.id)!.stopping], [['running', 'running'], undefined], 'nothing had been reached');

    const start = t.mock.method(Object.getPrototypeOf(a.w.lanes), 'startSplit', () => 'busy'); // a halted dispatcher starts nothing
    const next = new WorkStop({ services: () => a.w.services });
    a.restart(order, () => bindWorkStop(a.w.services, next));
    a.w.splits.watch();
    recoverTurns(a.w.services);
    await a.until('stopped', job.id);
    assert.deepEqual(both.map((id) => statusOf(a, id)), ['stopped', 'stopped'], order);
    assert.equal(next.current().stoppedRuns, 2, 'both parts');

    start.mock.restore();
    next.resume();
    a.w.splits.pump();
    await a.end();
    assert.deepEqual([a.w.lanes.started, modes(a).filter((mode) => mode === 'run').length], [[], 1], order);
  }
});
