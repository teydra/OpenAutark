// identity-sync P9 (30.11.2026) – what the AI knows about the devices:
// - STATUS.md has one line per other device of the company by its number – linked, waiting, outdated or removed, since when
//   (UTC, never relative) – without a colleague's device, a browser or a PC still pairing, a removal for a week; and a
//   communication-only device an agent still runs on is "needs you" with that agent (root/status-devices.ts);
// - devices.list names each PC's agents as the legend does: those that run there (the lease – the device the agent's row
//   names), those at home there, communication only, and the agents at home on one PC only (devices/list-tool.ts).
// Owns: these assertions only. Never: a network, real timers or engines.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { Org } from '../../../src/runtime/org/service.ts';
import { AgentRepo } from '../../../src/runtime/store/agents.ts';
import { DevicesRepo, type DeviceRecord } from '../../../src/runtime/devices/repo.ts';
import { devicesList } from '../../../src/runtime/devices/list-tool.ts';
import { createNumbers, giveUser } from '../../../src/runtime/numbers/index.ts';
import { commOnlyHomes, deviceFacts, deviceLines, REMOVED_SHOWN_MS } from '../../../src/runtime/root/status-devices.ts';
import { statusLines, statusText, systemLine } from '../../../src/runtime/root/status.ts';
import type { Device } from '../../../src/shared/model/devices.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';
import { clock, memoryDb, recordingBus, RESOURCES } from '../store/helpers.ts';

const T = Date.UTC(2026, 10, 30, 9, 0);
const DAY = 24 * 60 * 60_000;
const record = (id: string, name: string, extra: Partial<DeviceRecord> = {}): DeviceRecord =>
  ({ id, name, kind: 'pc', role: 'home', fingerprint: `fp_${id}`, addresses: [], caps: {}, status: 'online', self: false, ...extra });

/** Tower (this device, 1); the person's own PCs Notebook (2, linked), Attic (3, off) and Old (4, below the floor); a phone (5, off). */
function rig() {
  const db = memoryDb();
  const repo = new DevicesRepo(db);
  repo.upsert(record('dev_t', 'Tower', { self: true }));
  repo.upsert(record('dev_n', 'Notebook', { lastSeenAt: T - 60 * 60_000 }));
  repo.upsert(record('dev_a', 'Attic', { status: 'offline', lastSeenAt: T - DAY }));
  repo.upsert(record('dev_o', 'Old', { lastSeenAt: T - 5 * 60_000 }));
  repo.upsert(record('dev_p', 'Pixel', { kind: 'phone', role: 'client', publicKey: 'key_p', status: 'offline', lastSeenAt: T - 2 * 60 * 60_000 }));
  const online = new Set(['dev_t', 'dev_n']);
  const org = new Org({ db, bus: recordingBus().bus, clock: clock(), templatesDir: path.join(RESOURCES, 'agents') });
  const services = {
    db, org, numbers: createNumbers({ db, clock: clock() }), clock: { now: () => T },
    devices: {
      self: () => repo.self()!,
      list: (): Device[] => repo.list().map((device) => (device.id === 'dev_o' ? { ...device, status: 'offline', outdated: { version: '0.3.21' } } : device)),
      online: (id: string) => online.has(id),
      call: async (id: string) => (online.has(id) ? { ok: true, at: T } : Promise.reject(new Error('offline'))),
    },
    dispatcher: { activity: () => [] },
  } as unknown as RuntimeServices;
  const manager = org.ensureSeed()!;
  return { db, repo, org, services, manager, online };
}

test('STATUS.md: one line per device by number – linked, waiting, outdated, removed – since when, in UTC', () => {
  const { db, repo, services } = rig();
  repo.upsert(record('dev_c', 'Colleague PC', { joinedAs: 'colleague', user: giveUser(db, 'per_colleague1', 'human', T) })); // in the list as a colleague's, never linked
  repo.upsert(record('dev_w', 'Half', { status: 'pairing' }));
  repo.upsert(record('dev_b', 'Browser', { kind: 'browser', role: 'client' }));
  repo.upsert(record('dev_x', 'Old phone', { kind: 'phone', role: 'client', publicKey: 'key_x' }));
  repo.patch('dev_x', { revokedAt: T - DAY, status: 'revoked' });
  repo.upsert(record('dev_y', 'Older phone', { kind: 'phone', role: 'client', publicKey: 'key_y' }));
  repo.patch('dev_y', { revokedAt: T - REMOVED_SHOWN_MS, status: 'revoked' });
  const facts = deviceFacts(services, T);
  assert.deepEqual(facts.map((fact) => `${fact.n} ${fact.name} ${fact.state}`), ['2 Notebook linked', '3 Attic waiting', '4 Old outdated', '5 Pixel waiting', '9 Old phone removed']);
  assert.deepEqual(deviceLines(facts).map((entry) => `${entry.word} – ${entry.part}: ${entry.reason}`), [
    'ok – Devices: 2 Notebook: linked since 11-30 08:00 UTC',
    'waits – Devices: 3 Attic: waiting since 11-29 09:00 UTC – work for it waits until it is back',
    'needs you – Devices: 4 Old: outdated since 11-30 08:55 UTC – runs Autark 0.3.21, below the version floor, and links only for its update; update it (Settings › Devices › Update, or on that PC)',
    'waits – Devices: 5 Pixel (phone): waiting since 11-30 07:00 UTC – it links again when it is on',
    'ok – Devices: 9 Old phone (phone): removed since 11-29 09:00 UTC',
  ]);
  assert.equal(db.get<{ n: number }>("SELECT n FROM devices WHERE id = 'dev_x'")?.n, 9, 'a removed device keeps its number');
  // A phone held by another PC is linked through it; one connected here is linked.
  const held = { ...services, phones: { here: () => ({ app: ['dev_p'], adb: [] }), useOf: () => 'on' } } as unknown as RuntimeServices;
  assert.deepEqual(deviceFacts(held, T).find((fact) => fact.name === 'Pixel'), { n: 5, name: 'Pixel', kind: 'phone', state: 'linked' });
});

