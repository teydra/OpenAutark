// When a cloud machine is ready, asleep, failed, signed out or used up (cloud/machines.ts), and what a reader sees of it.
// Owns: nothing in production.

import assert from 'node:assert/strict';
import test from 'node:test';
import { CloudError, type MachineChannel } from '../../../src/runtime/cloud/channel.ts';
import type { Transcript } from '../../../src/runtime/cloud/claude/transcript.ts';
import { CloudMachines } from '../../../src/runtime/cloud/machines.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { shown, type CloudMachine } from '../../../src/shared/model/cloud-machine.ts';
import { machineText } from '../../../src/shared/text/cloud-text.ts';
import { memoryDb } from '../store/helpers.ts';
import { FakeClock, jobRow, machineRow, offline, T0 } from './fake.ts';

const READY: Transcript = { markers: [{ kind: 'ready', at: T0 + 9_000, fields: {} }], turnOver: true, activeAt: T0 + 9_000 };
const NOTHING: Transcript = { markers: [], turnOver: true };
const clockText = (at: number) => new Date(at).toISOString().slice(11, 16);

function world(channel: Partial<MachineChannel> = {}, more: { account?: string | null } = {}) {
  const clock = new FakeClock(); const kv = new KvRepo(memoryDb());
  const calls: string[] = []; const keys: string[] = []; const warned: unknown[] = [];
  const machines = new CloudMachines({
    kv, clock, changed: () => {}, account: () => (more.account === null ? undefined : more.account ?? 'acc_one'), off: () => false,
    bundle: async (key) => { keys.push(key); return '/data/cloud/repo'; },
    channel: {
      start: async (...args) => { calls.push('start'); return channel.start ? channel.start(...args) : 'session_new'; },
      send: async () => { calls.push('send'); },
      look: async (...args) => { calls.push('look'); return channel.look ? channel.look(...args) : READY; },
    },
    log: { warn: (_message, fields) => { warned.push(fields); } },
  });
  /** Until nothing changes any more: a start runs beside its call. */
  const settled = async () => { for (let i = 0; i < 400; i += 1) await new Promise((resolve) => { setImmediate(resolve); }); };
  return { clock, kv, calls, keys, warned, machines, settled, only: () => machines.list()[0], put: (row: CloudMachine) => kv.set('cloud.machines', row.id, row, T0) };
}

test('a machine is ready once its runner\'s signed line was read, not when the window closed', async () => {
  let looks = 0;
  const w = world({ look: async () => (++looks < 3 ? NOTHING : READY) });
  const started = w.machines.start();
  assert.equal(started.state, 'starting');
  await w.settled();
  assert.equal(looks, 3);
  assert.equal(w.only().state, 'ready');
  assert.equal(w.only().session, 'session_new');
  assert.equal(w.only().activeAt, T0 + 9_000);
  assert.deepEqual(w.keys, [w.only().key], 'the key of this machine went into its folder');
});

test('2.1.256: a first look that took the whole start time gets one retry in the same session, never another start or send', async () => {
  for (const answers of [true, false]) {
    const sessions: Array<string | undefined> = [];
    const w = world({ look: async (machine) => {
      sessions.push(machine.session);
      if (answers && sessions.length > 1) return READY;
      w.clock.at += sessions.length === 2 ? -60_000 : 120_000; // not even a clock set back buys a third look
      throw new CloudError('offline', 'Claude Code did not answer in 2 minutes.');
    } });
    w.machines.start();
    await w.settled();
    assert.deepEqual(w.calls, ['start', 'look', 'look']);
    assert.deepEqual(sessions, ['session_new', 'session_new']);
    assert.equal(w.only().state, answers ? 'ready' : 'failed');
    if (!answers) assert.equal(w.only().why, 'no_answer');
  }
});

