// The RPC moonwalk.* (src/runtime/rpc/handlers/moonwalk.ts): the person starts, watches, stops and closes a job. The owner and
// their phone on a secure transport reach it; an agent never does, in any mode, because these calls skip its own gates.
// Owns: these assertions only. Never: a job's work (browser/moon-person.test.ts) or the list's rules (browser/moon-live.test.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from '../../../src/runtime/rpc/handlers/moonwalk.ts';
import { OwnEvents } from '../../../src/runtime/rpc/own-events.ts';
import { HandlerTable, scopeDenial, type HandlerContext } from '../../../src/runtime/rpc/table.ts';
import { moonLiveOf } from '../../../src/runtime/browser/moon-live.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { ClientScope } from '../../../src/shared/api/protocol.ts';
import type { MoonwalkState } from '../../../src/shared/model/moonwalk.ts';

const METHODS = ['moonwalk.heard', 'moonwalk.marks', 'moonwalk.say', 'moonwalk.start', 'moonwalk.state', 'moonwalk.stop', 'moonwalk.unmark', 'moonwalk.warm'];
const OWNER: ClientScope = { kind: 'owner', person: true };
const AGENT: ClientScope = { kind: 'owner', agentId: 'ag_bo' };
const PHONE: ClientScope = { kind: 'device', deviceId: 'dev_phone', secure: true };

function rig(more: Record<string, unknown> = {}) {
  const table = new HandlerTable();
  register(table);
  const services = { bus: { emit() {} }, clock: { now: () => 1000 }, host: { noScreen: false }, log: { info() {}, warn() {} }, ...more } as unknown as RuntimeServices;
  const run = async (method: string, params: unknown, scope: ClientScope = OWNER): Promise<MoonwalkState> => {
    const ctx = { scope, services, extras: {} as never, topics: new Set(), signal: new AbortController().signal, secure: true } as unknown as HandlerContext;
    return await table.get(method)!.handler(params as never, ctx) as MoonwalkState;
  };
  return { table, run, live: moonLiveOf(services) };
}

const WINDOW_ONLY = ['moonwalk.heard', 'moonwalk.warm']; // the window's own plumbing: what it heard, and its warm start
const SAMPLE = { 'moonwalk.start': { job: 'x' }, 'moonwalk.heard': { id: 'x', way: 'typed' }, 'moonwalk.say': { id: 'x', text: 'x' } } as Record<string, object>;

test('the owner and their phone on a secure line reach every method; in Secure mode an agent reaches none', async () => {
  const { table, run } = rig();
  assert.deepEqual(table.methods(), METHODS);
  for (const method of METHODS) {
    const { rule } = table.get(method)!;
    assert.equal(table.needOf(method), WINDOW_ONLY.includes(method) ? 'person' : 'person-secure', method);
    assert.equal(scopeDenial(rule, OWNER), undefined, method);
    assert.equal(scopeDenial(rule, PHONE), undefined, method);
    assert.equal(scopeDenial(rule, { kind: 'device', deviceId: 'dev_phone' }), 'insecure', method);
    for (const other of [{ kind: 'person', personId: 'p', deviceId: 'd', tokenId: 't', secure: true }, { kind: 'peer', deviceId: 'pc' }, { kind: 'agent', agentId: 'a', runId: 'r' }] as ClientScope[]) {
      assert.equal(scopeDenial(rule, other), 'scope', `${method}: ${other.kind}`);
    }
    await assert.rejects(run(method, SAMPLE[method] ?? {}, AGENT), { code: 'forbidden' }, `${method}: an agent on the owner's line`);
  }
});

