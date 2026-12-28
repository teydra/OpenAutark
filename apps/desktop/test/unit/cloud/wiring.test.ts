// The cloud machine in the running app: compose/cloud.ts (what starts and what stops), the cloud.* methods and who may call
// them, STATUS.md's line, the devices list and the task whose agent waits for a job.

import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { settleRead } from '../../../src/runtime/agents/read-wakes.ts';
import { bindWorkStop, type WorkStop } from '../../../src/runtime/agents/work-stop.ts';
import { cloudTools } from '../../../src/runtime/cloud/tools.ts';
import { cloudAccount, createCloud, stopCloud } from '../../../src/runtime/compose/cloud.ts';
import { stopSteps } from '../../../src/runtime/compose/lifecycle.ts';
import type { Network } from '../../../src/runtime/compose/network.ts';
import type { Core } from '../../../src/runtime/compose/services.ts';
import { devicesList } from '../../../src/runtime/devices/list-tool.ts';
import { statusFacts, statusLines } from '../../../src/runtime/root/status.ts';
import { createHandlerTable } from '../../../src/runtime/rpc/handlers/index.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';
import type { ClientScope } from '../../../src/shared/api/protocol.ts';
import type { CloudMachineView } from '../../../src/shared/model/cloud-machine.ts';
import type { Account } from '../../../src/shared/model/providers.ts';
import { machineHint } from '../../../src/shared/text/cloud-text.ts';
import { agent } from '../chat/harness.ts';
import { OWNER, rpcFixture, TestClient } from '../rpc/s1-helpers.ts';
import { jobRow, machineRow } from './fake.ts';

const PHONE: ClientScope = { kind: 'device', deviceId: 'dev_phone', secure: true };
const AGENT: ClientScope = { kind: 'owner', agentId: 'ag_one' };

/** The app's services with what this wiring reads; no Claude Code is on this PC, and any call of it is counted. */
function app(t: TestContext, seed?: (kv: KvRepo, now: number) => void) {
  const f = rpcFixture({ table: createHandlerTable() });
  const accounts: Partial<Account>[] = [];
  let calls = 0;
  Object.assign(f.services, { accounts: { list: () => accounts, get: (id: string) => accounts.find((one) => one.id === id) }, secrets: { redact: (text: string) => text } });
  seed?.(new KvRepo(f.services.db), f.clock.now());
  createCloud(f.services, { supervisor: {} as never, finder: { find: async () => { calls += 1; return null; } } });
  t.after(() => { stopCloud(f.services); f.cleanup(); });
  return { ...f, accounts, calls: () => calls };
}

const claude = (id: string, more: Partial<Account> = {}): Partial<Account> => ({ id, provider: 'claude', auth: 'cli', state: 'ok', enabled: true, priority: 1, ...more });

test('with no machine nothing runs: no program is looked for, no folder is made; the stop comes before the engines', async (t) => {
  const f = app(t);
  await f.services.cloud!.jobs.idle();
  assert.deepEqual([f.calls(), existsSync(path.join(f.paths.data, 'cloud'))], [0, false]);
  const steps = stopSteps({ services: new Proxy({}, { get: () => ({}) }) } as unknown as Core, new Proxy({}, { get: () => undefined }) as unknown as Network).map((step) => step.name);
  assert.ok(steps.indexOf('cloud') > 0 && steps.indexOf('cloud') < steps.indexOf('engines'), steps.join(', '));
});

