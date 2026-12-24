// 6.1.33: what a save on this PC that fails (a full disk, a locked database) may not do to cloud jobs: end a machine's loop, end a
// job, keep a stop from being told, or make a stopped job look like it went with its machine.
// Owns: these checks, with the jobs of line-world.ts and part-world.ts. Never: a stop that itself cannot be kept – that is owed-stop.test.ts.

import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { OwedStop } from '../../../src/runtime/cloud/owed-stop.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { OPEN_JOB, type CloudJob } from '../../../src/shared/model/cloud-machine.ts';
import { memoryDb } from '../store/helpers.ts';
import { jobRow, quiet, T0 } from './fake.ts';
import { HOUR, MIN, TWO, world } from './line-world.ts';
import { app, jobWakes, type App } from './part-world.ts';

/** From here on a job's row that `which` picks cannot be kept; `tried`: how often that happened. */
function failing(t: TestContext, kv: KvRepo, which: (job: CloudJob) => boolean) {
  const set = kv.set.bind(kv); const state = { tried: 0 };
  t.mock.method(kv, 'set', (...row: Parameters<typeof set>) => {
    if (row[0] === 'cloud.jobs' && which(row[2] as CloudJob)) { state.tried += 1; throw new Error('database is locked'); }
    set(...row);
  });
  return state;
}
const toldOf = (a: App, id: string) => jobWakes(a).flatMap((wake) => wake.split('\n\n')).filter((note) => note.includes(id));

for (const [what, at] of [
  ['that it runs', (job: CloudJob) => job.state === 'running'],
  ['how it ended', (job: CloudJob) => job.state === 'done'],
] as const) {
  test(`the row that says ${what} cannot be kept once: the job ends as it did, runs once, and the one behind it runs`, async (t) => {
    const w = world(); let left = 1;
    const saves = failing(t, w.kv, (job) => job.id === 'cj_a' && at(job) && left-- > 0);
    w.add('cj_a', 'cj_b'); await w.clock.run(2 * HOUR);
    assert.equal(saves.tried, 1);
    assert.deepEqual([w.states(), w.ran('cj_a'), w.ran('cj_b'), w.wakes], [{ cj_a: 'done', cj_b: 'done' }, ['cm_one'], ['cm_one'], ['cj_a', 'cj_b']]);
  });
}

test('the end of a job cannot be kept for half an hour: its loop stays, tries with longer pauses, and goes on to the next one', async (t) => {
  const w = world(); let full = true;
  const saves = failing(t, w.kv, (job) => full && job.id === 'cj_a' && !OPEN_JOB.has(job.state));
  w.add('cj_a', 'cj_b'); await w.clock.run(HOUR);
  assert.deepEqual([w.states(), w.jobs.works('cm_one'), w.wakes], [{ cj_a: 'running', cj_b: 'queued' }, true, []]);
  assert.ok(saves.tried > 3 && saves.tried < 60, `tried ${saves.tried} times`);
  full = false; await w.clock.run(HOUR);
  assert.deepEqual([w.states(), w.ran('cj_a'), w.ran('cj_b'), w.wakes], [{ cj_a: 'done', cj_b: 'done' }, ['cm_one'], ['cm_one'], ['cj_a', 'cj_b']]);
});

test('that another machine takes a job cannot be kept once: that machine tries again and runs it', async (t) => {
  const w = world(TWO()); let left = 1;
  failing(t, w.kv, (job) => job.id === 'cj_b' && job.machine === 'cm_two' && job.state === 'queued' && left-- > 0);
  w.add('cj_a', 'cj_b'); await w.clock.run(12_000); // before the first look of the other machine's loop, which would start this one again
  assert.deepEqual([w.jobs.get('cj_b')!.machine, w.jobs.works('cm_two')], ['cm_two', true]);
  await w.clock.run(MIN);
  assert.deepEqual([w.states(), w.ran('cj_b')], [{ cj_a: 'running', cj_b: 'running' }, ['cm_two']]);
});