test('2.1.256: a start whose looks this PC was too slow for says so; a look that did come through and shows nothing says that instead', async () => {
  const slow = () => new CloudError('offline', 'Claude Code did not answer in 2 minutes.', { why: 'slow' });
  for (const [then, why, text] of [[() => { throw slow(); }, 'slow', /^Not reachable: Claude Code on this PC took longer than 2 minutes/], [() => NOTHING, 'no_answer', /^Not reachable: No answer after 2 minutes/]] as const) {
    let looks = 0;
    const w = world({ look: async () => { w.clock.at += 120_000; if ((looks += 1) === 1) throw slow(); return then(); } });
    w.machines.start();
    await w.settled();
    assert.deepEqual([w.calls, w.only().state, w.only().why], [['start', 'look', 'look'], 'failed', why]);
    assert.match(machineText(w.machines.views([])[0], clockText), text);
  }
});

test('a session removed between the timeout and the next look is not read again', async () => {
  const w = world({ look: async (machine) => {
    w.clock.at += 120_000;
    w.clock.during = () => w.machines.remove(machine.id);
    throw offline();
  } });
  w.machines.start();
  await w.settled();
  assert.deepEqual(w.calls, ['start', 'look']);
  assert.deepEqual(w.machines.list(), []);
});

test('a plan switched off during the first timeout gets no extra look', async () => {
  const w = world({ look: async (machine) => {
    w.clock.at += 120_000;
    w.put({ ...machine, off: w.clock.at });
    throw offline();
  } });
  w.machines.start();
  await w.settled();
  assert.deepEqual(w.calls, ['start', 'look']);
  assert.equal(w.only().why, 'no_answer');
});

test('no signed line in two minutes: failed, and it says so; nothing is asked any more', async () => {
  const w = world({ look: async () => NOTHING });
  w.machines.start();
  await w.settled();
  assert.deepEqual([w.only().state, w.only().why], ['failed', 'no_answer']);
  assert.ok(w.clock.at - T0 < 3 * 60_000);
  const calls = w.calls.length;
  await w.settled();
  assert.equal(w.calls.length, calls);
  assert.equal(machineText(w.machines.views([])[0], clockText), 'Not reachable: No answer after 2 minutes. Autark asks again by itself while a job waits; Check again asks now. Try again starts a new one.');
});

test('a second start does not open a second window; a failed machine starts anew under its name with a new key', async () => {
  let fail = true;
  const w = world({ start: async () => { if (fail) throw new CloudError('other', 'nothing', { why: 'window_closed' }); return 'session_second'; } });
  const first = w.machines.start();
  assert.equal(w.machines.start().id, first.id);
  await w.settled();
  assert.deepEqual([w.calls.filter((one) => one === 'start').length, w.only().why], [1, 'window_closed']);
  w.machines.rename(first.id, 'Build box');
  fail = false;
  w.machines.start();
  await w.settled();
  assert.equal(w.machines.list().length, 1);
  assert.deepEqual([w.only().id, w.only().name, w.only().state, w.only().session], [first.id, 'Build box', 'ready', 'session_second']);
  assert.notEqual(w.only().key, first.key);
  assert.equal(w.machines.start().session, 'session_second', 'one that is there stays');
  assert.equal(w.calls.filter((one) => one === 'start').length, 2);
});

test('further machines run on the given plan under names of their own, one window after the other, out of the way', async () => {
  const open: Array<(session: string) => void> = []; const small: Array<boolean | undefined> = [];
  const w = world({ start: (_machine, _folder, _first, quiet) => { small.push(quiet); return new Promise((resolve) => { open.push(resolve); }); } }, { account: 'acc_chosen_anew' });
  w.put(machineRow({ startedAt: T0 - 1, state: 'failed', why: 'gone' }));
  const [second, third] = [w.machines.further('acc_one', () => true), w.machines.further('acc_one', () => true)];
  assert.deepEqual([second.name, second.account, second.state, third.name], ['Cloud machine 2', 'acc_one', 'starting', 'Cloud machine 3']);
  await w.settled();
  assert.deepEqual([small, w.keys], [[true], [second.key]], 'the folder they all start from still belongs to the first window');
  assert.throws(() => w.machines.start('cm_one'), /One starts at a time/);
  open[0]('session_two');
  await w.settled();
  assert.deepEqual([small, w.keys], [[true, true], [second.key, third.key]]);
  w.machines.remove(third.id); // its window still reads that folder
  assert.equal(w.machines.startsNow(), true);
  open[1]('session_late');
  await w.settled();
  assert.deepEqual([w.machines.startsNow(), w.machines.list().map((one) => one.session)], [false, ['session_fake', 'session_two']]);
  w.machines.start('cm_one');
  await w.settled();
  assert.deepEqual([small, w.only().account], [[true, true, false], 'acc_chosen_anew'], 'the person\'s own start is in sight, and the first one may change its plan');
});

