// Choosing the PC a tool runs on (MP5): remote tools get the optional `device` argument (MCP
// tools/list shows it for remote tools only); the registry resolves it against devices.list,
// strips it, forwards the call to that PC and names the PC in the summary; unknown, revoked
// and non-PC devices are clear errors; agents.update sets the PC an agent works on. identity-sync P4 (30.11.2026): a PC is
// named by its number (device: 2), never by name, link id or 'this'.
// B-080: files.read and files.list are remote tools (forwarded like shell.exec, run there by runRemoteTool), a call from
// a linked PC reads by the same path rule (an absolute path anywhere on that PC), and devices.list pings before it answers
// (each ping waits at most PROBE_MS); without device, a home this PC does not forward to leaves the call on this PC.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { clock, memoryDb, recordingBus } from '../store/helpers.ts';
import { Journal } from '../../../src/runtime/runs/journal.ts';
import { Registry } from '../../../src/runtime/tools/registry.ts';
import { fileTools } from '../../../src/runtime/tools/builtin/files.ts';
import { sendFile } from '../../../src/runtime/devices/send-file.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { DEVICE_PROPERTY, PHONE_PROPERTY, type ToolContext, type ToolDef } from '../../../src/runtime/tools/types.ts';
import { deviceTools, runRemoteTool } from '../../../src/runtime/devices/tools.ts';
import { PROBE_MS } from '../../../src/runtime/devices/mesh.ts';
import { agentTools } from '../../../src/runtime/tools/builtin/agents.ts';
import { toMcpTool } from '../../../src/runtime/mcp/convert.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { ComputerService } from '../../../src/runtime/computer/service.ts';
import type { BrowserService } from '../../../src/runtime/browser/service.ts';
import type { AdbPhone } from '../../../src/runtime/phone/adb.ts';
import type { Device } from '../../../src/shared/model/devices.ts';
import type { ModeInfo } from '../../../src/shared/model/knowledge.ts';
import { agent } from '../chat/harness.ts';
import { ctxFor, setup } from './helpers.ts';

const pc = (id: string, name: string, extra: Partial<Device> = {}): Device => ({
  id, name, kind: 'pc', role: 'home', fingerprint: `fp_${id}`, addresses: [], caps: { computerUse: true }, status: 'online', self: false, ...extra,
});

const DEVICES: Device[] = [
  pc('dev_self', 'Laptop', { self: true, n: 1 }),
  pc('dev_tower', 'Tower', { lastSeenAt: Date.UTC(2026, 9, 20, 8, 0, 0), n: 2 }),
  pc('dev_old', 'Attic', { status: 'revoked', n: 5 }),
  { ...pc('dev_phone', 'Pixel', { n: 4 }), kind: 'phone', role: 'client', caps: {} },
  pc('dev_pending', 'Studio', { status: 'pairing', n: 6 }),
  pc('dev_twin1', 'Twin', { status: 'offline', n: 7 }),
  pc('dev_twin2', 'Twin', { status: 'offline', n: 8 }),
];

/** A devices row as DevicesRepo reads it (only `allow` carries joinedAs). */
const ROW = { name: 'Tower', kind: 'pc', role: 'home', fingerprint: 'fp_dev_tower', public_key: '', addresses: '[]', caps: '{}', status: 'online', self: 0, paired_at: null, last_seen_at: null, revoked_at: null, allow: '{}' };

const MODE = { key: 'computer', name: 'Computer', workspace: 'computer', tools: ['computer.*', 'browser.*', 'phone.*', 'devices.*', 'agents.*', 'screen.*'] } as unknown as ModeInfo;

interface Forwarded { deviceId: string; method: string; params: { name: string; args: Record<string, unknown> } }

/** `pinged`: the PCs devices.list pinged (only Tower answers); `waits`: how long each ping may wait for its answer. */
function fakeDevices(forwarded: Forwarded[], pinged: string[] = [], waits: Array<number | undefined> = []): RuntimeServices['devices'] {
  return {
    self: () => DEVICES[0],
    list: () => DEVICES,
    online: (id: string) => id === 'dev_self' || id === 'dev_tower',
    call: async (deviceId: string, method: string, params: unknown, _signal?: AbortSignal, timeoutMs?: number) => {
      if (method === 'ping') {
        pinged.push(deviceId);
        waits.push(timeoutMs);
        if (deviceId !== 'dev_tower') throw new WorkforceError('unavailable', 'not reachable', { details: { deviceId, reachable: false } });
        return { ok: true };
      }
      forwarded.push({ deviceId, method, params: params as Forwarded['params'] });
      return { content: [{ type: 'text', text: `ran on ${deviceId}` }] };
    },
  };
}

