// 6.1.16: the stop of a cloud job is a row, and that row can fail to be kept (a full disk, a locked database). Until it is kept
// the job is held here all the same: it never goes out to its machine, whatever happens to the latch meanwhile. 6.1.22: also when
// Autark ends after the Resume; the jobs behind it go on; and the stop is told once, also when the mark that it was told is not kept.
// Owns: these checks with the real latch, jobs and wake queue (part-world.ts), and with two machines on one line (line-world.ts). Never: the Stop itself (stop-all.test.ts).

import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { bindWorkStop, WorkStop } from '../../../src/runtime/agents/work-stop.ts';
import { setRemovedHere } from '../../../src/runtime/devices/removed-here.ts';
import { DevicesRepo } from '../../../src/runtime/devices/repo.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import type { CloudJob } from '../../../src/shared/model/cloud-machine.ts';
import { record } from '../devices/sync-net.ts';
import { jobRow, offline } from './fake.ts';
import { MIN, TWO, world } from './line-world.ts';
import { app, jobWakes, tick, type App } from './part-world.ts';

function stage(t: TestContext) {
  const a = app(t);
  Object.assign(a.w.lanes, { setHalted() {}, haltAll: () => ({ runIds: [] }) });
  const stop = new WorkStop({ services: () => a.w.services });
  bindWorkStop(a.w.services, stop);
  return { a, stop };
}

/** From here on the stop of these jobs cannot be kept, until mend(); every other row can, but while `full` not that of the word itself.
 *  `tried`: how often in a row it failed. */
function unkept(t: TestContext, which: (job: CloudJob) => boolean = () => true, full = false) {
  const state = { fails: true, full, tried: 0, mend: () => { state.fails = false; state.full = false; } };
  const set = KvRepo.prototype.set;
  t.mock.method(KvRepo.prototype, 'set', function (this: KvRepo, ...row: Parameters<typeof set>) {
    const job = row[2] as CloudJob;
    if (state.full && row[0] === 'cloud.jobs.owed') throw new Error('disk full');
    if (state.fails && row[0] === 'cloud.jobs' && (job.stopping || job.state === 'stopped') && which(job)) { state.tried += 1; throw new Error('disk full'); }
    set.apply(this, row);
  });
  return state;
}

const states = (a: App, ...ids: string[]) => ids.map((id) => a.jobs().get(id)!.state);
const ran = (a: App, ...ids: string[]) => ids.map((id) => a.machine.ran.get(id) ?? 0);
const toldOf = (a: App, id: string) => jobWakes(a).flatMap((wake) => wake.split('\n\n')).filter((note) => note.includes(id));
/** The stop was tried `more` times again, and each of them failed. */
async function tries(state: { tried: number }, more: number): Promise<void> {
  const from = state.tried;
  for (let i = 0; i < 5_000 && state.tried < from + more; i++) await tick();
  assert.ok(state.tried >= from + more, 'it is tried again');
}

for (const latch of ['Stop all', 'this device left the company'] as const) {
  test(`${latch}, and Autark ends before the stop of a waiting job could be kept: the next start cannot keep it either, and nothing of that job goes out`, async (t) => {
    const { a, stop } = stage(t);
    const runs = await a.start();
    const waits = await a.start(undefined, { name: 'Build', behind: true });
    new DevicesRepo(a.w.db).upsert(record('dev_self00000001', { self: true, publicKey: 'own-key' }));
    const saves = unkept(t);
    if (latch === 'Stop all') stop.stop();
    a.restart('jobs first', () => {
      if (latch !== 'Stop all') { setRemovedHere(a.w.db, { key: 'own-key', at: 1, by: 'other-key' }, 1); return; }
      const next = new WorkStop({ services: () => a.w.services });
      bindWorkStop(a.w.services, next);
      next.restore();
      assert.equal(next.stopped, true);
    });
    a.clock.go(); // the one that ran comes to its own end: now it would be the other's turn
    await a.until('failed', runs.id);
    await tries(saves, 4);
    assert.deepEqual([states(a, waits.id), ran(a, runs.id, waits.id)], [['queued'], [1, 0]]);
    assert.equal(a.machine.sent.some((message) => message.text.includes(waits.id)), false, 'no word of it left this PC');

    saves.mend();
    await a.end();
    assert.deepEqual([states(a, runs.id, waits.id), ran(a, runs.id, waits.id)], [['failed', 'stopped'], [1, 0]]);
    assert.deepEqual([toldOf(a, runs.id).length, toldOf(a, waits.id).length], [1, 1], 'each is told once');
    assert.match(toldOf(a, waits.id)[0]!, /"Build" \(cj_\w+\) was stopped: /);
  });
}

