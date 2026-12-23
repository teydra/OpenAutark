// One line of jobs for up to three cloud machines (cloud/line.ts, 6.1.12): who takes the next job, when Autark starts a further
// machine, and what happens to waiting jobs when a machine fails, is used up, signed out, removed or no longer allowed.
// Every machine is a fake one (fake.ts) of its own, and all of them run on one clock, side by side.
// Owns: nothing in production. Never: a real start.

import assert from 'node:assert/strict';
import test from 'node:test';
import { CloudError, type MachineChannel } from '../../../src/runtime/cloud/channel.ts';
import { CloudJobs } from '../../../src/runtime/cloud/jobs.ts';
import { CloudMachines } from '../../../src/runtime/cloud/machines.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import type { CloudJob, CloudMachine } from '../../../src/shared/model/cloud-machine.ts';
import { memoryDb } from '../store/helpers.ts';
import { FakeClock, FakeFiles, FakeMachine, jobRow, machineRow, quiet, T0, type Plan } from './fake.ts';

const MIN = 60_000;
const HOUR = 60 * MIN;

/** Naps of several machines side by side: the time moves on to the next one that ends, and only when asked to. */
class SideBySide extends FakeClock {
  private readonly waiting = new Set<{ till: number; wake: () => void }>();
  override sleep(ms: number, signal?: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) { reject(new Error('aborted')); return; }
      const nap = { till: this.at + ms, wake: () => { this.waiting.delete(nap); resolve(); } };
      this.waiting.add(nap);
      signal?.addEventListener('abort', () => { this.waiting.delete(nap); reject(new Error('aborted')); }, { once: true });
    });
  }
  async run(ms: number): Promise<void> {
    const end = this.at + ms;
    for (;;) {
      for (let i = 0; i < 40; i += 1) await new Promise((resolve) => { setImmediate(resolve); });
      const next = [...this.waiting].sort((a, b) => a.till - b.till)[0];
      if (!next || next.till > end) break;
      this.at = Math.max(this.at, next.till);
      next.wake();
    }
    this.at = end;
  }
}

interface Start { id: string; quiet: boolean; at: number; account: string; ready: () => void; fail: (error: Error) => void }

/** This PC with `rows` as its machines. A start waits until the test lets it go on, as a window with a question does. */
function world(allowed: number, rows: CloudMachine[] = [machineRow({ startedAt: T0 - 1 })], more: { plan?: (job: string) => Plan } = {}) {
  const kv = new KvRepo(memoryDb()); const clock = new SideBySide();
  const there = new Map<string, FakeMachine>(); const every: Array<[string, FakeMachine]> = [];
  const starts: Start[] = []; const wakes: string[] = []; const held: string[] = [];
  let windows = 0; let most = 0;
  const on = { stopped: false };
  const put = (id: string): FakeMachine => {
    const made = new FakeMachine(clock); made.plan = more.plan ?? (() => ({ ms: 25 * MIN }));
    there.set(id, made); every.push([id, made]); return made;
  };
  const at = (id: string): FakeMachine => there.get(id) ?? put(id);
  const channel: MachineChannel = {
    start: (machine, _folder, _first, small = false) => {
      windows += 1; most = Math.max(most, windows);
      return new Promise<string>((resolve, reject) => {
        starts.push({
          id: machine.id, quiet: small, at: clock.at, account: machine.account,
          ready: () => { windows -= 1; put(machine.id); resolve(`session_${starts.length}`); },
          fail: (error) => { windows -= 1; reject(error); },
        });
      });
    },
    send: (machine, text) => at(machine.id).send(machine, text),
    look: (machine) => at(machine.id).look(),
  };
  for (const row of rows) { kv.set('cloud.machines', row.id, row, T0); at(row.id); }
  kv.set('cloud.line', 'machines', allowed, T0);
  const app = () => { // as compose/cloud.ts puts them together
    const parts: { jobs?: CloudJobs } = {};
    const machines = new CloudMachines({ kv, channel, clock, log: quiet, bundle: async () => '/bundle', account: () => 'acc_other', changed: (id) => { parts.jobs?.poke(id); parts.jobs?.spread(); } });
    const jobs = new CloudJobs({ kv, channel, machines, files: new FakeFiles(), wake: (job) => { wakes.push(job.id); }, held: (job) => { held.push(job.id); }, mayStart: () => !on.stopped, changed: () => {}, clean: (text) => text, clock, log: quiet });
    parts.jobs = jobs;
    return { machines, jobs };
  };
  const w = {
    kv, clock, starts, wakes, held, on, at, ...app(), most: () => most,
    add: (...ids: string[]) => { for (const id of ids) w.jobs.add(jobRow(id, { at: clock.at })); },
    remove: (id: string) => { w.machines.remove(id); w.jobs.drop(id); },
    restart: () => { w.jobs.close(); w.machines.close(); Object.assign(w, app()); w.machines.recover(); w.jobs.recover(); },
    /** Which machines really ran a job; never more than one, and once. */
    ran: (job: string) => every.flatMap(([id, one]) => Array.from({ length: one.ran.get(job) ?? 0 }, () => id)),
    states: (): Record<string, string> => Object.fromEntries(w.jobs.list().map((job) => [job.id, job.state])),
  };
  return w;
}
const row = (id: string, more: Partial<CloudMachine> = {}) => machineRow({ id, name: id, addedAt: T0 + ['cm_one', 'cm_two', 'cm_three'].indexOf(id), ...more });
const TWO = () => [row('cm_one'), row('cm_two')];
const THREE = () => [...TWO(), row('cm_three')];