/** A remote tool that records local runs (where it ran and what it saw). */
function recorder(runs: Array<{ args: Record<string, unknown>; deviceId?: string }>): ToolDef {
  return {
    name: 'screen.peek', description: 'Peek at the screen', category: 'read', remote: true,
    inputSchema: { type: 'object', properties: { x: { type: 'integer' } }, additionalProperties: false },
    describe: () => ({ summary: 'Peek at the screen', reversible: true, external: false }),
    run: async (args, ctx) => { runs.push({ args, deviceId: ctx.deviceId }); return { content: [{ type: 'text', text: 'peeked here' }] }; },
  };
}

const deviceDefs = () => deviceTools({ computer: {} as ComputerService, browser: {} as BrowserService, phone: {} as AdbPhone });

function rig() {
  const forwarded: Forwarded[] = [];
  const pinged: string[] = [];
  const waits: Array<number | undefined> = [];
  const items: Array<{ kind: string; data?: Record<string, unknown> }> = [];
  const runs: Array<{ args: Record<string, unknown>; deviceId?: string }> = [];
  const services = {
    devices: fakeDevices(forwarded, pinged, waits),
    modes: { get: () => MODE },
    runs: { item: (_runId: string, item: { kind: string; data?: Record<string, unknown> }) => { items.push(item); return { id: `ri_${items.length}` }; }, updateItem: () => undefined },
    db: { get: () => undefined, all: () => [] },
    secrets: { redact: (text: string) => text },
    files: { put: async () => ({ id: 'file_1' }) },
    org: { list: () => [], get: () => undefined },
    log: { debug() {}, info() {}, warn() {}, error() {} },
  } as unknown as RuntimeServices;
  const registry = new Registry({ services: () => services });
  const defs = [...deviceDefs(), recorder(runs), ...agentTools];
  for (const tool of defs) registry.register(tool);
  const mira = agent('ag_1', 'Mira', { mode: 'computer' });
  const base = (extra: Partial<ToolContext> = {}) => ({ agent: mira, runId: 'run_1', mode: 'computer', signal: new AbortController().signal, status: () => {}, ...extra });
  /** The summaries the journal kept, in call order. */
  const summaries = () => items.filter((item) => item.kind === 'tool_call').map((item) => String(item.data?.summary));
  return { registry, services, defs, forwarded, pinged, waits, summaries, items, runs, mira, base };
}

const textOf = (out: { content: Array<{ type: string; text?: string }> }) => out.content.map((part) => part.text ?? '').join('\n');
const props = (schema: Record<string, unknown>) => (schema.properties ?? {}) as Record<string, Record<string, unknown>>;

