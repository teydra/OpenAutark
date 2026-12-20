// Umzug 21.11.2026 (PCSEC, CONTRACT points 5): security per PC. The settings section `security` stays on each PC (never
// sent, an older PC's copy never applied); devices.list shows each PC's mode (this PC from its settings, a linked one
// from its ping). 17.12.2026: security.otherPcs is gone – the device switch "Agents may work on this device" decides
// whether a forwarded call from an agent on another PC runs here (devices/comm-only.ts): off refuses it, in both modes.
// Owns: these assertions only. Never: a real linked PC or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { runRemoteTool } from '../../../src/runtime/devices/tools.ts';
import { Registry } from '../../../src/runtime/tools/registry.ts';
import { devicesList } from '../../../src/runtime/devices/list-tool.ts';
import { deviceLoad, loadIn } from '../../../src/runtime/devices/load.ts';
import { DevicesRepo } from '../../../src/runtime/devices/repo.ts';
import { syncedSettings } from '../../../src/runtime/devices/sync/settings.ts';
import { settingsKind } from '../../../src/runtime/devices/sync/kinds/settings.ts';
import { Security } from '../../../src/runtime/security/service.ts';
import { securityDefaults } from '../../../src/shared/model/security-settings.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { Settings } from '../../../src/shared/model/system.ts';
import type { ToolContext, ToolDef } from '../../../src/runtime/tools/types.ts';
import { setup, WORKSPACE } from '../tools/helpers.ts';
import { ManualClock, memoryDb, recordingBus, silentLog } from './fakes.ts';

test('the security section stays on this PC: never sent, and an older PC\'s copy is not applied', () => {
  const settings = { profile: { name: 'Alex' }, security: securityDefaults('secure') } as unknown as Settings;
  assert.equal('security' in syncedSettings(settings), false);
  const db = memoryDb();
  const { bus } = recordingBus();
  const current = settings;
  const updates: unknown[] = [];
  const s = { db, bus, clock: new ManualClock(1_000_000), log: silentLog, settings: { get: () => current, update: (patch: unknown) => { updates.push(patch); return current; } } } as unknown as RuntimeServices;
  const kind = settingsKind(s);
  assert.equal(kind.keys().includes('security'), false, 'no unit for the security section');
  assert.equal(kind.read('security'), undefined, 'nothing of it goes out');
  const trust = securityDefaults('trust');
  kind.write('security', { value: trust }, { s, first: false, at: 99_000_000, from: {} as never }, false);
  assert.deepEqual(updates, [], 'an older PC still sending its section changes nothing here');
});

function receiving(mode: 'secure' | 'trust') {
  const h = setup();
  h.settings.update({ profile: { name: 'Mia' }, security: securityDefaults(mode) } as never);
  const services = h.services as RuntimeServices;
  services.paths = { data: path.join(WORKSPACE, '..', 'pcsec-data'), workspace: WORKSPACE, resources: path.join(WORKSPACE, '..', 'res'), temp: path.join(WORKSPACE, '..', 'pcsec-data', 'tmp') } as RuntimeServices['paths'];
  services.security = new Security({ services: () => services, waitMs: 20 });
  const repo = new DevicesRepo(services.db);
  repo.upsert({ id: 'dev_self', name: 'Server', kind: 'pc', role: 'home', fingerprint: 'fp_self', addresses: [], caps: {}, status: 'online', self: true });
  services.devices = { self: () => repo.self(), list: () => [...repo.list(), { id: 'dev_tower', name: 'Tower' }] } as unknown as RuntimeServices['devices'];
  const agentsOff = (on: boolean) => services.db.run('UPDATE devices SET comm_only = ? WHERE id = ?', [on ? 1 : 0, 'dev_self']);
  let ran = 0;
  const read: ToolDef = {
    name: 'files.read', category: 'read', remote: true, description: 'read', inputSchema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
    describe: (args) => ({ summary: `Read ${String((args as { path: string }).path)}`, external: false }),
    run: async () => { ran++; return { content: [{ type: 'text', text: 'the text' }] }; },
  };
  const registry = new Registry({ services: () => services }); // point 24: a linked PC's call goes through the registry's guest door
  registry.register(read);
  services.tools = registry;
  const call = (agentId = 'ag_far') => runRemoteTool(services, { name: 'files.read', args: { path: path.join(WORKSPACE, 'notes.md') }, agentId, agentName: 'Lena', runId: 'run_far', mode: 'general' }, 'dev_tower', new AbortController().signal);
  return { ...h, services, call, agentsOff, ran: () => ran };
}

