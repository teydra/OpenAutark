// The device switch "Agents may work on this device" (17.12.2026; the devices list's commOnly flag, off = agents off):
// - a tool call on such a device is refused with its name – another PC by `device: n`, this device for every tool; the
//   other devices take calls as before (tools/placement.ts place, devices/comm-only.ts);
// - a linked PC's agent reaching in is refused: refuseAgentsOff (sync/paths.ts gate, receive-file.ts begin);
// - an app phone with agents off takes no phone step (phone/app-driver.ts ask);
// - an agent is never put on one: a move, a new home and a hire are refused with its name; a place it already had fails no
//   edit of something else; a hire names no homes and is at home on the person's own PCs without it (org/service.ts, sync/home.ts homesOf);
// - the switch always takes, also while agents are at home there (company/index.ts setCommOnly);
// - no turn starts on a device with agents off; once it is on again, what waited runs (agents/dispatcher.ts).
// Owns: these assertions only. Never: a network, real timers or engines.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { Org } from '../../../src/runtime/org/service.ts';
import { AgentRepo } from '../../../src/runtime/store/agents.ts';
import { DevicesRepo, type DeviceRecord } from '../../../src/runtime/devices/repo.ts';
import { place } from '../../../src/runtime/tools/placement.ts';
import { homesOf } from '../../../src/runtime/devices/sync/home.ts';
import { refuseAgentsOff } from '../../../src/runtime/devices/comm-only.ts';
import { AppPhones } from '../../../src/runtime/phone/app-driver.ts';
import { Company } from '../../../src/runtime/company/index.ts';
import { createNumbers } from '../../../src/runtime/numbers/index.ts';
import { DispatcherImpl } from '../../../src/runtime/agents/dispatcher.ts';
import { agentOrgTools } from '../../../src/runtime/tools/builtin/agents-org.ts';
import type { Db } from '../../../src/runtime/db/database.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { ToolContext, ToolDef } from '../../../src/runtime/tools/types.ts';
import { agent, FakeTimers } from '../chat/harness.ts';
import { flush, openWakes, setup } from '../dispatcher/fakes.ts';
import { clock, memoryDb, recordingBus, RESOURCES } from '../store/helpers.ts';
import { recordingBus as deviceBus } from './fakes.ts';

const pc = (id: string, name: string, extra: Partial<DeviceRecord> = {}): DeviceRecord =>
  ({ id, name, kind: 'pc', role: 'home', fingerprint: `fp_${id}`, addresses: [], caps: {}, status: 'online', self: false, ...extra });
const commOnly = (db: Db, id: string, on = true) => db.run('UPDATE devices SET comm_only = ? WHERE id = ?', [on ? 1 : 0, id]);

/** Tower (this device, 1) and the person's own Notebook (2), the real org, its seed Manager. */
function rig() {
  const db = memoryDb();
  const repo = new DevicesRepo(db);
  repo.upsert(pc('dev_t', 'Tower', { self: true }));
  repo.upsert(pc('dev_n', 'Notebook'));
  const org = new Org({ db, bus: recordingBus().bus, clock: clock(), templatesDir: path.join(RESOURCES, 'agents') });
  const services = { db, org, devices: { self: () => repo.self()!, list: () => repo.list(), online: () => true } } as unknown as RuntimeServices;
  const manager = org.ensureSeed()!;
  return { db, repo, org, services, manager };
}

const tool = (name: string, remote: boolean): ToolDef =>
  ({ name, description: name, inputSchema: { type: 'object', properties: {} }, category: 'read', needs: {}, ...(remote ? { remote: true } : {}), run: async () => ({ content: [] }) }) as unknown as ToolDef;
const ctx = () => ({ agent: { id: 'ag_x', name: 'Mira' }, runId: 'run_1', mode: 'general', signal: new AbortController().signal, status: () => undefined }) as unknown as ToolContext;