test('MCP tools/list: remote tools get the optional device argument, other tools do not', () => {
  const { registry, defs, mira } = rig();
  const listed = registry.specsFor(mira, MODE).map(toMcpTool);
  const remote = listed.filter((tool) => registry.get(tool.title)?.remote);
  assert.ok(remote.length >= 20, 'computer.*, browser.* and phone.* are offered');
  const ownText = new Map([
    ['files.send', 'The PC the file is on; default the one I work on.'],
    ['phone.status', 'The phone, by its number in my device list or the ADB serial phone.status shows; needed only when several are linked. Without it: the list.'],
  ]);
  for (const tool of listed) {
    const device = props(tool.inputSchema).device;
    const def = registry.get(tool.title);
    if (def?.remote) {
      const shared = def.onPhone ? PHONE_PROPERTY : DEVICE_PROPERTY;
      assert.deepEqual(device, ownText.has(tool.title) ? { ...shared, description: ownText.get(tool.title) } : shared, tool.title);
      assert.ok(!((tool.inputSchema.required as string[] | undefined) ?? []).includes('device'), `${tool.title}: device is optional`);
    } else if (tool.title === 'agents.update') {
      assert.match(String(device?.description), /^The number of the PC it works on\. On one of the person's own PCs its turns run there too/, 'agents.update keeps its own device field');
    } else {
      assert.equal(device, undefined, `${tool.title} runs here and takes no device`);
    }
  }
  const windows = listed.find((tool) => tool.title === 'computer.windows')!;
  assert.equal(windows.inputSchema.additionalProperties, false, 'the schema stays strict');
  assert.equal(props(defs.find((tool) => tool.name === 'computer.windows')!.inputSchema).device, undefined, 'the definition itself is not changed');
  assert.match(registry.get('devices.list')!.description, /A tool that takes device works on the device with that number; without it, on the PC I work on\./);
  assert.throws(() => registry.register({ ...recorder([]), name: 'screen.own', inputSchema: { type: 'object', properties: { device: { type: 'string' } } } }), /must not define its own "device"/);
  assert.throws(() => registry.register({ ...recorder([]), name: 'screen.both', inputSchema: { type: 'object', properties: { device: { type: 'string', description: 'A window.' } } } }), /must not define its own "device"/, 'its own words, never its own shape');
});

test('a fresh journal executes local and forwarded calls once; an unreadable journal authorizes neither', async t => {
  const { registry, services, base, runs, forwarded } = rig();
  const db = memoryDb();
  t.after(() => db.close());
  services.db = db;
  services.runs = new Journal({ db, bus: recordingBus().bus, clock: clock() });
  const ctx = base();
  services.runs.start({ id: ctx.runId, agentId: ctx.agent.id, trigger: 'manual' });
  assert.equal(db.all('SELECT id FROM run_items').length, 0);
  for (const [device, result] of [[1, 'peeked here'], [2, 'ran on dev_tower']] as const) {
    const call = () => registry.call('screen.peek', { device, x: device }, ctx, `fresh_${device}`);
    assert.equal(textOf(await call()), result);
    assert.equal(textOf(await call()), result, 'a resend replays the journaled result');
  }
  assert.equal(runs.length, 1);
  assert.equal(forwarded.length, 1);

  db.exec('ALTER TABLE run_items RENAME TO inaccessible_items');
  for (const device of [1, 2]) {
    const out = await registry.call('screen.peek', { device }, ctx, `unreadable_${device}`);
    assert.equal(out.isError, true);
    assert.match(textOf(out), /withheld/);
  }
  assert.equal(runs.length, 1);
  assert.equal(forwarded.length, 1);
});

test('device names a linked PC: the call is forwarded there without the argument and the summary names the PC', async () => {
  const { registry, forwarded, summaries, items, base } = rig();
  const out = await registry.call('computer.windows', { device: 2 }, base(), 'call_1');
  assert.equal(out.isError, undefined);
  assert.equal(textOf(out), 'ran on dev_tower');
  assert.deepEqual(forwarded.map((call) => [call.deviceId, call.method, call.params.name, call.params.args]), [['dev_tower', 'tools.call', 'computer.windows', {}]]);
  assert.deepEqual(summaries(), ['List open windows on Tower']);
  const journaled = items.find((item) => item.kind === 'tool_call')!;
  assert.equal(journaled.data?.device, 'Tower');
  assert.equal(String(journaled.data?.args).includes('device'), false);

  await registry.call('browser.open', { url: 'https://example.com/a', device: '2' }, base(), 'call_2');
  assert.deepEqual(forwarded[1].params.args, { url: 'https://example.com/a' }, 'a number sent as text is the number');
  assert.equal(summaries()[1], 'Open https://example.com/a on Tower');
});

test("this PC's own number runs here even when the agent works on another PC; no device uses the agent's PC", async () => {
  const { registry, forwarded, summaries, runs, base } = rig();
  const onTower = base({ deviceId: 'dev_tower' });
  assert.equal(textOf(await registry.call('screen.peek', { device: 1, x: 1 }, onTower, 'call_1')), 'peeked here');
  assert.equal(textOf(await registry.call('screen.peek', { device: 1, x: 2 }, onTower, 'call_2')), 'peeked here');
  assert.deepEqual(runs, [{ args: { x: 1 }, deviceId: 'dev_self' }, { args: { x: 2 }, deviceId: 'dev_self' }]);
  assert.deepEqual(summaries(), ['Peek at the screen', 'Peek at the screen']);

  const out = await registry.call('screen.peek', { x: 3 }, onTower, 'call_3');
  assert.equal(textOf(out), 'ran on dev_tower');
  assert.deepEqual(forwarded.map((call) => [call.deviceId, call.params.args]), [['dev_tower', { x: 3 }]]);
  assert.equal(summaries()[2], 'Peek at the screen on Tower');
});

test("unknown, revoked and non-PC numbers, names and 'this' are clear errors and nothing runs", async () => {
  const { registry, forwarded, summaries, runs, base } = rig();
  const fails = async (args: Record<string, unknown>, pattern: RegExp, ctx = base(), tool = 'computer.windows') => {
    const out = await registry.call(tool, args, ctx, `call_${Math.random()}`);
    assert.equal(out.isError, true, JSON.stringify(args));
    assert.match(textOf(out), pattern);
  };
  await fails({ device: 9 }, /^No device has the number 9\. PCs: 1 Laptop \(this one\), 2 Tower, 6 Studio, 7 Twin, 8 Twin\.$/);
  await fails({ device: 5 }, /^Attic \(5\) was removed, so it cannot run tools any more\./);
  await fails({ device: 4 }, /^4 Pixel is a phone, not a PC/);
  await fails({ device: 'Tower' }, /device: expected integer, got string/);
  await fails({ device: 'this' }, /device: expected integer, got string/);
  await fails({ device: 0 }, /device: /);
  await fails({ device: 2 }, /^devices\.list always runs on this PC, so it takes no "device"\.$/, base(), 'devices.list');
  assert.deepEqual([forwarded.length, summaries().length, runs.length], [0, 7, 0], 'nothing forwarded or run; each refusal journaled as a failed call (KI-Runde 17.11.2026)');
  const twin = await registry.call('computer.windows', { device: 8 }, base(), 'call_twin');
  assert.equal(textOf(twin), 'ran on dev_twin2', 'two PCs with one name are two numbers');
});

test('B-080: without device, a home this PC does not forward to – removed, half-paired, unknown, or a PC this PC joined as an employee – leaves the call here', async () => {
  const { registry, services, forwarded, summaries, runs, base } = rig();
  const joined = new Set(['dev_tower']);
  (services as { db: unknown }).db = { all: () => [], get: (_sql: string, params: string[]) => (joined.has(params[0]) ? { ...ROW, id: params[0], allow: '{"joinedAs":"employee"}' } : undefined) };
  for (const home of ['dev_old', 'dev_pending', 'dev_gone', 'dev_tower']) {
    const out = await registry.call('screen.peek', { x: 1 }, base({ deviceId: home }), `call_${home}`);
    assert.equal(textOf(out), 'peeked here', home);
  }
  assert.deepEqual(runs.map((run) => run.deviceId), ['dev_self', 'dev_self', 'dev_self', 'dev_self'], 'it ran on this PC, as this PC');
  assert.deepEqual([forwarded.length, summaries()], [0, ['Peek at the screen', 'Peek at the screen', 'Peek at the screen', 'Peek at the screen']]);
  joined.clear(); // Tower is one of my own PCs again: its calls go there
  assert.equal(textOf(await registry.call('screen.peek', { x: 2 }, base({ deviceId: 'dev_tower' }), 'call_own')), 'ran on dev_tower');
});

test('devices.list names this PC, the PC the agent works on and the linked PCs (no role, phones or revoked PCs); online = answered a ping just now', async () => {
  const { registry, base, mira, pinged, waits } = rig();
  const out = await registry.call('devices.list', {}, base({ agent: { ...mira, deviceId: 'dev_tower' } }), 'call_1');
  assert.deepEqual(pinged.sort(), ['dev_pending', 'dev_tower', 'dev_twin1', 'dev_twin2'], 'every linked PC once, never this PC, a phone or a removed PC');
  assert.deepEqual(waits, [PROBE_MS, PROBE_MS, PROBE_MS, PROBE_MS], "B-080: each ping waits at most the mesh's probe time, not the 120 s RPC default");
  const listed = out.structured as { youAreOn: string; homeDevice?: string; note?: string; devices: Array<Record<string, unknown>> };
  assert.equal(listed.youAreOn, 'Laptop');
  assert.equal(listed.homeDevice, 'Tower');
  assert.match(listed.note ?? '', /run on Tower/);
  assert.deepEqual(listed.devices.map((device) => device.name), ['Laptop', 'Tower', 'Studio', 'Twin', 'Twin']);
  for (const device of listed.devices) assert.equal('role' in device || 'kind' in device, false);
  assert.deepEqual(listed.devices[0], { n: 1, name: 'Laptop', thisPc: true, online: true, caps: { computerUse: true } });
  const { link: towerLink, ...tower } = listed.devices[1];
  assert.deepEqual(tower, { n: 2, name: 'Tower', online: true, caps: { computerUse: true }, lastSeen: '2026-10-20T08:00:00.000Z' }, 'by number, never by its link id');
  assert.equal((listed as { thisDevice?: number }).thisDevice, 1);
  assert.equal(typeof (towerLink as { rttMs?: unknown }).rttMs, 'number', 'G: its ping was timed – the connection now (devices/link-quality.ts)');
  assert.equal(listed.devices[2].status, 'pairing');
  assert.deepEqual([listed.devices[3].online, listed.devices[3].status], [false, 'offline'], 'no answer: not online');
  const plain = (await registry.call('devices.list', {}, base(), 'call_2')).structured as { homeDevice?: string };
  assert.equal(plain.homeDevice, undefined, 'no home device while the agent works on this PC');
});

test('a call received from a linked PC never travels on: runRemoteTool drops a device argument', async () => {
  const runs: Array<{ args: Record<string, unknown>; deviceId?: string }> = [];
  const registry = new Registry({ services: () => services });
  const services = {
    tools: registry,
    db: { get: () => undefined, all: () => [] },
    // The person on Tower allowed agents from Laptop to use it (MP4).
    devices: { ...fakeDevices([]), self: () => ({ ...DEVICES[1], self: true }), list: () => DEVICES.map((device) => (device.id === 'dev_self' ? { ...device, allow: { control: true } } : device)) },
    settings: { get: () => ({ permissions: { grants: {} } }) },
    secrets: { redact: (text: string) => text },
    org: { get: () => undefined }, host: {},
    log: { debug() {}, info() {}, warn() {}, error() {} },
  } as unknown as RuntimeServices;
  registry.register(recorder(runs));
  const out = await runRemoteTool(services, { name: 'screen.peek', args: { device: 1, x: 4 }, agentId: 'ag_1', runId: 'run_1' }, 'dev_self', new AbortController().signal);
  assert.equal(textOf(out), 'peeked here');
  assert.deepEqual(runs, [{ args: { x: 4 }, deviceId: 'dev_tower' }]);
});

test('B-080: files.read and files.list with device go to that PC as tools.call, without the device argument', async () => {
  const { registry, services, forwarded, summaries, base } = rig();
  Object.assign(services, { modes: { get: () => ({ ...MODE, tools: [...(MODE.tools ?? []), 'files.*'] }) }, paths: { workspace: os.tmpdir() } });
  for (const tool of fileTools()) registry.register(tool);
  assert.deepEqual(props(registry.get('files.read')!.inputSchema).device, DEVICE_PROPERTY, 'the shared device argument of remote tools');
  const log = 'C:/Users/ann/AppData/Roaming/Autark/logs/runtime.log';
  assert.equal(textOf(await registry.call('files.read', { path: log, device: 2 }, base(), 'call_1')), 'ran on dev_tower');
  assert.equal(textOf(await registry.call('files.list', { path: 'C:/Users/ann/Downloads', device: 2 }, base(), 'call_2')), 'ran on dev_tower');
  assert.deepEqual(forwarded.map((call) => [call.deviceId, call.method, call.params.name, call.params.args]), [
    ['dev_tower', 'tools.call', 'files.read', { path: log }],
    ['dev_tower', 'tools.call', 'files.list', { path: 'C:/Users/ann/Downloads' }],
  ]);
  assert.deepEqual(summaries(), [`Read ${log} on Tower`, 'List C:/Users/ann/Downloads on Tower']);
});

test('B-080: on the PC that receives it, files.read, files.list and devices.send_file read an absolute path anywhere there', async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'wf-remote-read-'));
  try {
    const workspace = path.join(root, 'workspace');
    const outside = path.join(root, 'Downloads', 'note.txt');
    mkdirSync(workspace, { recursive: true });
    mkdirSync(path.dirname(outside), { recursive: true });
    writeFileSync(outside, 'from the notebook');
    const forwarded: Forwarded[] = [];
    const registry = new Registry({ services: () => services });
    const services = {
      tools: registry, paths: { workspace },
      db: { get: () => undefined, all: () => [] },
      // This is Tower: the call comes from Laptop.
      devices: { ...fakeDevices(forwarded), self: () => ({ ...DEVICES[1], self: true }), list: () => DEVICES.map((device) => ({ ...device, self: device.id === 'dev_tower' })) },
      secrets: { redact: (text: string) => text },
      org: { get: () => undefined }, host: {},
      log: { debug() {}, info() {}, warn() {}, error() {} },
    } as unknown as RuntimeServices;
    for (const tool of [...fileTools(), sendFile]) registry.register(tool);
    const call = (name: string, args: Record<string, unknown>) => runRemoteTool(services, { name, args, agentId: 'ag_1', runId: 'run_1' }, 'dev_self', new AbortController().signal);
    assert.equal(textOf(await call('files.read', { path: outside })), 'from the notebook', 'read, not refused – and outside the workspace');
    assert.equal(textOf(await call('files.list', { path: path.dirname(outside) })), 'file note.txt');
    const sent = await call('devices.send_file', { to: 1, path: outside }); // as a PC of any version asks for files.send
    assert.equal(sent.isError, undefined, textOf(sent));
    assert.deepEqual(forwarded.map((item) => [item.deviceId, item.method]), [['dev_self', 'files.put'], ['dev_self', 'files.put']], 'Umzug 21.11.: begin, then the piece');
    const begin = (forwarded[0].params as unknown as { begin: { name: string; folder: boolean; from: string; agentId: string } }).begin;
    assert.deepEqual([begin.name, begin.folder, begin.agentId], ['note.txt', false, 'ag_1']);
    const piece = forwarded[1].params as unknown as { dataBase64: string; last: boolean };
    assert.deepEqual([Buffer.from(piece.dataBase64, 'base64').toString(), piece.last], ['from the notebook', true]);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('agents.update sets the PC an agent works on (any agent); its next device call runs there', async () => {
  const h = setup();
  const forwarded: Forwarded[] = [];
  const services = h.services as RuntimeServices;
  services.devices = fakeDevices(forwarded);
  const registry = new Registry({ services: () => services });
  for (const tool of [...deviceDefs(), ...agentTools]) registry.register(tool);
  const update = registry.get('agents.update')!;

  assert.equal(update.describe!({ device: 2 }, ctxFor(h)).summary, 'Update agent Tom: works on Tower', 'the approval names the agent');
  const moved = await update.run({ device: 2 }, ctxFor(h));
  assert.deepEqual(moved.structured, { ok: true, agentId: 'ag_tom', worksOn: 'Tower' });
  assert.equal(h.org.require('ag_tom').deviceId, 'dev_tower');

  // As turn-attempt does: the agent's PC becomes ctx.deviceId of its calls.
  const ran = await registry.call('computer.windows', {}, ctxFor(h, { agent: h.org.require('ag_tom'), deviceId: h.org.require('ag_tom').deviceId }), 'call_1');
  assert.equal(textOf(ran), 'ran on dev_tower');

  const refused = await update.run({ device: 5 }, ctxFor(h));
  assert.equal(refused.isError, true);
  assert.match(textOf(refused), /Attic \(5\) was removed/);
  assert.equal(h.org.require('ag_tom').deviceId, 'dev_tower', 'unchanged after an error');

  const back = await update.run({ device: 1 }, ctxFor(h));
  assert.deepEqual(back.structured, { ok: true, agentId: 'ag_tom', worksOn: 'Laptop' });
  assert.equal(h.org.require('ag_tom').deviceId, undefined, 'this PC is the default (no deviceId)');

  h.org.add(agent('ag_ann', 'Ann'));
  const other = await update.run({ agent: 'ag_ann', device: 2 }, ctxFor(h));
  assert.equal(other.isError, undefined, textOf(other));
  assert.equal(h.org.require('ag_ann').deviceId, 'dev_tower', 'any agent may move another');
});