test('three jobs, one machine, three allowed: one start after the other on the first one\'s plan, and each machine takes the oldest that waits', async () => {
  const w = world(3);
  w.add('cj_a', 'cj_b', 'cj_c');
  await w.clock.run(MIN);
  assert.deepEqual(w.starts.map((one) => [one.quiet, one.account]), [[true, 'acc_one']], 'one start, though two jobs wait');
  assert.deepEqual(w.states(), { cj_a: 'running', cj_b: 'queued', cj_c: 'queued' });
  w.starts[0].ready();
  await w.clock.run(MIN);
  assert.deepEqual([w.starts.length, w.most()], [2, 1], 'the second start came only after the first was over');
  w.starts[1].ready();
  await w.clock.run(HOUR);
  assert.deepEqual(['cj_a', 'cj_b', 'cj_c'].map(w.ran), [['cm_one'], [w.starts[0].id], [w.starts[1].id]]);
  assert.deepEqual(w.machines.list().map((one) => one.name), ['Cloud machine', 'Cloud machine 2', 'Cloud machine 3']);
  assert.deepEqual([w.starts.length, [...w.wakes].sort()], [2, ['cj_a', 'cj_b', 'cj_c']]);
});

test('one allowed: ten jobs run one after the other on the one machine, and Autark starts none', async () => {
  const w = world(1, undefined, { plan: () => ({ ms: MIN }) });
  const ids = Array.from({ length: 10 }, (_, i) => `cj_${i}`);
  w.add(...ids);
  assert.deepEqual([w.jobs.line.view(w.jobs.open()), w.jobs.line.views(w.jobs.open())[0].jobs.length], [{ machines: 1, waiting: 0 }, 10], 'they all stand at that machine');
  await w.clock.run(HOUR);
  assert.deepEqual([w.wakes, w.starts.length], [ids, 0]);
  assert.ok(ids.every((id) => w.ran(id).join() === 'cm_one'));
});

test('no first machine is started for a waiting job: that start is the person\'s', async () => {
  const w = world(3, []);
  w.jobs.spread();
  await w.clock.run(HOUR);
  assert.equal(w.starts.length, 0);
});

test('while a start stays open the jobs go on on the first machine, and the new one takes from the same line', async () => {
  const w = world(2);
  w.add('cj_a', 'cj_b', 'cj_c', 'cj_d');
  await w.clock.run(40 * MIN);
  assert.deepEqual([w.ran('cj_b'), w.starts.length], [['cm_one'], 1]);
  w.starts[0].ready();
  await w.clock.run(HOUR);
  assert.deepEqual([w.ran('cj_c'), w.ran('cj_d')], [[w.starts[0].id], ['cm_one']]);
});

