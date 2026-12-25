// Sicher-Runde 19.11.2026 (D2): devices.bye (src/runtime/rpc/handlers/devices.ts) answers main's own link only – it says
// goodbye through the mesh, writes <data>/wake.json fresh when an own PC is linked and a meeting server is set (the helper
// may start after the person's quit) and removes it otherwise; devices.wake goes to the mesh's wake, devices.waiting to its waiting. 17.12.2026 (owner): a quit
// moves nobody – the agents that run here stay on this PC and wait for it.
// Owns: these assertions only. Never: network or a real helper.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { createHandlerTable } from '../../../src/runtime/rpc/handlers/index.ts';
import { DevicesRepo } from '../../../src/runtime/devices/repo.ts';
import { b64url, fingerprintOf, generateEd25519, rawPublic } from '../../../src/runtime/devices/keys.ts';
import { parseWakeFile, WAKE_FILE } from '../../../src/runtime/devices/wake-sign.ts';
import { OWNER, TestClient, rpcFixture } from './s1-helpers.ts';
import { Org } from '../../../src/runtime/org/service.ts';
import { AgentRepo } from '../../../src/runtime/store/agents.ts';
import { startMoves } from '../../../src/runtime/agents/move.ts';
import { cutByShutdown } from '../../../src/runtime/runs/journal.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import type { DeviceService } from '../../../src/runtime/contracts.ts';
import { agent } from '../chat/harness.ts';
import { RESOURCES } from '../store/helpers.ts';

test("devices.bye: main's link only; goodbye, then the helper's file – its pins are my own linked PCs, and it is there without one too", async (t) => {
  const f = rpcFixture({ table: createHandlerTable() });
  t.after(f.cleanup);
  const byes: string[] = [];
  const woken: string[] = [];
  (f.extras as { mesh: unknown }).mesh = { ...f.extras.mesh, bye: async (reason: string) => { byes.push(reason); }, wake: async (id: string) => { woken.push(id); } };
  f.services.settings.update({ devices: { relay: 'wss://meet.example/autark' } } as never);
  const refused = await new TestClient(f.server, OWNER).request('devices.bye', { reason: 'quit' });
  assert.equal(refused.error?.code, 'forbidden', 'the window or an agent never says goodbye for the PC');
  const main = new TestClient(f.server, { kind: 'owner', main: true });
  const file = path.join(f.paths.data, WAKE_FILE);
  assert.deepEqual(await main.call('devices.bye', { reason: 'quit' }), { ok: true, sleeper: true }, 'no own PC linked: a helper waits for what is open or due');
  assert.deepEqual(parseWakeFile(readFileSync(file, 'utf8'))?.pins, [], 'and nobody could wake it');
  const key = generateEd25519();
  const pub = b64url(rawPublic(key.publicKey));
  new DevicesRepo(f.services.db).upsert({
    id: 'dev_tower0000001', name: 'Tower', kind: 'pc', role: 'home', fingerprint: fingerprintOf(rawPublic(key.publicKey)), publicKey: pub,
    addresses: [], caps: {}, status: 'offline', self: false,
  });
  assert.deepEqual(await main.call('devices.bye', { reason: 'quit' }), { ok: true, sleeper: true });
  const written = parseWakeFile(readFileSync(file, 'utf8'));
  assert.equal(written?.relay, 'wss://meet.example/autark');
  assert.deepEqual(written?.pins.map((pin) => pin.pub), [pub]);
  assert.deepEqual(await main.call('devices.bye', { reason: 'update' }), { ok: true, sleeper: false }, 'an update starts the app again itself');
  f.services.settings.update({ devices: { wakeHelper: false } } as never); // 0.3.19: "Wake while closed" off
  assert.deepEqual(await main.call('devices.bye', { reason: 'quit' }), { ok: true, sleeper: false }, 'the waker is off: no helper after the quit');
  assert.equal(existsSync(file), false, 'and no file a helper could start from');
  assert.deepEqual(byes, ['quit', 'quit', 'update', 'quit']);
  const bad = await main.request('devices.bye', { reason: 'gone' });
  assert.equal(bad.error?.code, 'bad_request');
  assert.deepEqual(await new TestClient(f.server, OWNER).call('devices.wake', { id: 'dev_tower0000001' }), { ok: true });
  assert.deepEqual(woken, ['dev_tower0000001']);
  f.services.devices = { list: () => [], online: () => false } as unknown as DeviceService; // no other PC of mine is on
  const here = new DevicesRepo(f.services.db).self()?.name ?? 'This PC';
  for (const [went, said] of [[{ packet: true, helper: true }, { ok: true, packet: true, helper: true }], [{ packet: true, helper: false }, { ok: true, packet: true, by: [here] }], [{ packet: false, helper: true }, { ok: true, helper: true }]] as const) {
    (f.extras as { mesh: unknown }).mesh = { ...f.extras.mesh, wake: async () => went };
    assert.deepEqual(await new TestClient(f.server, OWNER).call('devices.wake', { id: 'dev_tower0000001' }), said, 'only what went out is named');
  }
});