test('in Trust AI an agent sees the jobs and stops one; a guest and a plugin still do not', async () => {
  const { run, live } = rig({ security: { current: () => ({ mode: 'trust' }) }, settings: { get: () => ({ security: { mode: 'trust' } }) }, org: { get: () => ({ id: 'ag_bo', name: 'Bo' }) } });
  const job = live.begin({ job: 'How many?', step: 'reading a.example' });
  assert.deepEqual((await run('moonwalk.state', undefined, AGENT)).jobs.map((x) => x.id), [job.id]);
  for (const scope of [{ ...AGENT, guest: true }, { kind: 'owner', plugin: 'day' }] as ClientScope[]) await assert.rejects(run('moonwalk.stop', { id: job.id }, scope), { code: 'forbidden' });
  assert.equal(job.signal.aborted, false);
  await run('moonwalk.stop', { id: job.id }, AGENT);
  assert.equal(job.signal.aborted, true);
  job.end();
});

test('the list as news reaches the owner and their phone, never an agent or a page\'s own code: it holds their order and answer', () => {
  const events = new OwnEvents(() => ({}) as unknown as RuntimeServices);
  const state: MoonwalkState = { at: 1, jobs: [{ id: 'mw_1', job: 'How many?', step: 'reading a.example', startedAt: 1 }] };
  const hidden = (scope: ClientScope) => events.hides(scope, 'system', 'moonwalk.state', state);
  assert.deepEqual([hidden(OWNER), hidden(PHONE)], [false, false]);
  assert.deepEqual([hidden(AGENT), hidden({ kind: 'owner', page: true })], [true, true]);
});

test('a start is checked before anything runs, and one job of theirs runs at a time', async () => {
  const { run, live } = rig();
  for (const params of [{}, { job: 5 }, { job: 'x', where: 'chat' }, { job: 'x', tab: 'web-1' }, { job: 'x', url: 'https://a.example' }, { job: 'x', pc: true, phone: true }, { job: 'x'.repeat(4001) }]) {
    await assert.rejects(run('moonwalk.start', params), { code: 'bad_request' }, JSON.stringify(params).slice(0, 60));
  }
  live.begin({ job: 'How many?', step: 'reading b.example' });
  await assert.rejects(run('moonwalk.start', { job: 'Another on a.example' }), { code: 'conflict' });
  await assert.rejects(run('moonwalk.start', { job: 'Another', phone: true }, PHONE), { code: 'conflict' }, 'one job of theirs, wherever it works');
  assert.equal(live.state().jobs.length, 1);
});

test('a job for the phone works the phone the call comes from, never one that is named or guessed', async () => {
  const asked: string[] = [];
  const devices = { list: () => ['dev_phone', 'dev_own'].map((id) => ({ id, name: `Name of ${id}`, kind: 'phone' })) };
  const phones = (app: string[]) => ({ useOf: (id: string) => { asked.push(id); return 'off'; }, moon: {}, here: () => ({ app, adb: [] }) });
  const refused = (services: Record<string, unknown>, params: Record<string, unknown>, scope: ClientScope, code: string) =>
    assert.rejects(rig({ devices, ...services }).run('moonwalk.start', { job: 'Is there a mail?', phone: true, ...params }, scope), { code }, JSON.stringify([params, scope.kind]));

  for (const params of [{ pc: true }, { phone: 'dev_phone' }]) await refused({ phones: phones(['dev_own']) }, params, PHONE, 'bad_request');
  await refused({ phones: phones(['dev_own']) }, {}, OWNER, 'bad_request'); // the PC's window: no phone is meant
  assert.deepEqual(asked, []);
  await refused({ phones: phones(['dev_own']) }, {}, PHONE, 'unavailable'); // phone use is off there
  assert.deepEqual(asked.splice(0), ['dev_phone']);

  // Autark's Linux lives on the phone itself: the call is the owner's, the phone is the one app beside it
  const own = { host: { noScreen: true } };
  await refused({ ...own, phones: phones(['dev_own']) }, {}, OWNER, 'unavailable');
  assert.deepEqual(asked.splice(0), ['dev_own']);
  for (const app of [[], ['dev_own', 'dev_phone']]) await refused({ ...own, phones: phones(app) }, {}, OWNER, 'bad_request');
  assert.deepEqual(asked, []);
});