test('a start that failed is not repeated by itself; the person\'s Try again starts that one, in sight', async () => {
  const w = world(3);
  w.add('cj_a', 'cj_b', 'cj_c');
  await w.clock.run(MIN);
  w.starts[0].fail(new CloudError('other', '', { why: 'window_closed' }));
  await w.clock.run(2 * HOUR);
  const second = w.machines.list()[1];
  assert.deepEqual([w.starts.length, second.state, second.why], [1, 'failed', 'window_closed']);
  assert.deepEqual([w.wakes, w.ran('cj_c')], [['cj_a', 'cj_b', 'cj_c'], ['cm_one']], 'nothing hung on it');
  w.machines.start(second.id);
  await w.clock.run(1_000);
  assert.deepEqual([w.starts.length, w.starts[1].id, w.starts[1].quiet, w.starts[1].account], [2, second.id, false, 'acc_one']);
  assert.deepEqual([w.machines.list().length, w.machines.get('cm_one')!.state], [2, 'ready'], 'the first one was not touched');
});

test('no further machine beside one that is used up, signed out, failed or starting, whatever waits', async () => {
  for (const more of [{ state: 'limit', freeAt: T0 + 5 * HOUR }, { state: 'signed_out' }, { state: 'failed', why: 'offline' }, { state: 'starting' }] as const) {
    const w = world(3, [row('cm_one'), row('cm_two', more)]);
    w.add('cj_a', 'cj_b', 'cj_c');
    await w.clock.run(2 * HOUR);
    assert.deepEqual([w.starts.length, w.ran('cj_b'), w.ran('cj_c'), w.wakes.length], [0, ['cm_one'], ['cm_one'], 3], more.state);
    assert.deepEqual([w.at('cm_two').sent.length, w.held], [0, []], `${more.state}: no job went there or was told that it waits`);
  }
});

test('a limit met on the second machine: the job it was handed stays there, the others go on on the first', async () => {
  const w = world(3, TWO());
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
  const w = world(2, [row('cm_one', out), row('cm_two', out)]);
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
    const w = world(2, [row('cm_one', out), row('cm_two', out)]);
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
, two free machines: one each, never one twice', async () => {
  const w = world(2, TWO());
  w.add('cj_a', 'cj_b');
  await w.clock.run(1_000);
  assert.deepEqual(w.jobs.line.views(w.jobs.open()).map((one) => one.jobs.map((job) => job.id)), [['cj_a'], ['cj_b']]);
  await w.clock.run(HOUR);
  assert.deepEqual([w.ran('cj_a'), w.ran('cj_b'), w.starts.length], [['cm_one'], ['cm_two'], 0]);
});

test('jobs that name their machine, as the version before wrote them, go to whichever is free', async () => {
  const w = world(2, [machineRow(), row('cm_two')]); // the first one without the time it was added
  for (const [i, id] of ['cj_a', 'cj_b'].entries()) w.kv.set('cloud.jobs', id, jobRow(id, { at: T0 + i, machine: 'cm_one' }), T0);
  w.restart();
  await w.clock.run(HOUR);
  assert.deepEqual([w.ran('cj_a'), w.ran('cj_b')], [['cm_one'], ['cm_two']]);
});

test('a restart while the second machine starts: its window counts as closed, nothing starts by itself, every job runs once', async () => {
  const w = world(3);
  w.add('cj_a', 'cj_b', 'cj_c');
  await w.clock.run(5 * MIN);
  w.restart();
  await w.clock.run(2 * HOUR);
  assert.deepEqual([w.starts.length, w.machines.list()[1].why], [1, 'window_closed']);
  assert.deepEqual(['cj_a', 'cj_b', 'cj_c'].map(w.ran), [['cm_one'], ['cm_one'], ['cm_one']]);
});

test('a restart while three jobs run: each comes to its end where it was, once', async () => {
  const w = world(3, THREE());
  w.add('cj_a', 'cj_b', 'cj_c', 'cj_d');
  await w.clock.run(5 * MIN);
  w.restart();
  await w.clock.run(2 * HOUR);
  assert.deepEqual(['cj_a', 'cj_b', 'cj_c'].map(w.ran), [['cm_one'], ['cm_two'], ['cm_three']]);
  assert.deepEqual([w.ran('cj_d').length, [...w.wakes].sort()], [1, ['cj_a', 'cj_b', 'cj_c', 'cj_d']]);
});

