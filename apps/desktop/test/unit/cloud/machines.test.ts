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
    kv, clock, changed: () => {}, account: () => (more.account === null ? undefined : more.account ?? 'acc_one'),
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

test('no signed line in two minutes: failed, and it says so; nothing is asked any more', async () => {
  const w = world({ look: async () => NOTHING });
  w.machines.start();
  await w.settled();
  assert.deepEqual([w.only().state, w.only().why], ['failed', 'no_answer']);
  assert.ok(w.clock.at - T0 < 3 * 60_000);
  const calls = w.calls.length;
  await w.settled();
  assert.equal(w.calls.length, calls);
  assert.equal(machineText(w.machines.views([])[0], clockText), 'Not reachable: No answer after 2 minutes. Check again looks once more; Try again starts a new one.');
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
  const view = w.machines.views([jobRow('cj_build', { name: 'build', state: 'running' }), jobRow('cj_old', { state: 'done' })])[0];
  assert.equal(view.state, 'working');
  assert.deepEqual(view.jobs.map((job) => job.id), ['cj_build']);
  assert.match(machineText(view, clockText), /^Working on "build" since /);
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