test('STATUS.md: a communication-only device an agent still runs on needs a person or an agent; the prompt line names it', () => {
  const { db, org, services, manager } = rig();
  const lukas = org.create({ name: 'Lukas', role: 'Research', createdBy: 'human' });
  org.update(lukas.id, { deviceId: 'dev_n' });
  assert.deepEqual(commOnlyHomes(services), []);
  db.run("UPDATE devices SET comm_only = 1 WHERE id IN ('dev_n', 'dev_t')"); // the flag came by the list's sync, the agents' rows did not
  const n = (id: string) => services.numbers!.userOf(id)!.n;
  assert.deepEqual(commOnlyHomes(services), [{ device: '1 Tower', agents: [`${n(manager.id)} Manager`] }, { device: '2 Notebook', agents: [`${n(lukas.id)} Lukas`] }].sort((a, b) => a.device.localeCompare(b.device)));
  const [line] = deviceLines([], [{ device: '2 Notebook', agents: ['3 Lukas'] }]);
  assert.deepEqual(line, { word: 'needs you', part: 'Devices', reason: '2 Notebook is communication only, yet 3 Lukas runs there – no turn starts for it; agents.update device moves it to another PC, or the person allows tools and agents there (Settings › Devices)' });
  const file = '/d/STATUS.md';
  assert.equal(systemLine({ commOnlyHomes: [{ device: '2 Notebook', agents: ['3 Lukas'] }], problems: [] }, file), `System: needs you – Devices: ${line.reason.slice(0, 160 - 'needs you – Devices: '.length - 1)}… (details: ${file})`);
  assert.match(statusText({ devices: [{ n: 2, name: 'Notebook', kind: 'pc', state: 'linked', since: T }], problems: [] }), /^ok – Devices: 2 Notebook: linked since 11-30 09:00 UTC$/m);
  assert.deepEqual(statusLines({ devices: [], problems: [] }), [], 'no other device: no Devices part');
  new AgentRepo(db).save({ ...org.get(lukas.id)!, archivedAt: T });
  assert.deepEqual(commOnlyHomes(services).map((home) => home.device), ['1 Tower'], 'an archived agent runs nowhere');
});

const ctxOf = (services: RuntimeServices, agentId: string) =>
  ({ agent: services.org.get(agentId)!, services, runId: 'run_1', mode: 'general', signal: new AbortController().signal, status: () => undefined }) as unknown as ToolContext;

test('devices.list: each PC\'s agents (they run there), the agents at home there, communication only, and who is at home on one PC only', async () => {
  const { db, org, services, manager } = rig();
  const lukas = org.create({ name: 'Lukas', role: 'Research', createdBy: 'human' });
  org.update(lukas.id, { deviceId: 'dev_n', homes: ['dev_n', 'dev_t'] });
  db.run("UPDATE devices SET comm_only = 1 WHERE id = 'dev_p'");
  const n = (id: string) => services.numbers!.userOf(id)!.n;
  const out = (await devicesList().run({}, ctxOf(services, manager.id))).structured as {
    devices: Array<{ n: number; name: string; commOnly?: true; agents?: string[]; homeFor?: string[] }>; phones?: Array<{ n?: number; commOnly?: true }>; oneHome?: string;
  };
  const by = new Map(out.devices.map((device) => [device.name, device]));
  assert.deepEqual(by.get('Tower')!.agents, [`${n(manager.id)} Manager`], 'the Manager runs here: no device in its row');
  assert.deepEqual(by.get('Tower')!.homeFor, [`${n(manager.id)} Manager`, `${n(lukas.id)} Lukas`]);
  assert.deepEqual(by.get('Notebook')!.agents, [`${n(lukas.id)} Lukas`], 'Notebook holds Lukas\'s lease');
  assert.deepEqual(by.get('Notebook')!.homeFor, [`${n(manager.id)} Manager`, `${n(lukas.id)} Lukas`], 'the Manager names no homes: all of the person\'s PCs');
  assert.deepEqual(by.get('Attic')!.homeFor, [`${n(manager.id)} Manager`]);
  assert.equal('agents' in by.get('Attic')!, false);
  assert.equal(out.oneHome, undefined);
  org.update(manager.id, { homes: ['dev_t'] });
  const named = (await devicesList().run({}, ctxOf(services, manager.id))).structured as { oneHome?: string };
  assert.equal(named.oneHome, `${n(manager.id)} Manager is at home on one PC only: while it is off, it waits – agents.update homes [] puts one at home on all of the person's PCs (or I ask the person).`);
  assert.deepEqual(out.phones?.map((phone) => [phone.n, phone.commOnly]), [[5, true]]);
  assert.match(devicesList().description, /agents running there, homeFor \(at home there\), commOnly \(no tools or agents\)/);

  db.run("UPDATE devices SET comm_only = 1 WHERE id = 'dev_a'");
  const after = (await devicesList().run({}, ctxOf(services, manager.id))).structured as { devices: Array<{ name: string; commOnly?: true }> };
  assert.equal(after.devices.find((device) => device.name === 'Attic')!.commOnly, true);
});
