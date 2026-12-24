// Further cloud machines (cloud/further.ts, 6.1.12): when an agent gets one and when it reads why not, what a refused start leaves
// behind, and when a machine without work goes again. Who takes which job: line.test.ts.
// Owns: nothing in production. Never: a real start.

import assert from 'node:assert/strict';
import test from 'node:test';
import { CloudError } from '../../../src/runtime/cloud/channel.ts';
import { FurtherMachines } from '../../../src/runtime/cloud/further.ts';
import { CloudLine } from '../../../src/runtime/cloud/line.ts';
import type { CloudJob } from '../../../src/shared/model/cloud-machine.ts';
import { FakeClock, jobRow, T0 } from './fake.ts';
import { HOUR, MIN, row, THREE, TWO, world } from './line-world.ts';

test('two agents ask while the one machine works: one window after the other on its plan, and three jobs run side by side', async () => {
  const w = world();
  w.add('cj_a');
  assert.deepEqual([w.ask('cj_b'), w.ask('cj_c')], ['Cloud machine 2', 'Cloud machine 3']);
  await w.clock.run(MIN);
  assert.deepEqual(w.starts.map((one) => [one.quiet, one.account]), [[true, 'acc_one']], 'the second window waits for the first');
  assert.deepEqual(w.counts(), { free: 0, busy: 1, starting: 2, waiting: 2 });
  w.starts[0].ready();
  await w.clock.run(MIN);
  assert.deepEqual([w.starts.length, w.most()], [2, 1]);
  w.starts[1].ready();
  await w.clock.run(30 * MIN);
  assert.deepEqual(['cj_a', 'cj_b', 'cj_c'].map(w.ran), [['cm_one'], [w.starts[0].id], [w.starts[1].id]]);
  assert.deepEqual([w.starts.length, [...w.wakes].sort()], [2, ['cj_a', 'cj_b', 'cj_c']]);
});

test('jobs and machines keep the order they came in, also in one millisecond and after the PC clock was set back', async () => {
  const w = world();
  w.add('cj_z', 'cj_m', 'cj_a');
  w.clock.at -= HOUR;
  assert.deepEqual([w.ask('cj_b'), w.ask('cj_0')], ['Cloud machine 2', 'Cloud machine 3']);
  assert.deepEqual(w.jobs.list().map((job) => job.id), ['cj_z', 'cj_m', 'cj_a', 'cj_b', 'cj_0']);
  assert.deepEqual(w.machines.list().map((one) => one.name), ['Cloud machine', 'Cloud machine 2', 'Cloud machine 3'], 'the person\'s own stays the first');
  w.jobs.close(); w.machines.close(); w.further.close();
});

test('no job starts a machine by itself, however many wait', async () => {
  const w = world();
  w.add('cj_a', 'cj_b', 'cj_c', 'cj_d');
  await w.clock.run(3 * HOUR);
  assert.deepEqual([w.starts.length, w.wakes.length], [0, 4]);
});

test('asked for while one is free: the job goes there and nothing starts; the next one in the same moment gets its machine', async () => {
  const w = world();
  assert.equal(w.ask('cj_a'), 'A cloud machine is free, so no further one was started.');
  assert.deepEqual([w.states().cj_a !== 'done', w.counts()], [true, { free: 0, busy: 1, starting: 0, waiting: 0 }]);
  assert.equal(w.ask('cj_b'), 'Cloud machine 2');
  await w.clock.run(MIN);
  assert.deepEqual([w.ran('cj_a'), w.starts.length], [['cm_one'], 1]);
});

test('enough on their way: who asks for a job that a starting machine will take starts none', async () => {
  const w = world();
  w.add('cj_a');
  w.ask('cj_b');
  assert.deepEqual(w.further.start(0, String), { none: '1 cloud machine is starting already, enough for the jobs that wait, so no further one was started.' });
  w.add('cj_c');
  assert.ok('machine' in w.further.start(0, String), 'a second waiting job is not covered by one start');
  assert.match((w.further.start(0, String) as { none: string }).none, /^2 cloud machines are starting already/);
});

test('a start whose turn comes when no job needs it any more is withdrawn without a trace', async () => {
  const w = world();
  w.add('cj_a');
  w.ask('cj_b'); w.ask('cj_c');
  await w.clock.run(MIN);
  w.jobs.stop('cj_c');
  w.starts[0].ready();
  await w.clock.run(MIN);
  assert.deepEqual([w.starts.length, w.ids()], [1, ['cm_one', w.starts[0].id]]);
});