test('a further start that nobody needs when its turn comes opens nothing and leaves the list as it was', async () => {
  const w = world();
  w.put(machineRow({ addedAt: T0 }));
  w.machines.further('acc_one', () => false);
  assert.equal(w.machines.list().length, 2);
  await w.settled();
  assert.deepEqual([w.machines.list().map((one) => one.id), w.calls, w.machines.startsNow()], [['cm_one'], [], false]);
  const spent = machineRow({ id: 'cm_two', name: 'Build box', state: 'failed', why: 'gone', addedAt: T0 + 1 });
  w.put(spent);
  assert.deepEqual([w.machines.further('acc_one', () => false).id, w.machines.get('cm_two')!.state], ['cm_two', 'starting'], 'one without a session is taken anew');
  await w.settled();
  assert.deepEqual([w.machines.get('cm_two'), w.calls], [spent, []]);
});

test('Try again starts the machine it stands at, in its place and under its name', async () => {
  const w = world({}, { account: 'acc_other' });
  w.put(machineRow({ addedAt: T0 }));
  w.put(machineRow({ id: 'cm_two', name: 'Cloud machine 2', state: 'failed', why: 'gone', addedAt: T0 + 1 }));
  w.put(machineRow({ id: 'cm_three', name: 'Cloud machine 3', addedAt: T0 + 2 }));
  assert.equal(w.machines.start('cm_two').state, 'starting');
  await w.settled();
  assert.deepEqual(w.machines.list().map((one) => [one.id, one.name, one.state, one.session, one.account]), [
    ['cm_one', 'Cloud machine', 'ready', 'session_fake', 'acc_one'], ['cm_two', 'Cloud machine 2', 'ready', 'session_new', 'acc_one'], ['cm_three', 'Cloud machine 3', 'ready', 'session_fake', 'acc_one'],
  ]);
  assert.throws(() => w.machines.start('cm_gone'), /not here any more/);
  w.machines.remove('cm_two');
  assert.equal(w.machines.further('acc_one', () => true).name, 'Cloud machine 2', 'the first name that is free');
});

test('without a signed-in plan nothing starts', () => {
  const w = world({}, { account: null });
  assert.throws(() => w.machines.start(), /Sign in to Claude Code first/);
  assert.deepEqual([w.machines.list(), w.calls], [[], []]);
});

test('a machine removed while its window was open does not come back', async () => {
  let open: ((session: string) => void) | undefined;
  const w = world({ start: () => new Promise((resolve) => { open = resolve; }) });
  const machine = w.machines.start();
  await w.settled();
  w.machines.remove(machine.id);
  open!('session_late');
  await w.settled();
  assert.deepEqual(w.machines.list(), []);
});

test('asleep comes from the clock alone, without a call; an open job shows as work', () => {
  const w = world();
  w.put(machineRow({ activeAt: T0 }));
  assert.equal(w.machines.views([])[0].state, 'ready');
  w.clock.at = T0 + 5 * 60_000;
  assert.equal(w.machines.views([])[0].state, 'asleep');
  const view = w.machines.views([jobRow('cj_build', { name: 'build', state: 'running', sentAt: T0 + 60_000 }), jobRow('cj_old', { state: 'done' })])[0];
  assert.equal(view.state, 'working');
  assert.deepEqual(view.jobs.map((job) => job.id), ['cj_build']);
  assert.equal(machineText(view, clockText), `Working on "build" since ${clockText(T0 + 60_000)}`);
  assert.deepEqual(w.calls, []);
  assert.equal(shown({ state: 'failed', since: T0 }, 1, T0), 'failed', 'a failed machine does not work');
});

