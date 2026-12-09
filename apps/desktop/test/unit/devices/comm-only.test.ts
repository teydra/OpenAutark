// identity-sync P9 (30.11.2026) – communication only (§3.2: no tools, no computer use, no agent runs or moves there):
// - a tool call on such a device is refused with its name – another PC by `device: n`, this device for every tool; the
//   other devices take calls as before (tools/placement.ts place, devices/comm-only.ts);
// - an agent is never put on one: a move, a new home and a hire are refused with its name; a place it already had fails no
//   edit of something else; a hire names no homes and is at home on the person's own PCs without it (org/service.ts, sync/home.ts homesOf);
// - the flag is refused while an agent runs there or its row names it – one without a device runs on this device
//   (company/index.ts setCommOnly with devices/agent-homes.ts atHomeOn);
// - no turn starts on a communication-only device; once the flag goes off, what waited runs (agents/dispatcher.ts).
// Owns: these assertions only. Never: a network, real timers or engines.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { Org } from '../../../src/runtime/org/service.ts';
import { AgentRepo } from '../../../src/runtime/store/agents.ts';
import { DevicesRepo, type DeviceRecord } from '../../../src/runtime/devices/repo.ts';
import { place } from '../../../src/runtime/tools/placement.ts';
import { homesOf } from '../../../src/runtime/devices/sync/home.ts';
import { atHomeOn } from '../../../src/runtime/devices/agent-homes.ts';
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

test('a tool call on a communication-only device is refused with its name; the other devices take it', () => {
  const { db, repo, services } = rig();
  assert.equal(repo.get('dev_n')?.n, 2, 'Notebook is device 2');
  const click = tool('computer.click', true);
  assert.deepEqual(place(services, click, { device: 2 }, ctx()), { input: {}, target: { id: 'dev_n', name: 'Notebook', self: false } }, 'before: it runs there');
  commOnly(db, 'dev_n');
  assert.deepEqual(place(services, click, { device: 2 }, ctx()), { error: 'Notebook (2) is communication only: no tools or computer use run there – another PC from devices.list takes the call.' });
  assert.deepEqual(place(services, click, { device: 1 }, ctx()), { input: {}, target: undefined }, 'this device still runs it');
  assert.deepEqual(place(services, tool('notes.list', false), {}, ctx()), { input: {} });

  commOnly(db, 'dev_t');
  for (const [name, remote] of [['notes.list', false], ['computer.click', true]] as const) {
    assert.deepEqual(place(services, tool(name, remote), {}, ctx()), { error: 'This device, Tower (1), is communication only: no tools, computer use or agent turns run here (Settings › Devices).' }, name);
  }
  commOnly(db, 'dev_t', false);
  commOnly(db, 'dev_n', false);
  assert.equal('error' in place(services, click, { device: 2 }, ctx()), false, 'off again: the call runs');
});

test('an agent is never put on a communication-only device: a move, a new home, a hire; an edit of something else stands', () => {
  const { db, org, manager } = rig();
  commOnly(db, 'dev_n');
  assert.throws(() => org.update(manager.id, { deviceId: 'dev_n' }), { code: 'conflict', message: `Notebook (2) is communication only: no agent runs there, so ${manager.name} cannot run there – another device from devices.list can.` });
  assert.throws(() => org.update(manager.id, { homes: ['dev_t', 'dev_n'] }), /Notebook \(2\) is communication only: no agent runs there, so Manager cannot be at home there/);
  assert.equal(org.get(manager.id)?.deviceId, undefined, 'nothing written');
  assert.equal(org.get(manager.id)?.homes, undefined);

  // A place it already had (the flag came by the list's sync before anyone saw it): another edit stands, a move away too.
  new AgentRepo(db).save({ ...org.get(manager.id)!, homes: ['dev_t', 'dev_n'] });
  assert.equal(org.update(manager.id, { role: 'Chief of staff' }).role, 'Chief of staff');
  assert.deepEqual(org.update(manager.id, { homes: ['dev_t'] }).homes, ['dev_t']);

  // This device is communication only: no hire here (it would run here), no seed, no move here.
  commOnly(db, 'dev_n', false);
  const moved = org.update(manager.id, { deviceId: 'dev_n' });
  commOnly(db, 'dev_t');
  assert.throws(() => org.update(moved.id, { deviceId: undefined }), /Tower \(1\) is communication only: no agent runs there, so Manager cannot run there/);
  assert.throws(() => org.create({ name: 'Paula', role: 'Writer', createdBy: 'human' }), /Tower \(1\) is communication only: no agent runs there, so Paula cannot run there/);
  assert.equal(org.list().length, 1, 'nobody hired');
  const empty = memoryDb();
  new DevicesRepo(empty).upsert(pc('dev_x', 'Phone PC', { self: true }));
  commOnly(empty, 'dev_x');
  assert.equal(new Org({ db: empty, bus: recordingBus().bus, clock: clock(), templatesDir: path.join(RESOURCES, 'agents') }).ensureSeed(), undefined, 'no seed where no agent runs');
});