test('a Resume before the stop could be kept does not give the job back; one started after the Resume runs', async (t) => {
  const { a, stop } = stage(t);
  const runs = await a.start();
  const waits = await a.start(undefined, { name: 'Build', behind: true });
  const saves = unkept(t);
  stop.stop();
  stop.resume();
  const later = await a.start(undefined, { name: 'Later', behind: true });
  a.clock.go();
  await a.until('failed', runs.id);
  await a.until('failed', later.id); // 6.1.22: it does not wait for the stop of another job
  await tries(saves, 2);
  assert.deepEqual([states(a, waits.id), ran(a, waits.id, later.id)], [['queued'], [0, 1]]);
  saves.mend();
  await a.end();
  assert.deepEqual([states(a, waits.id, later.id), ran(a, waits.id, later.id)], [['stopped', 'failed'], [0, 1]]);
  assert.deepEqual([toldOf(a, waits.id).length, toldOf(a, later.id).length], [1, 1]);
});

for (const kept of ['at once', 'only at the Resume', 'only after the Resume'] as const) {
  test(`6.1.22: a Resume, and Autark ends before the stop of a waiting job could be kept: it does not go out after the start either (the word is kept ${kept})`, async (t) => {
    const { a, stop } = stage(t);
    const runs = await a.start();
    const waits = await a.start(undefined, { name: 'Build', behind: true });
    const saves = unkept(t, undefined, kept !== 'at once');
    stop.stop();
    if (kept === 'only at the Resume') saves.full = false;
    stop.resume();
    if (kept === 'only after the Resume') { saves.full = false; a.jobs().poke('cm_one'); await tries(saves, 1); }
    a.restart('jobs first');
    assert.equal(stop.stopped, false, 'no latch gives that stop again');
    const later = await a.start(undefined, { name: 'Later', behind: true });
    a.clock.go();
    await a.until('failed', runs.id);
    await a.until('failed', later.id);
    assert.deepEqual([states(a, waits.id), ran(a, runs.id, waits.id, later.id)], [['queued'], [1, 0, 1]]);
    await tries(saves, 2);
    assert.equal(a.machine.sent.some((message) => message.text.includes(waits.id)), false, 'no word of it left this PC');

    saves.mend();
    await a.end();
    assert.deepEqual([states(a, waits.id), ran(a, waits.id), toldOf(a, waits.id).length], [['stopped'], [0], 1]);
    assert.deepEqual(a.kv.list('cloud.jobs.owed'), [], 'nothing is owed any more');
    a.restart('jobs first');
    await a.end();
    assert.deepEqual([ran(a, waits.id), toldOf(a, waits.id).length], [[0], 1]);
  });
}