test('what has to be written with the send of a script cannot be kept for half an hour: the machine is not at fault, the job runs after', async (t) => {
  const w = world(); let full = true;
  const saves = failing(t, w.kv, (job) => full && job.state === 'sent' && !job.unsent);
  w.add('cj_a'); await w.clock.run(30 * MIN);
  assert.deepEqual([w.states(), w.machines.get('cm_one')!.state, w.ran('cj_a'), w.wakes], [{ cj_a: 'sent' }, 'ready', [], []]);
  assert.ok(saves.tried > 3 && saves.tried < 60, `tried ${saves.tried} times`);
  full = false; await w.clock.run(HOUR);
  assert.deepEqual([w.states(), w.ran('cj_a'), w.wakes], [{ cj_a: 'done' }, ['cm_one'], ['cj_a']]);
});

test('an old job cannot be removed: that is only a warning, the stopped job is told at once, and the next end removes it', async (t) => {
  const a = app(t);
  for (let i = 0; i < 25; i++) a.kv.set('cloud.jobs', `cj_old${i}`, jobRow(`cj_old${i}`, { at: T0 - 1000 + i, state: 'done', told: true, script: undefined }), T0);
  const runs = await a.start();
  const waits = await a.start(undefined, { name: 'Build', behind: true });
  const del = KvRepo.prototype.delete; let left = 1;
  t.mock.method(KvRepo.prototype, 'delete', function (this: KvRepo, ...row: Parameters<typeof del>) {
    if (row[0] === 'cloud.jobs' && left-- > 0) throw new Error('database is locked');
    return del.apply(this, row);
  });
  a.jobs().stopAll('the person had stopped all agent work');
  assert.deepEqual([toldOf(a, waits.id).length, a.jobs().get(waits.id)!.notice], [1, undefined]);
  await a.end();
  assert.deepEqual([toldOf(a, runs.id).length, a.jobs().list().filter((job) => job.told).length], [1, 20]);
});

test('whoever shows the jobs fails at a change: the stop is kept and told all the same', async (t) => {
  const a = app(t);
  await a.start();
  const waits = await a.start(undefined, { name: 'Build', behind: true });
  const look = t.mock.method(a.w.services.cloud!.further, 'look', () => { throw new Error('database is locked'); });
  a.jobs().stopAll('the person had stopped all agent work');
  assert.deepEqual([toldOf(a, waits.id).length, a.jobs().get(waits.id)!.notice], [1, undefined]);
  look.mock.restore();
  await a.end();
});

test('a machine is removed while a stop is still owed: its jobs end as stopped, not as gone with it', async (t) => {
  const w = world(); let full = true;
  w.add('cj_a', 'cj_b'); await w.clock.run(30_000);
  failing(t, w.kv, (job) => full && (!!job.stopping || job.state === 'stopped'));
  assert.throws(() => w.jobs.stopAll('Stop all'), /database is locked/);
  full = false; w.remove('cm_one');
  assert.deepEqual([w.states().cj_b, w.jobs.get('cj_a')!.why, w.jobs.get('cj_b')!.why], ['stopped', 'not_stopped', undefined]);
  assert.deepEqual([w.told.slice().sort(), w.wakes], [['cj_a Stop all', 'cj_b Stop all'], []]);
});

test('a stop that is being kept is not kept twice at once, whatever asks for it from inside', () => {
  const kv = new KvRepo(memoryDb()); const jobs = [jobRow('cj_a'), jobRow('cj_b')]; const halted: string[] = []; let again = true;
  const owed: OwedStop = new OwedStop({ kv: () => kv, now: () => T0, open: () => jobs, log: () => quiet, halt: (job) => { if (again) { again = false; owed.retry(); } halted.push(job.id); } });
  owed.all('Stop all');
  assert.deepEqual(halted, ['cj_a', 'cj_b']);
});