test('a machine is started, renamed and removed by the person alone; a phone sees it and starts none', async (t) => {
  const f = app(t, (kv, now) => kv.set('cloud.machines', 'cm_one', machineRow({ since: now, activeAt: now }), now));
  const [person, phone, agent] = [OWNER, PHONE, AGENT].map((scope) => new TestClient(f.server, scope));
  const seen = await phone.call<CloudMachineView[]>('cloud.list');
  assert.deepEqual(seen.map((one) => [one.name, one.state, one.url]), [['Cloud machine', 'ready', 'https://claude.ai/code/session_fake']]);
  assert.doesNotMatch(JSON.stringify(seen), /fake-key/);
  assert.match((await phone.request('cloud.start')).error!.message, /Start it in Autark on the PC/);
  for (const [method, params] of [['cloud.start', undefined], ['cloud.start', { id: 'cm_one' }], ['cloud.rename', { id: 'cm_one', name: 'X' }], ['cloud.remove', { id: 'cm_one' }]] as const) {
    assert.equal((await agent.request(method, params)).error?.code, 'forbidden', method);
  }
  await person.call('events.subscribe', { topics: ['system'] });
  assert.equal((await person.call<CloudMachineView>('cloud.rename', { id: 'cm_one', name: ' Rechner ' })).name, 'Rechner');
  assert.deepEqual(person.events('cloud.changed').map((event) => event.data), [{ id: 'cm_one' }]);
  assert.deepEqual(await person.call('cloud.remove', { id: 'cm_one' }), { ok: true });
  assert.deepEqual(await person.call('cloud.list'), []);
  assert.equal((await person.request('cloud.check', { id: 'cm_one' })).error?.code, 'not_found');
  assert.match((await person.request('cloud.start')).error!.message, /Sign in to Claude Code first/);
});

test('a secure phone stops one job and reads its result without waking a machine', async (t) => {
  const f = app(t, (kv, now) => {
    kv.set('cloud.machines', 'cm_one', machineRow({ state: 'signed_out', since: now }), now);
    for (const id of ['cj_wait', 'cj_other']) kv.set('cloud.jobs', id, jobRow(id, { at: now }), now);
  });
  const machine = { machineId: 'cm_one' };
  const job = { kind: 'cloud', id: 'cj_wait', startedAt: f.services.cloud!.jobs.get('cj_wait')!.at, agentId: 'ag_one' };
  const other: ClientScope = { kind: 'device', deviceId: 'dev_plain', secure: false };
  for (const scope of [AGENT, other, { kind: 'owner' } as const]) {
    const client = new TestClient(f.server, scope);
    for (const [method, params] of [['jobs.list', undefined], ['jobs.recent', machine], ['jobs.detail', job], ['jobs.stop', job]] as const) {
      assert.ok((await client.request(method, params)).error, method);
    }
  }
  const phone = new TestClient(f.server, PHONE);
  const pc = new TestClient(f.server, OWNER);
  const ids = async () => (await phone.call<{ id: string }[]>('jobs.list')).map((one) => one.id).sort();
  assert.deepEqual(await ids(), ['cj_other', 'cj_wait']);
  assert.match((await phone.call<{ note: string }>('jobs.detail', job)).note, /Waiting/);
  assert.deepEqual(await phone.call('jobs.stop', job), { ok: true });
  assert.deepEqual(await ids(), ['cj_other']);
  assert.equal((await pc.request('jobs.stop', job)).error?.code, 'not_found');
  const results = await pc.call<{ state: string; endedAt: number }[]>('jobs.recent', machine);
  assert.deepEqual(results.map((result) => result.state), ['stopped']);
  assert.equal(results[0].endedAt, f.clock.now());
  assert.equal((await phone.call<{ ended: boolean }>('jobs.detail', job)).ended, true);
  assert.equal(f.calls(), 0);
});