test('6.1.22: the mark that a stop was told cannot be kept: it is told once, as soon as it can, in the same run and over a restart', async (t) => {
  for (const over of ['the same run', 'a restart'] as const) {
    const { a } = stage(t);
    const runs = await a.start();
    const waits = await a.start(undefined, { name: 'Build', behind: true });
    const set = KvRepo.prototype.set; let fails = true; let tried = 0;
    const saves = t.mock.method(KvRepo.prototype, 'set', function (this: KvRepo, ...row: Parameters<typeof set>) {
      const job = row[2] as CloudJob;
      if (fails && row[0] === 'cloud.jobs' && job.id === waits.id && job.state === 'stopped' && !job.notice) { tried += 1; throw new Error('disk full'); }
      set.apply(this, row);
    });
    try { a.jobs().stopAll('the person had stopped all agent work'); } catch { /* the stop itself is kept either way */ }
    assert.deepEqual([states(a, waits.id), tried], [['stopped'], 1]);
    assert.equal(toldOf(a, waits.id).length, 0, 'telling and marking are one: while the mark fails, nobody has been told');
    if (over === 'a restart') { a.restart('jobs first'); assert.ok(tried > 1, 'the start tries it'); }
    fails = false;
    if (over === 'a restart') a.restart('jobs first');
    a.clock.go();
    await a.until('stopped', runs.id);
    for (let i = 0; i < 2_000 && a.jobs().get(waits.id)!.notice; i++) await tick();
    assert.deepEqual([toldOf(a, waits.id).length, a.jobs().get(waits.id)!.notice], [1, undefined], over);
    a.restart('jobs first');
    await a.end();
    assert.deepEqual([toldOf(a, waits.id).length, ran(a, waits.id)], [1, [0]], over);
    saves.mock.restore();
  }
});

test('a job whose stop cannot be kept does not hold up the others, and a running one is told to stop as soon as it can be kept', async (t) => {
  const { a } = stage(t);
  const runs = await a.start();
  const second = await a.start(undefined, { name: 'Build', behind: true });
  const third = await a.start(undefined, { name: 'Lint', behind: true });
  const saves = unkept(t, (job) => job.id !== third.id);
  assert.throws(() => a.jobs().stopAll('the person had stopped all agent work'), /disk full/);
  assert.deepEqual(states(a, runs.id, second.id, third.id), ['running', 'queued', 'stopped']);
  saves.mend();
  await a.w.services.cloud!.machines.check('cm_one'); // pokes the loop: its next look
  await a.end();
  assert.deepEqual([states(a, runs.id, second.id, third.id), ran(a, second.id, third.id)], [['stopped', 'stopped', 'stopped'], [0, 0]]);
  assert.ok(a.machine.sent.some((message) => message.modes.includes('cancel')), 'the machine heard of it');
});

test('two machines: jobs whose rows cannot be kept go out on neither, also after a restart, and both machines do what was given later', async (t) => {
  const w = world(TWO());
  w.add('cj_a', 'cj_b', 'cj_c', 'cj_d'); await w.clock.run(1_000);
  assert.deepEqual([w.ran('cj_a'), w.ran('cj_b')], [['cm_one'], ['cm_two']]);
  const set = w.kv.set.bind(w.kv); let full = true;
  t.mock.method(w.kv, 'set', (...row: Parameters<typeof set>) => { if (full && ['cj_c', 'cj_d'].includes(row[1])) throw new Error('disk full'); set(...row); });
  assert.throws(() => w.jobs.stopAll('stopped'), /disk full/);
  w.add('cj_x', 'cj_y'); await w.clock.run(20 * MIN);
  assert.deepEqual(w.states(), { cj_a: 'stopped', cj_b: 'stopped', cj_c: 'queued', cj_d: 'queued', cj_x: 'running', cj_y: 'running' });
  assert.deepEqual([...w.ran('cj_x'), ...w.ran('cj_y')].sort(), ['cm_one', 'cm_two'], 'side by side');
  w.restart(); await w.clock.run(40 * MIN);
  assert.deepEqual(w.states(), { cj_a: 'stopped', cj_b: 'stopped', cj_c: 'queued', cj_d: 'queued', cj_x: 'done', cj_y: 'done' });
  assert.deepEqual([w.jobs.works('cm_one'), w.jobs.works('cm_two')], [true, true], 'neither gave up: each tries again');
  full = false; await w.clock.run(5 * MIN);
  assert.deepEqual([w.states().cj_c, w.states().cj_d, w.ran('cj_c'), w.ran('cj_d')], ['stopped', 'stopped', [], []]);
  assert.deepEqual(w.told.slice().sort(), ['cj_a stopped', 'cj_b stopped', 'cj_c stopped', 'cj_d stopped']);
});