test('"Stop all" while the second machine starts: that one becomes ready and gets nothing, and no other starts', async () => {
  const w = world(3);
  w.add('cj_a', 'cj_b', 'cj_c');
  await w.clock.run(5 * MIN);
  w.on.stopped = true;
  w.jobs.stopAll('the person stopped all agent work');
  w.starts[0].ready();
  await w.clock.run(HOUR);
  assert.deepEqual([w.starts.length, w.machines.list()[1].state, w.at(w.starts[0].id).sent.length], [1, 'ready', 0]);
  assert.deepEqual([w.ran('cj_b'), w.ran('cj_c'), w.states()], [[], [], { cj_a: 'stopped', cj_b: 'stopped', cj_c: 'stopped' }]);
});

test('while all is stopped nothing starts for a job that waits', async () => {
  const w = world(3);
  w.on.stopped = true;
  w.add('cj_a', 'cj_b');
  await w.clock.run(10 * MIN);
  assert.equal(w.starts.length, 0);
});

test('a waiting job that was stopped never runs, also when the machine that becomes free would have been its next', async () => {
  const w = world(2, TWO());
  w.add('cj_a', 'cj_b', 'cj_c', 'cj_d');
  await w.clock.run(MIN);
  w.jobs.stop('cj_c');
  await w.clock.run(HOUR);
  assert.deepEqual([w.ran('cj_c'), w.ran('cj_d').length, w.wakes.includes('cj_c')], [[], 1, false]);
});

test('the number lowered while three run: all come to their end, the two above it take nothing new and stay until they are removed', async () => {
  const w = world(3, THREE());
  w.add('cj_a', 'cj_b', 'cj_c', 'cj_d', 'cj_e');
  await w.clock.run(MIN);
  w.jobs.line.allow(1); w.jobs.spread();
  await w.clock.run(3 * HOUR);
  assert.deepEqual(['cj_a', 'cj_b', 'cj_c', 'cj_d', 'cj_e'].map(w.ran), [['cm_one'], ['cm_two'], ['cm_three'], ['cm_one'], ['cm_one']]);
  assert.deepEqual(w.jobs.line.views([]).map((one) => one.rests), [undefined, true, true]);
});

test('a job that builds on another waits for its machine, though one is free, and goes first there', async () => {
  const w = world(2, TWO(), { plan: (job) => ({ ms: job === 'cj_long' ? 20 * MIN : 5 * MIN }) });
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
  const gone = world(2, TWO());
  gone.add('cj_a', 'cj_b');
  await gone.clock.run(MIN);
  gone.jobs.add(jobRow('cj_child', { machine: 'cm_two', after: 'cj_b' }));
  await gone.clock.run(MIN);
  gone.remove('cm_two');
  await gone.clock.run(HOUR);
  assert.deepEqual([gone.jobs.get('cj_child')!.why, gone.jobs.get('cj_b')!.why, gone.ran('cj_child')], ['gone', 'gone', []]);

  const anew = world(2, [row('cm_one'), row('cm_two', { state: 'starting', startedAt: T0 + MIN })]);
  anew.jobs.add(jobRow('cj_child', { machine: 'cm_two', after: 'cj_b' }));
  await anew.clock.run(10 * MIN);
  await anew.machines.check('cm_two'); // the new session is ready
  await anew.clock.run(HOUR);
  assert.deepEqual([anew.jobs.get('cj_child')!.why, anew.ran('cj_child')], ['lost', []]);
});

test('a machine removed with its job running takes only that job along; the line goes on on the others', async () => {
  const w = world(2, TWO());
  w.add('cj_a', 'cj_b', 'cj_c');
  await w.clock.run(MIN);
  w.jobs.line.allow(1); // else a further one would start in its place
  w.remove('cm_one');
  await w.clock.run(2 * HOUR);
  assert.deepEqual([w.jobs.get('cj_a')!.why, w.ran('cj_b'), w.ran('cj_c'), w.states().cj_c], ['gone', ['cm_two'], ['cm_two'], 'done']);
});

test('with the last machine removed the whole line ends, and each agent hears it once', async () => {
  const w = world(3);
  w.on.stopped = true; // no further one, so that all wait for this one
  w.add('cj_a', 'cj_b');
  await w.clock.run(MIN);
  w.remove('cm_one');
  await w.clock.run(HOUR);
  assert.deepEqual([w.jobs.list().map((job: CloudJob) => [job.state, job.why]), [...w.wakes].sort()], [[['failed', 'gone'], ['failed', 'gone']], ['cj_a', 'cj_b']]);
});