test('a job in a restricted meeting keeps the machine busy but none of its details reach another reader', async (t) => {
  const f = app(t);
  await f.services.cloud!.jobs.idle();
  const kv = new KvRepo(f.db);
  const at = f.clock.now();
  f.org.add(agent('ag_one', 'Ada'));
  const { id } = f.chats.create({ agentIds: ['ag_one'], createdBy: 'human', lead: 'ag_one', settings: { meeting: 'restricted' } });
  kv.set('cloud.machines', 'cm_one', machineRow({ since: at }), at);
  kv.set('cloud.jobs', 'cj_live', jobRow('cj_live', { state: 'running', conversationId: id, at }), at);
  kv.set('cloud.jobs', 'cj_old', jobRow('cj_old', { state: 'done', conversationId: id, at, tail: 'saved' }), at);
  const phone = new TestClient(f.server, PHONE);
  const machine = { machineId: 'cm_one' };
  const job = { kind: 'cloud', id: 'cj_live', startedAt: at, agentId: 'ag_one' };
  assert.equal((await phone.call<unknown[]>('jobs.list')).length, 1);
  assert.equal((await phone.call<unknown[]>('jobs.recent', machine)).length, 1);
  f.db.run('UPDATE members SET left_at = ? WHERE conversation_id = ?', [at, id]);
  for (const reader of [phone, new TestClient(f.server, OWNER)]) {
    const [view] = await reader.call<CloudMachineView[]>('cloud.list');
    assert.equal(view.state, 'working');
    assert.deepEqual(view.jobs, []);
    assert.equal(machineHint(view, String), 'Working');
    assert.deepEqual(await reader.call('jobs.list'), []);
    assert.deepEqual(await reader.call('jobs.recent', machine), []);
    assert.equal((await reader.request('jobs.detail', job)).error?.code, 'not_found');
    assert.equal((await reader.request('jobs.detail', { ...job, id: 'cj_old' })).error?.code, 'not_found');
    assert.equal((await reader.request('jobs.stop', job)).error?.code, 'not_found');
  }
  assert.equal(f.calls(), 0);
});

test('Try again on a machine that is there leaves it, and one that is gone is said to be gone', async (t) => {
  const f = app(t, (kv, now) => kv.set('cloud.machines', 'cm_one', machineRow({ since: now, activeAt: now }), now));
  const person = new TestClient(f.server, OWNER);
  assert.equal((await person.call<CloudMachineView>('cloud.start', { id: 'cm_one' })).state, 'ready');
  assert.equal((await person.request('cloud.start', { id: 'cm_gone' })).error?.code, 'not_found');
  assert.equal(f.calls(), 0);
});

test('the person removes the only machine: a job that waits for it ends as failed', async (t) => {
  const f = app(t, (kv, now) => {
    kv.set('cloud.machines', 'cm_one', machineRow({ state: 'signed_out', since: now }), now);
    kv.set('cloud.jobs', 'cj_wait', jobRow('cj_wait'), now);
  });
  assert.equal(f.services.cloud!.jobs.get('cj_wait')!.state, 'queued');
  await new TestClient(f.server, OWNER).call('cloud.remove', { id: 'cm_one' });
  const { state, why } = f.services.cloud!.jobs.get('cj_wait')!;
  assert.deepEqual([state, why], ['failed', 'gone']);
});

test('a further machine that had no job for half an hour is gone after a start of Autark; the person\'s own stays', async (t) => {
  const f = app(t, (kv, now) => {
    for (const [i, id] of ['cm_one', 'cm_two', 'cm_new'].entries()) kv.set('cloud.machines', id, machineRow({ id, addedAt: i, since: now - 31 * 60_000, ...(id === 'cm_new' ? { activeAt: now - 60_000 } : {}) }), now);
  });
  assert.deepEqual(f.services.cloud!.machines.list().map((one) => one.id), ['cm_one', 'cm_new']);
  const { further } = f.services.cloud!;
  assert.match((further.start(0, String) as { none: string }).none, /signed out/, 'their plan is not here');
  f.accounts.push(claude('acc_one'));
  assert.match((further.start(0, String) as { none: string }).none, /is free/);
  const stop = new AbortController(); stop.abort();
  bindWorkStop(f.services, { signal: stop.signal } as WorkStop);
  assert.equal((further.start(0, String) as { none: string }).none, 'No further cloud machine was started: The person stopped all agent work.');
});