test('its stop cannot be kept and no look gets through: once it can be kept, the cancel goes out, and "stopped" waits for the word of the machine', async (t) => {
  for (const reached of ['sent', 'running'] as const) {
    const w = world(undefined, { plan: () => ({ ms: 40 * MIN }) }); const machine = w.at('cm_one'); const look = machine.look.bind(machine);
    const cancels = () => machine.sent.filter((message) => message.modes.includes('cancel')).length;
    w.add('cj_a'); await w.clock.run(reached === 'sent' ? 100 : 30_000);
    assert.deepEqual(w.states(), { cj_a: reached });
    machine.look = async () => { throw offline(); };
    const set = w.kv.set.bind(w.kv); let full = true;
    const saves = t.mock.method(w.kv, 'set', (...row: Parameters<typeof set>) => { if (full && (row[2] as CloudJob).stopping) throw new Error('disk full'); set(...row); });
    assert.throws(() => w.jobs.stopAll('Stop all'), /disk full/);
    await w.clock.run(5 * MIN);
    if (reached === 'running') assert.equal(cancels(), 0, 'nothing says yet that it is to stop');
    full = false; await w.clock.run(3 * MIN);
    assert.deepEqual([cancels() > 0, w.states()], [true, { cj_a: reached }], reached);
    machine.look = look; await w.clock.run(10 * MIN);
    assert.deepEqual([w.states(), w.ran('cj_a'), w.wakes], [{ cj_a: 'stopped' }, ['cm_one'], []], reached);
    saves.mock.restore();
  }
});

test('its stop could not be kept at first and the machine takes no cancel: whoever gave the job hears of the stop, not of a silent machine', async (t) => {
  const w = world(undefined, { plan: () => ({ refused: 'changed' }) }); const machine = w.at('cm_one'); machine.full = true;
  w.add('cj_a'); await w.clock.run(100);
  const set = w.kv.set.bind(w.kv); let full = true;
  t.mock.method(w.kv, 'set', (...row: Parameters<typeof set>) => { if (full && (row[2] as CloudJob).stopping) throw new Error('disk full'); set(...row); });
  assert.throws(() => w.jobs.stopAll('Stop all'), /disk full/);
  await w.clock.run(2_000); full = false;
  await w.clock.run(20 * MIN);
  assert.deepEqual([w.states(), w.jobs.get('cj_a')!.why, w.told, w.wakes], [{ cj_a: 'failed' }, 'not_stopped', ['cj_a Stop all'], []]);
});

test('a job that waits for a switched-off plan, and its stop cannot be kept at first: it is tried again without that plan, and nobody hears that it failed', async (t) => {
  for (const reached of ['queued', 'sent'] as const) {
    const w = world(); const reads = w.reads();
    if (reached === 'queued') w.turn('acc_one', 'off');
    w.jobs.add(jobRow('cj_a', { files: [{ name: 'big.bin' }], at: w.clock.at })); await w.clock.run(100);
    reads[0].done(Buffer.alloc(6_000_000, 7)); await w.clock.run(100);
    w.turn('acc_one', 'off'); await w.clock.run(1_000);
    assert.deepEqual([w.states(), w.jobs.get('cj_a')!.unsent], [{ cj_a: reached }, reached === 'sent' ? true : undefined]);
    const set = w.kv.set.bind(w.kv); let full = true; let tried = 0;
    const saves = t.mock.method(w.kv, 'set', (...row: Parameters<typeof set>) => { const job = row[2] as CloudJob; if (full && (job.stopping || job.state === 'stopped')) { tried += 1; throw new Error('disk full'); } set(...row); });
    assert.throws(() => w.jobs.stopAll('Stop all'), /disk full/);
    await w.clock.run(10 * MIN);
    assert.ok(tried > 3 && tried < 40, `${reached}: tried ${tried} times`);
    assert.deepEqual(w.states(), { cj_a: reached });
    full = false; await w.clock.run(3 * MIN);
    assert.deepEqual([w.states(), w.wakes, w.told, w.ran('cj_a')], [{ cj_a: 'stopped' }, [], ['cj_a Stop all'], []], reached);
    saves.mock.restore();
  }
});