test('signed out, used up, gone and offline are four states with four sentences', async () => {
  const at = T0 + 60 * 60_000;
  const cases: Array<[Error, string, RegExp]> = [
    [new CloudError('signed_out', 'x'), 'signed_out', /^Claude Code is signed out on this PC$/],
    [new CloudError('limit', 'x', { freeAt: at }), 'limit', new RegExp(`goes on at ${clockText(at)}$`)],
    [new CloudError('limit', 'x', { freeAt: T0 - 60_000 }), 'limit', new RegExp(`next try at ${clockText(T0 + 30 * 60_000)}$`)], // a time that is over is none
    [new CloudError('gone', 'x'), 'failed', /no longer exists\. Try again starts a new one/],
    [offline(), 'failed', /Check the internet connection/],
    [new CloudError('offline', 'Claude Code did not answer in 2 minutes.', { why: 'slow' }), 'failed', /^Not reachable: Claude Code on this PC took longer than 2 minutes to ask it\./],
    [new CloudError('other', 'Something\nnobody has seen'), 'failed', /Claude Code said: Something nobody has seen$/],
    [new Error('EACCES repo'), 'failed', /^Not reachable: Autark could not prepare it on this PC\. EACCES repo$/],
  ];
  for (const [error, state, text] of cases) {
    const w = world({ look: async () => { throw error; } });
    w.put(machineRow());
    const machine = await w.machines.check('cm_one');
    assert.equal(machine.state, state);
    assert.match(machineText(w.machines.views([])[0], clockText), text);
    assert.equal(w.calls.length, 1, 'no retry of its own');
  }
});

test('a used-up plan shows until its time is over; while a job waits for it, until that job went through', () => {
  const named = { state: 'limit', since: T0, freeAt: T0 + 90 * 60_000 } as const; const unnamed = { state: 'limit', since: T0 } as const;
  assert.deepEqual([shown(named, 0, T0 + 89 * 60_000), shown(named, 0, T0 + 90 * 60_000), shown(named, 1, T0 + 90 * 60_000)], ['limit', 'asleep', 'limit']);
  assert.deepEqual([shown(unnamed, 0, T0 + 29 * 60_000), shown(unnamed, 0, T0 + 30 * 60_000)], ['limit', 'asleep']);
});

test('a machine that waited for the sign-in is looked at once when the plan is signed in again', async () => {
  let out = true;
  const w = world({ look: async () => { if (out) throw new CloudError('signed_out', 'x'); return READY; } });
  w.put(machineRow());
  await w.machines.check('cm_one');
  w.machines.accountChanged({ id: 'acc_one', state: 'needs_login' });
  w.machines.accountChanged({ id: 'acc_two', state: 'ok' });
  await w.settled();
  assert.equal(w.calls.length, 1);
  out = false;
  w.machines.accountChanged({ id: 'acc_one', state: 'ok' });
  w.machines.accountChanged({ id: 'acc_one', state: 'ok' }); // each reading of its limits says it again
  await w.settled();
  assert.deepEqual([w.calls.length, w.only().state], [2, 'ready']);
});

test('after a restart: a window nobody watches any more failed, a session is looked at, a ready one is left alone', async () => {
  const w = world();
  w.put(machineRow({ id: 'cm_a', session: undefined, state: 'starting' }));
  w.put(machineRow({ id: 'cm_b', state: 'starting' }));
  w.put(machineRow({ id: 'cm_c' }));
  w.machines.recover();
  await w.settled();
  assert.deepEqual([w.machines.get('cm_a')!.why, w.machines.get('cm_b')!.state], ['window_closed', 'ready']);
  assert.equal(w.calls.length, 1);
});

test('nothing a window or an agent gets holds the key', () => {
  const w = world();
  w.put(machineRow({ key: 'KEY-OF-THE-MACHINE', state: 'signed_out' }));
  assert.doesNotMatch(JSON.stringify(w.machines.views([])), /KEY-OF-THE-MACHINE|"key"/);
});