test('a tool call on a device with agents off is refused with its name; the other devices take it', () => {
  const { db, repo, services } = rig();
  assert.equal(repo.get('dev_n')?.n, 2, 'Notebook is device 2');
  const click = tool('computer.click', true);
  assert.deepEqual(place(services, click, { device: 2 }, ctx()), { input: {}, target: { id: 'dev_n', name: 'Notebook', self: false } }, 'before: it runs there');
  commOnly(db, 'dev_n');
  assert.deepEqual(place(services, click, { device: 2 }, ctx()), { error: 'Notebook (2) has agents off: nothing runs there for an agent – another PC from devices.list takes the call.' });
  assert.deepEqual(place(services, click, { device: 1 }, ctx()), { input: {}, target: undefined }, 'this device still runs it');
  assert.deepEqual(place(services, tool('notes.list', false), {}, ctx()), { input: {} });

  commOnly(db, 'dev_t');
  for (const [name, remote] of [['notes.list', false], ['computer.click', true]] as const) {
    assert.deepEqual(place(services, tool(name, remote), {}, ctx()), { error: 'Agents may not work on this device, Tower (1): its switch "Agents may work on this device" is off (Settings). Nothing ran here.' }, name);
  }
  commOnly(db, 'dev_t', false);
  commOnly(db, 'dev_n', false);
  assert.equal('error' in place(services, click, { device: 2 }, ctx()), false, 'off again: the call runs');
});

test('an agent is never put on a device with agents off: a move, a new home, a hire; an edit of something else stands', () => {
  const { db, org, manager } = rig();
  commOnly(db, 'dev_n');
  assert.throws(() => org.update(manager.id, { deviceId: 'dev_n' }), { code: 'conflict', message: `Notebook (2) has agents off: no agent runs there, so ${manager.name} cannot run there – another device from devices.list can.` });
  assert.throws(() => org.update(manager.id, { homes: ['dev_t', 'dev_n'] }), /Notebook \(2\) has agents off: no agent runs there, so Manager cannot be at home there/);
  assert.equal(org.get(manager.id)?.deviceId, undefined, 'nothing written');
  assert.equal(org.get(manager.id)?.homes, undefined);

  // A place it already had (the flag came by the list's sync before anyone saw it): another edit stands, a move away too.
  new AgentRepo(db).save({ ...org.get(manager.id)!, homes: ['dev_t', 'dev_n'] });
  assert.equal(org.update(manager.id, { role: 'Chief of staff' }).role, 'Chief of staff');
  assert.deepEqual(org.update(manager.id, { homes: ['dev_t'] }).homes, ['dev_t']);

  // This device has agents off: no hire here (it would run here), no seed, no move here.
  commOnly(db, 'dev_n', false);
  const moved = org.update(manager.id, { deviceId: 'dev_n' });
  commOnly(db, 'dev_t');
  assert.throws(() => org.update(moved.id, { deviceId: undefined }), /Tower \(1\) has agents off: no agent runs there, so Manager cannot run there/);
  assert.throws(() => org.create({ name: 'Paula', role: 'Writer', createdBy: 'human' }), /Tower \(1\) has agents off: no agent runs there, so Paula cannot run there/);
  assert.equal(org.list().length, 1, 'nobody hired');
  const empty = memoryDb();
  new DevicesRepo(empty).upsert(pc('dev_x', 'Phone PC', { self: true }));
  commOnly(empty, 'dev_x');
  assert.equal(new Org({ db: empty, bus: recordingBus().bus, clock: clock(), templatesDir: path.join(RESOURCES, 'agents') }).ensureSeed(), undefined, 'no seed where no agent runs');
});

test('agents.create with device: a PC with agents off is refused before anyone is hired', async () => {
  const { db, org, services, manager } = rig();
  commOnly(db, 'dev_n');
  const create = agentOrgTools.find((entry) => entry.name === 'agents.create')!;
  const out = await create.run({ name: 'Paula', role: 'Writer', device: 2 } as never, { ...ctx(), agent: manager, services } as ToolContext);
  assert.equal(out.isError, true);
  assert.match(String((out.content[0] as { text?: string }).text), /Notebook \(2\) has agents off: no agent runs there, so Paula cannot run there/);
  assert.deepEqual(org.list().map((entry) => entry.name), ['Manager'], 'nobody hired');
});

test('a hire is stored without homes: the person\'s own PCs are its homes, one linked later too, never one with agents off', async () => {
  const { db, repo, org, services, manager } = rig();
  const create = agentOrgTools.find((entry) => entry.name === 'agents.create')!;
  const out = await create.run({ name: 'Paula', role: 'Writer' } as never, { ...ctx(), agent: manager, services } as ToolContext);
  assert.notEqual(out.isError, true);
  const paula = org.list().find((entry) => entry.name === 'Paula')!;
  assert.equal(paula.homes, undefined, 'no copy of today\'s PCs on the row');
  assert.deepEqual(homesOf(db, paula), ['dev_t', 'dev_n']);
  repo.upsert(pc('dev_a', 'Attic'));
  assert.deepEqual(homesOf(db, paula), ['dev_t', 'dev_a', 'dev_n'], 'a PC linked later is one of them');
  commOnly(db, 'dev_a');
  assert.deepEqual(homesOf(db, paula), ['dev_t', 'dev_n']);
});