test('the plan a machine runs on: signed in, of this PC\'s Claude Code, one with quota left first', () => {
  const at = 1_000_000;
  const pick = (...accounts: Partial<Account>[]) => cloudAccount({ clock: { now: () => at }, accounts: { list: () => accounts } } as never);
  assert.equal(pick(), undefined);
  assert.equal(pick(claude('out', { state: 'needs_login' }), claude('off', { enabled: false }), claude('key', { auth: 'api_key' }), { ...claude('codex'), provider: 'codex' }), undefined);
  assert.equal(pick(claude('cooling', { priority: 0, state: 'cooling', coolingUntil: at + 60_000 }), claude('later', { priority: 3 }), claude('first', { priority: 2 })), 'first');
  assert.equal(pick(claude('cooling', { state: 'cooling', coolingUntil: at + 60_000 })), 'cooling', 'better than none');
});

test('STATUS.md says how the machine stands, and devices.list keeps it apart from the devices', async (t) => {
  const f = app(t, (kv, now) => kv.set('cloud.machines', 'cm_one', machineRow({ state: 'failed', why: 'no_answer', since: now }), now));
  const line = () => statusLines(statusFacts(f.services)).filter((one) => one.part === 'Cloud machine').map((one) => `${one.word}: ${one.reason}`);
  assert.deepEqual(line(), ['needs you: Cloud machine: Not reachable: No answer after 2 minutes. Autark asks again by itself while a job waits; Check again asks now. Try again starts a new one.']);
  const self = { id: 'dev_self', name: 'Tower', kind: 'pc', self: true, status: 'online', caps: {} };
  const ctx = { agent: { id: 'ag_one' }, signal: new AbortController().signal, services: Object.assign(Object.create(f.services), { devices: { self: () => self, list: () => [self] } }) } as unknown as ToolContext;
  const out = (await devicesList().run({}, ctx)).structured as { devices: Array<{ name: string }>; cloud: unknown; cloudNote: string };
  assert.deepEqual(out.devices.map((one) => one.name), ['Tower'], 'no device');
  assert.deepEqual(out.cloud, [{ name: 'Cloud machine', state: 'failed', why: 'No answer after 2 minutes. Autark asks again by itself while a job waits; Check again asks now. Try again starts a new one.' }], 'and no number that a tool could take');
  assert.match(out.cloudNote, /is no device/);
});

test('a plan the person switches off in Settings: STATUS.md, cloud.list and devices.list say it, and its machine gets no job until it is on again', async (t) => {
  const f = app(t, (kv, now) => kv.set('cloud.machines', 'cm_one', machineRow({ since: now, activeAt: now }), now));
  const plan = claude('acc_one'); f.accounts.push(plan);
  const turn = (enabled: boolean) => { plan.enabled = enabled; f.services.bus.emit('account.upserted', plan as Account); };
  const seen = async () => (await new TestClient(f.server, OWNER).call<CloudMachineView[]>('cloud.list')).map((one) => [one.state, one.off !== undefined]);
  const free = () => f.services.cloud!.jobs.line.counts(f.services.cloud!.jobs.open()).free;
  turn(true);
  assert.deepEqual([await seen(), free()], [[['ready', false]], 1]);
  turn(false);
  assert.deepEqual([await seen(), free()], [[['ready', true]], 0]);
  assert.deepEqual(statusLines(statusFacts(f.services)).filter((one) => one.part === 'Cloud machine').map((one) => one.reason), ['Cloud machine: This Claude plan is switched off in Settings › Models']);
  const self = { id: 'dev_self', name: 'Tower', kind: 'pc', self: true, status: 'online', caps: {} };
  const ctx = { agent: { id: 'ag_one' }, signal: new AbortController().signal, services: Object.assign(Object.create(f.services), { devices: { self: () => self, list: () => [self] } }) } as unknown as ToolContext;
  assert.deepEqual(((await devicesList().run({}, ctx)).structured as { cloud: unknown }).cloud, [{ name: 'Cloud machine', state: 'ready', why: 'This Claude plan is switched off in Settings › Models' }]);
  turn(true);
  assert.deepEqual([await seen(), free()], [[['ready', false]], 1]);
});