test('while a start stays open the jobs go on on the first machine, and the new one takes from the same line', async () => {
  const w = world();
  w.add('cj_a');
  w.ask('cj_b');
  w.add('cj_c', 'cj_d');
  await w.clock.run(40 * MIN);
  assert.deepEqual([w.ran('cj_b'), w.starts.length], [['cm_one'], 1]);
  w.starts[0].ready();
  await w.clock.run(HOUR);
  assert.deepEqual([w.ran('cj_c'), w.ran('cj_d')], [[w.starts[0].id], ['cm_one']]);
});

test('Claude says no to a start: its job stays in the line, the next agent reads why, and later the same place is used again', async () => {
  for (const [error, why, over] of [
    [new CloudError('limit', 'x', { freeAt: T0 + 10 * MIN }), new RegExp(`Plan limit reached.*${T0 + 10 * MIN}.*; further cloud machines start only on the plan of Cloud machine`), () => {}],
    [new CloudError('signed_out', 'x'), /signed out.*; further cloud machines start only on the plan of Cloud machine/, (w: ReturnType<typeof world>) => w.machines.accountChanged({ id: 'acc_one', state: 'ok' })],
  ] as const) {
    const w = world();
    w.add('cj_a');
    w.ask('cj_b');
    await w.clock.run(1_000);
    w.starts[0].fail(error);
    await w.clock.run(1_000);
    assert.equal(w.states().cj_b, 'queued');
    assert.match(w.ask('cj_c'), why);
    await w.clock.run(11 * MIN);
    assert.equal(w.starts.length, 1, 'and nobody tries it again by itself');
    over(w);
    await w.clock.run(1_000);
    assert.equal(w.ask('cj_d'), 'Cloud machine 2');
    await w.clock.run(1_000);
    assert.deepEqual([w.starts.length, w.ids()], [2, ['cm_one', w.starts[0].id]]);
    await w.clock.run(2 * HOUR);
    assert.deepEqual(['cj_a', 'cj_b', 'cj_c', 'cj_d'].map(w.ran), [['cm_one'], ['cm_one'], ['cm_one'], ['cm_one']]);
  }
});

test('a start that failed is not repeated by itself; the person\'s Try again starts that one, in sight', async () => {
  const w = world();
  w.add('cj_a');
  w.ask('cj_b');
  await w.clock.run(MIN);
  w.starts[0].fail(new CloudError('other', '', { why: 'window_closed' }));
  await w.clock.run(2 * HOUR);
  const second = w.machines.list()[1];
  assert.deepEqual([w.starts.length, second.state, second.why, w.ran('cj_b')], [1, 'failed', 'window_closed', ['cm_one']]);
  w.machines.start(second.id);
  await w.clock.run(1_000);
  assert.deepEqual([w.starts.length, w.starts[1].id, w.starts[1].quiet, w.starts[1].account], [2, second.id, false, 'acc_one']);
  assert.deepEqual([w.ids().length, w.machines.get('cm_one')!.state], [2, 'ready'], 'the first one was not touched');
});

test('the person\'s own machine is the yes: without it, once it is taken away, and after "Stop all" none starts', async () => {
  const says = (w: ReturnType<typeof world>) => (w.further.start(1, String) as { none: string }).none;
  assert.match(says(world([])), /^No further cloud machine was started: No cloud machine here/);
  const taken = world(); taken.remove('cm_one');
  assert.match(says(taken), /No cloud machine here/);
  assert.match(says(world([row('cm_one', { state: 'failed', why: 'window_closed', session: undefined })])), /own cloud machine is not set up/);
  assert.match(says(world([row('cm_one', { state: 'failed', why: 'gone' })])), /own cloud machine is not set up/);
  const w = world();
  w.add('cj_a');
  w.on.stopped = true;
  assert.equal(says(w), 'No further cloud machine was started: The person stopped all agent work.');
  await w.clock.run(HOUR);
  for (const one of [taken, w]) assert.equal(one.starts.length, 0);
});

test('"Stop all" while one starts and one waits for its window: the first becomes ready and gets nothing, the other never opens', async () => {
  const w = world();
  w.add('cj_a');
  w.ask('cj_b'); w.ask('cj_c');
  await w.clock.run(5 * MIN);
  w.on.stopped = true;
  w.jobs.stopAll('the person stopped all agent work');
  w.starts[0].ready();
  await w.clock.run(10 * MIN);
  assert.deepEqual([w.starts.length, w.ids(), w.machines.list()[1].state, w.at(w.starts[0].id).sent.length], [1, ['cm_one', w.starts[0].id], 'ready', 0]);
  assert.deepEqual([w.ran('cj_b'), w.ran('cj_c'), w.states()], [[], [], { cj_a: 'stopped', cj_b: 'stopped', cj_c: 'stopped' }]);
});