test('the switch always takes, also while agents are at home there; on again just as well', () => {
  const { db, org } = rig();
  const numbers = createNumbers({ db, clock: clock() });
  const lukas = org.create({ name: 'Lukas', role: 'Research', createdBy: 'human' });
  org.update(lukas.id, { deviceId: 'dev_n', homes: ['dev_n', 'dev_t'] });
  const company = new Company({
    db, host: { encrypt: (text: string) => text, decrypt: (text: string) => text } as never, clock: clock(), log: { debug() {}, info() {}, warn() {}, error() {} },
    bus: recordingBus().bus, identity: { publicKey: new Uint8Array(32), sign: () => new Uint8Array(64) }, numbers: () => numbers, setUp: () => true,
    mesh: { register() {}, call: async () => undefined, online: () => false }, removeHere() {},
  });
  company.setCommOnly('dev_t', true); // the Manager runs here, Lukas is at home here
  company.setCommOnly('dev_n', true); // Lukas runs there
  assert.equal(numbers.device(1)?.commOnly, true);
  assert.equal(numbers.device(2)?.commOnly, true);
  company.setCommOnly('dev_t', false);
  assert.equal(numbers.device(1)?.commOnly, false);
  assert.throws(() => company.setCommOnly('dev_gone', true), { code: 'not_found' });
});

test('agents off here: a linked PC\'s agent reaching in is refused with the switch named; on again it passes', () => {
  const { db } = rig();
  assert.doesNotThrow(() => refuseAgentsOff(db));
  commOnly(db, 'dev_t');
  assert.throws(() => refuseAgentsOff(db), { code: 'forbidden', message: 'Agents may not work on this device, Tower (1): its switch "Agents may work on this device" is off (Settings). Nothing ran here.' });
  commOnly(db, 'dev_t', false);
  assert.doesNotThrow(() => refuseAgentsOff(db));
});

test('an app phone with agents off takes no step: refused before anything goes out', async () => {
  const { bus } = deviceBus();
  const phone = { id: 'dev_phone0000001', name: 'Pixel 8', kind: 'phone', commOnly: false };
  const phones = new AppPhones({ bus, devices: () => [phone as never] });
  const sent: unknown[] = [];
  bus.on('phoneUse.request', (request) => sent.push(request));
  bus.emit('phoneUse.attached', { deviceId: phone.id, on: true, model: 'Pixel 8', ready: true });
  phone.commOnly = true;
  await assert.rejects(phones.notifyStep(undefined, 'notifications', {}), { code: 'forbidden', message: 'Pixel 8 has agents off: its person switches that on the phone itself, in Autark\'s Settings › Devices (an app without that switch: on the PC, Settings › Devices). The step was not sent.' });
  assert.deepEqual(sent, [], 'nothing went to the phone');
  assert.equal((await phones.devices())[0]?.state, 'agents off', 'phone.devices names it');
  phones.stop();
});

test('no turn starts on a device with agents off; once it is on again, what waited runs', async () => {
  const h = setup();
  h.org.add(agent('ag_tom', 'Tom'));
  new DevicesRepo(h.db).upsert(pc('dev_t', 'Tower', { self: true }));
  commOnly(h.db, 'dev_t');
  const dispatcher = new DispatcherImpl({ services: () => h.services, executor: h.executor, timers: new FakeTimers() });
  h.services.dispatcher = dispatcher;
  dispatcher.start();
  h.wakes.wake({ agentId: 'ag_tom', reason: 'manual', note: 'the weekly report' });
  await flush();
  assert.equal(h.executor.calls.length, 0, 'no turn here');
  assert.ok(openWakes(h.db).every((row) => row.claimed_at === null), 'the wake waits, unclaimed');
  h.bus.emit('numbers.changed', { list: 'devices', n: 1 }); // another device of the list changed: still nothing
  await flush();
  assert.equal(h.executor.calls.length, 0);

  commOnly(h.db, 'dev_t', false);
  h.bus.emit('numbers.changed', { list: 'devices', n: 1 });
  await flush();
  assert.equal(h.executor.calls.length, 1, 'the flag went off: the waiting turn runs');
  await dispatcher.stop();
});