test('an end nobody was told of wakes its agent once after a start, on its task', (t) => {
  const f = app(t, (kv, now) => {
    kv.set('cloud.machines', 'cm_one', machineRow({ since: now }), now);
    kv.set('cloud.jobs', 'cj_old', jobRow('cj_old', { name: 'Build', state: 'done', exit: 0, ms: 90_000, out: 5, tail: 'fine\n', told: undefined }), now);
  });
  const wakes = f.services.wakes.list('ag_one');
  assert.deepEqual(wakes.map((wake) => [wake.taskId, wake.note?.split('\n')[0]]), [['task_one', 'My cloud job "Build" (cj_old) ended: exit 0 after 2 min.']]);
  f.services.cloud!.jobs.recover();
  assert.equal(f.services.wakes.list('ag_one').length, 1);
});

test('6.1.39: an end the agent read with cloud.job wakes it no more once that turn is done; what a part of it reads takes nothing away', async (t) => {
  const f = app(t, (kv, now) => {
    kv.set('cloud.machines', 'cm_one', machineRow({ since: now }), now);
    for (const id of ['cj_read', 'cj_stop', 'cj_left']) kv.set('cloud.jobs', id, jobRow(id, { state: 'done', exit: 0, ms: 90_000, out: 5, tail: 'fine\n', told: undefined }), now);
  });
  const control: { wakesRead: Map<string, string> } = { wakesRead: new Map() };
  Object.assign(f.services, { dispatcher: { wakesRead: (run: string) => (run === 'run_one' ? control.wakesRead : undefined) } });
  const waiting = () => f.services.wakes.list('ag_one').map((wake) => /cj_\w+/.exec(wake.note ?? '')?.[0]).sort();
  const look = async (args: Record<string, unknown>, more: object = {}) => {
    const out = await cloudTools.find((tool) => tool.name === 'cloud.job')!.run(args, { agent: { id: 'ag_one' }, runId: 'run_one', services: f.services, signal: new AbortController().signal, ...more } as unknown as ToolContext);
    return out.content.map((part) => (part.type === 'text' ? part.text : '')).join('\n');
  };
  assert.deepEqual(waiting(), ['cj_left', 'cj_read', 'cj_stop']);
  assert.match(await look({ id: 'cj_read' }, { split: { splitId: 'sp_one' } }), /exit 0/);
  assert.equal(control.wakesRead.size, 0, 'its origin has not read it');
  assert.match(await look({ id: 'cj_read' }), /exit 0[\s\S]*fine/);
  assert.match(await look({ id: 'cj_stop', stop: true }), /had ended already[\s\S]*fine/);
  await look({});
  assert.equal(waiting().length, 3, 'until that turn is done');
  settleRead(f.services, 'ag_one', control);
  assert.deepEqual(waiting(), ['cj_left'], 'the list says no output, so that end still comes');
});

test('a job that is open counts as what will wake its task, and ends with it', (t) => {
  const f = app(t, (kv, now) => {
    kv.set('cloud.machines', 'cm_one', machineRow({ state: 'signed_out', since: now }), now); // nothing is sent while it is signed out
    kv.set('cloud.jobs', 'cj_wait', jobRow('cj_wait'), now);
  });
  const { jobs } = f.services.cloud!;
  assert.deepEqual([jobs.openFor('ag_one', 'task_one'), jobs.openFor('ag_one', 'task_two'), jobs.openFor('ag_two', 'task_one')], [true, false, false]);
  jobs.stopOf('task_one');
  assert.deepEqual([jobs.get('cj_wait')!.state, jobs.openFor('ag_one', 'task_one'), f.services.wakes.list('ag_one').length], ['stopped', false, 0]);
});