test('agents.create with device: a communication-only PC is refused before anyone is hired', async () => {
  const { db, org, services, manager } = rig();
  commOnly(db, 'dev_n');
  const create = agentOrgTools.find((entry) => entry.name === 'agents.create')!;
  const out = await create.run({ name: 'Paula', role: 'Writer', device: 2 } as never, { ...ctx(), agent: manager, services } as ToolContext);
  assert.equal(out.isError, true);
  assert.match(String((out.content[0] as { text?: string }).text), /Notebook \(2\) is communication only: no agent runs there, so Paula cannot run there/);
  assert.deepEqual(org.list().map((entry) => entry.name), ['Manager'], 'nobody hired');
});

test('a hire is stored without homes: the person\'s own PCs are its homes, one linked later too, never a communication-only one', async () => {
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

test('communication only is refused while an agent is at home there – one without a device is at home on this device', () => {
  const { db, org, services, manager } = rig();
  const numbers = createNumbers({ db, clock: clock() });
  services.numbers = numbers;
  const lukas = org.create({ name: 'Lukas', role: 'Research', createdBy: 'human' });
  org.update(lukas.id, { deviceId: 'dev_n', homes: ['dev_n', 'dev_t'] });
  const label = (id: string, name: string) => `${numbers.userOf(id)!.n} ${name}`;
  assert.deepEqual(atHomeOn(services, 'dev_t'), [label(manager.id, 'Manager'), label(lukas.id, 'Lukas')], 'the Manager runs here (no device), Lukas is at home here');
  assert.deepEqual(atHomeOn(services, 'dev_n'), [label(lukas.id, 'Lukas')]);

  const company = new Company({
    db, host: { encrypt: (text: string) => text, decrypt: (text: string) => text } as never, clock: clock(), log: { debug() {}, info() {}, warn() {}, error() {} },
    bus: recordingBus().bus, identity: { publicKey: new Uint8Array(32), sign: () => new Uint8Array(64) }, numbers: () => numbers, setUp: () => true,
    mesh: { register() {}, call: async () => undefined, online: () => false }, removeHere() {}, homesOn: (ref) => atHomeOn(services, ref),
  });
  assert.throws(() => company.setCommOnly('dev_t', true), { code: 'conflict', message: `${label(manager.id, 'Manager')}, ${label(lukas.id, 'Lukas')} are at home on Tower – give them another home first.` });
  assert.throws(() => company.setCommOnly('dev_n', true), { message: `${label(lukas.id, 'Lukas')} is at home on Notebook – give that agent another home first.` });
  org.update(lukas.id, { deviceId: undefined, homes: [] });
  assert.deepEqual(atHomeOn(services, 'dev_n'), [], 'agents that name no homes hold on to no PC they do not run on');
  company.setCommOnly('dev_n', true);
  assert.equal(numbers.device(2)?.commOnly, true);
  company.setCommOnly('dev_t', false); // off is never refused
});

test('no turn starts on a communication-only device; once the flag goes off, what waited runs', async () => {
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