test('a company that ends itself to rest: its goodbye says so, no other end does; only main asks whether it may', async (t) => {
  const f = rpcFixture({ table: createHandlerTable() });
  t.after(f.cleanup);
  const byes: unknown[][] = [];
  (f.extras as { mesh: unknown }).mesh = { ...f.extras.mesh, bye: async (...args: unknown[]) => { byes.push(args); } };
  const main = new TestClient(f.server, { kind: 'owner', main: true });
  await main.call('devices.bye', { reason: 'quit', rests: true });
  await main.call('devices.bye', { reason: 'quit' });
  await main.call('devices.bye', { reason: 'update', rests: true });
  assert.deepEqual(byes, [['quit', true], ['quit'], ['update']]);
  assert.equal((await main.request('devices.bye', { reason: 'quit', rests: 'yes' })).error?.code, 'bad_request');
  const asked: unknown[] = [];
  const answer = { busy: [], next: null, mark: '', awake: false };
  f.extras.system.restReadiness = (still) => { asked.push(still); return answer; };
  assert.deepEqual(await main.call('system.restReadiness', { still: true }), answer);
  await main.call('system.restReadiness', {});
  assert.deepEqual(asked, [true, false]);
  assert.equal((await new TestClient(f.server, OWNER).request('system.restReadiness', {})).error?.code, 'forbidden');
});

test('devices.waiting: the mesh\'s answer as it is, its refusal too, and it wakes nobody', async (t) => {
  const f = rpcFixture({ table: createHandlerTable() });
  t.after(f.cleanup);
  const woken: string[] = [];
  const asked: string[] = [];
  let answer: () => Promise<boolean> = async () => true;
  (f.extras as { mesh: unknown }).mesh = { ...f.extras.mesh, wake: async (id: string) => { woken.push(id); }, waiting: (id: string) => { asked.push(id); return answer(); } };
  const window = new TestClient(f.server, OWNER);
  assert.deepEqual(await window.call('devices.waiting', { id: 'dev_tower' }), { waiting: true });
  answer = async () => false;
  assert.deepEqual(await window.call('devices.waiting', { id: 'dev_tower' }), { waiting: false });
  answer = async () => { throw new WorkforceError('unavailable', 'no meeting server'); };
  assert.equal((await window.request('devices.waiting', { id: 'dev_tower' })).error?.code, 'unavailable', 'nobody can tell: no false "it is off"');
  assert.equal((await window.request('devices.waiting', {})).error?.code, 'bad_request');
  (f.extras as { mesh: unknown }).mesh = { ...f.extras.mesh, waiting: undefined };
  assert.equal((await window.request('devices.waiting', { id: 'dev_tower' })).error?.code, 'unavailable');
  assert.deepEqual(asked, ['dev_tower', 'dev_tower', 'dev_tower']);
  assert.deepEqual(woken, []);
});

test('devices.bye moves nobody: a quit, an update and a session end leave the agents on this PC, another PC online or not', async (t) => {
  const f = rpcFixture({ table: createHandlerTable() });
  t.after(f.cleanup);
  const s = f.services;
  const repo = new DevicesRepo(s.db);
  for (const [id, self] of [['dev_a', true], ['dev_b', false]] as const) {
    repo.upsert({ id, name: id, kind: 'pc', role: 'home', fingerprint: `fp_${id}`, addresses: [], caps: {}, status: 'online', self });
  }
  const online = new Set<string>();
  s.devices = { self: () => repo.self()!, list: () => repo.list(), online: (id: string) => online.has(id), call: async () => undefined } as unknown as typeof s.devices;
  s.org = new Org({ db: s.db, bus: f.bus, clock: f.clock, templatesDir: path.join(RESOURCES, 'agents') });
  const left: string[] = [];
  s.dispatcher.leave = async (agentId: string) => { await new Promise((resolve) => setTimeout(resolve, 20)); left.push(agentId); return true; };
  new AgentRepo(s.db).save(agent('ag_mara', 'Mara'));
  t.after(startMoves(s));
  const atBye: Array<[string | undefined, number]> = [];
  (f.extras as { mesh: unknown }).mesh = { ...f.extras.mesh, bye: async () => { atBye.push([s.org.get('ag_mara')?.deviceId, left.length]); } };
  const main = new TestClient(f.server, { kind: 'owner', main: true });

  await main.call('devices.bye', { reason: 'quit' });
  online.add('dev_b');
  await main.call('devices.bye', { reason: 'update' });
  await main.call('devices.bye', { reason: 'session-end' });
  assert.equal(s.org.get('ag_mara')?.deviceId, undefined, 'she stays here, also with dev_b online');
  assert.deepEqual(atBye, [[undefined, 0], [undefined, 0], [undefined, 0]], 'nothing left this PC');
});

test('devices.bye at a session end names the running turns before anything else, so the next start takes them for no crash; a quit leaves that to its own stop', async (t) => {
  const f = rpcFixture({ table: createHandlerTable() });
  t.after(f.cleanup);
  const s = f.services;
  s.dispatcher.activity = () => [{ agentId: 'ag_mara', runId: 'run_mid', note: '', startedAt: 1 }];
  const named: boolean[] = [];
  (f.extras as { mesh: unknown }).mesh = { ...f.extras.mesh, bye: async () => { named.push(cutByShutdown(s.db, 'run_mid')); } };
  const main = new TestClient(f.server, { kind: 'owner', main: true });
  await main.call('devices.bye', { reason: 'quit' });
  await main.call('devices.bye', { reason: 'session-end' });
  assert.deepEqual(named, [false, true], 'named before the goodbye, which may be the last thing this process does');
  s.dispatcher.activity = () => [];
  await main.call('devices.bye', { reason: 'session-end' });
  assert.equal(cutByShutdown(s.db, 'run_mid'), true, 'an idle second goodbye forgets nothing');
});