test('a restart while the second machine starts: its window counts as closed, nothing starts by itself, every job runs once', async () => {
  const w = world();
  w.add('cj_a');
  w.ask('cj_b');
  await w.clock.run(5 * MIN);
  w.restart();
  await w.clock.run(2 * HOUR);
  assert.deepEqual([w.starts.length, w.machines.list()[1].why], [1, 'window_closed']);
  assert.deepEqual(['cj_a', 'cj_b'].map(w.ran), [['cm_one'], ['cm_one']]);
});

test('half an hour without a job: the further machine is forgotten and gets no message; the first one stays', async () => {
  const w = world(TWO());
  w.add('cj_a', 'cj_b');
  await w.clock.run(54 * MIN); // 25 of them it worked
  assert.deepEqual([w.ran('cj_b'), w.ids()], [['cm_two'], ['cm_one', 'cm_two']]);
  const sent = w.at('cm_two').sent.length;
  await w.clock.run(5 * MIN);
  assert.deepEqual([w.ids(), w.letGo, w.at('cm_two').sent.length], [['cm_one'], [{ name: 'cm_two', session: 'session_fake' }], sent]);
  await w.clock.run(5 * HOUR);
  assert.deepEqual([w.ids(), w.states()], [['cm_one'], { cj_a: 'done', cj_b: 'done' }]);
  const three = world(THREE());
  await three.clock.run(HOUR);
  assert.deepEqual(three.ids(), ['cm_one']);
});

test('the last machine that can work stays, also when it is not the first', async () => {
  const w = world([row('cm_one', { state: 'failed', why: 'offline' }), row('cm_two')]);
  await w.clock.run(5 * HOUR);
  assert.deepEqual(w.ids(), ['cm_one', 'cm_two']);
});

test('a further machine that failed with its session goes after the same half hour; one that never got a session stays for Try again', async () => {
  const w = world([row('cm_one'), row('cm_two', { state: 'failed', why: 'offline' }), row('cm_three', { state: 'failed', why: 'window_closed', session: undefined })]);
  await w.clock.run(29 * MIN);
  assert.deepEqual(w.ids(), ['cm_one', 'cm_two', 'cm_three']);
  await w.clock.run(2 * HOUR);
  assert.deepEqual(w.ids(), ['cm_one', 'cm_three']);
});

test('the person removes every machine while a further start waits for its window: it never opens, and no job waits for ever', async () => {
  const w = world();
  w.add('cj_a');
  w.ask('cj_b'); w.ask('cj_c'); w.add('cj_d');
  await w.clock.run(MIN);
  w.remove('cm_one'); w.remove(w.starts[0].id);
  assert.equal(w.ids().length, 1, 'the one that waits for its window');
  w.starts[0].fail(new CloudError('other', '', { why: 'window_closed' }));
  await w.clock.run(HOUR);
  assert.deepEqual([w.starts.length, w.ids()], [1, []]);
  assert.deepEqual([w.states(), [...w.wakes].sort()], [{ cj_a: 'failed', cj_b: 'failed', cj_c: 'failed', cj_d: 'failed' }, ['cj_a', 'cj_b', 'cj_c', 'cj_d']]);
});

test('a machine is not let go while it works, while a job waits for its files or for any machine, or while an output is read', async () => {
  const long = world(TWO(), { plan: () => ({ ms: 50 * MIN }) });
  long.add('cj_a', 'cj_b');
  await long.clock.run(45 * MIN);
  assert.deepEqual(long.ids(), ['cm_one', 'cm_two']);

  const gone = (open: CloudJob[], working?: string) => {
    const clock = new FakeClock(); clock.at = T0 + HOUR;
    clock.sleep = () => new Promise(() => {});
    const left: string[] = [];
    const machines = { list: TWO, get: () => undefined, views: () => [], further: () => assert.fail('a start'), remove: (id: string) => { left.push(id); } };
    new FurtherMachines({ machines, clock, account: () => undefined, stopSignal: () => undefined, time: String, kv: { get: () => undefined, set: () => {} }, log: { info: () => {} }, jobs: { list: () => [], expects: () => {}, line: new CloudLine({ machines, clock }), open: () => open, works: (id) => id === working } }).look();
    return left;
  };
  assert.deepEqual(gone([jobRow('cj_child', { machine: 'cm_two', after: 'cj_b' })]), [], 'its files are needed');
  assert.deepEqual(gone([jobRow('cj_next')]), [], 'somebody takes that job in a moment');
  assert.deepEqual(gone([], 'cm_two'), [], 'an output is read');
  assert.deepEqual(gone([]), ['cm_two']);
});