test('agents may work here (the default): a forwarded call runs as before', async () => {
  const h = receiving('secure');
  await h.call();
  assert.equal(h.ran(), 1);
  assert.deepEqual(h.services.security.requests(), []);
});

test('agents off here: a forwarded call is refused naming the switch, in both modes; the tool never runs; on again it runs', async () => {
  for (const mode of ['trust', 'secure'] as const) {
    const h = receiving(mode);
    h.agentsOff(true);
    await assert.rejects(h.call(), (error: Error & { code?: string }) => /Agents may not work on this device, Server \(\d+\): its switch "Agents may work on this device" is off \(Settings\)\. Nothing ran here\./.test(error.message));
    assert.equal(h.ran(), 0);
    assert.deepEqual(h.services.security.requests(), [], 'nothing to answer');
    h.agentsOff(false);
    await h.call();
    assert.equal(h.ran(), 1, mode);
  }
});

test('a ping carries the PC\'s mode next to its load; an older PC\'s ping has none', () => {
  assert.deepEqual(deviceLoad(1, { mode: 'secure' }, 2 * 1024 * 1024 * 1024), { freeMemoryMb: 2048, runs: 1, security: 'secure' });
  assert.deepEqual(loadIn({ load: { freeMemoryMb: 10, runs: 0, security: 'trust', otherPcs: 'ask' } }), { freeMemoryMb: 10, runs: 0, security: 'trust' }, 'an older PC\'s otherPcs is left out');
  assert.deepEqual(loadIn({ load: { freeMemoryMb: 10, runs: 0, security: 'open' } }), { freeMemoryMb: 10, runs: 0 }, 'unknown words are left out');
});

test('devices.list: each PC\'s security mode – this PC from its settings, a linked one from its ping', async () => {
  const pc = (id: string, name: string, self = false) => ({ id, name, kind: 'pc', role: 'home', fingerprint: id, addresses: [], caps: {}, status: 'online', ...(self ? { self: true } : {}) });
  const devices = [pc('dev_self', 'Server', true), pc('dev_notebook', 'Notebook'), pc('dev_old', 'Old PC')];
  const answers: Record<string, unknown> = { dev_notebook: { ok: true, at: 1, load: { freeMemoryMb: 9000, runs: 0, security: 'secure' } }, dev_old: { ok: true, at: 1, load: { freeMemoryMb: 100, runs: 2 } } };
  const ctx = {
    agent: { id: 'ag_1', name: 'Mira' }, runId: 'run_1', mode: 'general', signal: new AbortController().signal, status: () => undefined,
    services: {
      devices: { self: () => devices[0], list: () => devices, online: () => true, call: async (id: string) => answers[id] },
      dispatcher: { activity: () => [] },
      security: { current: () => securityDefaults('trust') },
    },
  } as unknown as ToolContext;
  const out = (await devicesList().run({}, ctx)).structured as { devices: Array<Record<string, unknown>> };
  const by = new Map(out.devices.map((device) => [device.name, device]));
  assert.equal(by.get('Server')!.security, 'trust');
  assert.equal(by.get('Notebook')!.security, 'secure');
  assert.equal('otherPcs' in by.get('Notebook')!, false);
  assert.deepEqual(by.get('Notebook')!.load, { freeMemoryMb: 9000, runs: 0 }, 'the load stays the load');
  assert.equal('security' in by.get('Old PC')!, false, 'an older PC: no mode named');
  assert.match(devicesList().description, /Each line also says [^.]*\bsecurity mode\b/);
});
