// The tools settings.open and settings.change (runtime/settings/pages-tool.ts) with the real registry, RPC server, settings and
// security: an agent reads and changes in Trust AI mode what a person changes on the Settings pages; Secure mode asks the person
// as for settings.update; the person's own steps stay theirs in every mode; a phone keeps its own values and is asked for
// them; a linked PC's and another company's agent are guests; a raw secret is refused and never journaled.
// Owns: these assertions only. Never: a real phone, another PC, the person's settings.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { agent } from '../chat/harness.ts';
import { TestClient, rpcFixture, settle } from '../rpc/s1-helpers.ts';
import { createHandlerTable } from '../../../src/runtime/rpc/handlers/index.ts';
import { Registry } from '../../../src/runtime/tools/registry.ts';
import { Security } from '../../../src/runtime/security/service.ts';
import { guestRunId } from '../../../src/runtime/tools/guest.ts';
import { localAgentTurn, type ToolContext, type ToolOutput } from '../../../src/runtime/tools/types.ts';
import { runRemoteTool } from '../../../src/runtime/devices/tools.ts';
import { runCompanyTool } from '../../../src/runtime/tools/builtin/companies.ts';
import { askScreen } from '../../../src/runtime/settings/screens.ts';
import { settingsTools } from '../../../src/runtime/settings/pages-tool.ts';
import { SECTIONS } from '../../../src/runtime/settings/schema.ts';
import { PAGE_INFO, SETTINGS_PAGES } from '../../../src/shared/model/settings-pages.ts';
import { securityDefaults } from '../../../src/shared/model/security-settings.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { ModeInfo } from '../../../src/shared/model/knowledge.ts';
import type { ScreenValues } from '../../../src/shared/model/screen-settings.ts';
import type { ClientScope, RpcEvent } from '../../../src/shared/api/protocol.ts';

const GENERAL = { key: 'general', name: 'General', description: '', skills: [], tools: ['*'], category: 'chat', instructions: '' } as unknown as ModeInfo;
const DEVICES = [
  { id: 'dev_desk', n: 1, name: 'Desk', kind: 'pc', status: 'online', self: true },
  { id: 'dev_note', n: 2, name: 'Notebook', kind: 'pc', status: 'online' },
  { id: 'dev_pixel', n: 3, name: 'Pixel', kind: 'phone', status: 'online' },
  { id: 'dev_old', n: 4, name: 'Old phone', kind: 'phone', status: 'revoked', revokedAt: 1 },
];
const textOf = (output: ToolOutput) => output.content.map((part) => (part.type === 'text' ? part.text : '')).join('\n');

function rig(t: TestContext, mode: 'trust' | 'secure' = 'trust') {
  const h = rpcFixture({ table: createHandlerTable() });
  t.after(() => h.cleanup());
  const services = h.services as RuntimeServices;
  const forwarded: Array<{ deviceId: string; method: string; params: unknown }> = [];
  services.settings.update({ profile: { name: 'Mia' }, security: securityDefaults(mode) } as never);
  Object.assign(services, {
    security: new Security({ services: () => services, waitMs: 20 }),
    modes: { get: () => GENERAL },
    secrets: { redact: (text: string) => text },
    devices: {
      self: () => DEVICES[0], list: () => DEVICES,
      online: () => true,
      call: async (deviceId: string, method: string, params: unknown) => { forwarded.push({ deviceId, method, params }); return { content: [{ type: 'text', text: 'there' }] }; },
    },
  });
  const tom = h.org.add(agent('ag_tom', 'Tom'));
  const registry = new Registry({ services: () => services });
  services.tools = registry;
  for (const tool of settingsTools(h.server)) registry.register(tool);
  services.runs.start({ id: 'run_1', agentId: 'ag_tom', trigger: 'message' });
  let calls = 0;
  const call = (name: string, args: Record<string, unknown>): Promise<ToolOutput> => registry.call(name, args, {
    ...localAgentTurn(services, tom, 'run_1'), mode: 'general', signal: new AbortController().signal, status: () => {},
  } as Omit<ToolContext, 'services'>, `c${++calls}`);
  const journal = (runId = 'run_1') => JSON.stringify(services.runs.items(runId));
  return { ...h, services, registry, call, journal, forwarded };
}

/** An open page of a device: it answers the screen.ask it receives as ui/lib/screen-settings.ts does, from `values`. */
function screen(h: ReturnType<typeof rig>, scope: ClientScope, values: ScreenValues, problems?: string[]) {
  const client = new TestClient(h.server, scope);
  void client.call('events.subscribe', { topics: ['system'] });
  client.raw.onFrame(async (frame) => {
    const { event, data } = frame as RpcEvent & { data: { requestId: number } };
    if (event !== 'screen.ask') return;
    const { mine, set } = await client.call<{ mine: boolean; set: ScreenValues | null }>('screen.take', { requestId: data.requestId });
    if (!mine) return;
    if (!problems) Object.assign(values, set ?? {});
    await client.call('screen.answer', { requestId: data.requestId, values, ...(problems ? { problems } : {}) });
  });
  return values;
}

test('settings.open lists the pages and opens each one with its file, every key and every command', async (t) => {
  const h = rig(t);
  screen(h, { kind: 'owner', person: true, desktop: true } as ClientScope, { textPx: 14, labelPx: 13 });
  const list = textOf(await h.call('settings.open', {}));
  for (const page of SETTINGS_PAGES) assert.match(list, new RegExp(`^${page} – `, 'm'));
  assert.ok(list.includes(path.join(h.paths.data, 'settings.json')) && list.includes(path.join(h.paths.workspace, 'skills')));
  const pages = new Map<string, string>();
  for (const page of SETTINGS_PAGES) {
    const output = await h.call('settings.open', { page });
    assert.ok(!output.isError, `${page}: ${textOf(output)}`);
    pages.set(page, textOf(output));
    for (const method of PAGE_INFO[page].methods) if (method !== 'screen.settings') assert.ok(textOf(output).includes(`\n${method}(`), `${page} shows ${method}`);
  }
  const all = [...pages.values()].join('\n');
  for (const section of SECTIONS) for (const def of section.keys) assert.ok(all.includes(`\n${section.key}.${def.key}${def.keys ? ':' : ' ='}`), `${section.key}.${def.key} is shown`);
  assert.match(pages.get('preferences')!, /^profile\.name = "Mia" – .+/m);
  assert.match(pages.get('general')!, /Kept by Autark's window on Desk for itself:\nscreen\.textPx = 14 – /);
  assert.match(pages.get('security')!, /security\.answer\(.*\[the person's own step in every mode\]/);
  assert.match(pages.get('secrets')!, /secrets\.save\(.*\[with the tool secrets\.save\]/);
});

test('Trust AI: an agent changes keys of several pages in one call; null is the default; the answer is what holds now', async (t) => {
  const h = rig(t);
  const output = await h.call('settings.change', { set: { 'preferences.theme': 'dark', 'profile.name': 'Mia K.', 'preferences.keepPcAwake': false, 'calls.audioPortNumber': null } });
  assert.ok(!output.isError, textOf(output));
  const now = h.services.settings.get();
  assert.deepEqual([now.preferences.theme, now.profile.name, now.preferences.keepPcAwake], ['dark', 'Mia K.', false]);
  assert.match(textOf(output), /^preferences\.theme = "dark"$/m);
  assert.match(textOf(output), /^calls\.audioPortNumber = .+ \(the default\)$/m);
});

for (const key of ['deviceUse', 'companyNote'] as const) {
  test(`only Trust AI agents can see or change profile.${key}, even with setup allowed in Secure`, async (t) => {
    const h = rig(t);
    const note = 'Office PC: shared\nPhone: mine';
    const save = await h.call('settings.change', { set: { [`profile.${key}`]: note } });
    assert.ok(!save.isError, textOf(save));
    assert.equal(h.services.settings.get().profile[key], note);
    assert.match(textOf(await h.call('settings.open', { page: 'security' })), /Office PC: shared/);
    h.services.settings.update({ security: { ...securityDefaults('secure'), setup: 'yes' } });
    const read = await h.call('settings.open', { page: 'security' });
    assert.ok(!read.isError, textOf(read));
    assert.doesNotMatch(textOf(read), /Office PC: shared/);
    const blocked = await h.call('settings.change', { set: { [`profile.${key}`]: 'Personal' } });
    assert.ok(blocked.isError);
    assert.match(textOf(blocked), /Only Trust AI agents/);
    const tom = new TestClient(h.server, { kind: 'owner', agentId: 'ag_tom' });
    await assert.rejects(tom.call('settings.update', { profile: null }), /Only Trust AI agents/);
    const updated = await tom.call('settings.update', { profile: { notes: 'short' } });
    assert.doesNotMatch(JSON.stringify(updated), /Office PC: shared/);
    assert.equal(h.services.settings.get().profile[key], note, 'Secure leaves the stored text alone');
  });
}

test('a wrong key or value changes nothing and says what is wrong', async (t) => {
  const h = rig(t);
  const before = JSON.stringify(h.services.settings.get());
  for (const [set, why] of [
    [{ 'preferences.nope': 1 }, /There is no setting "preferences\.nope"/], [{ preferences: { theme: 'dark' } }, /There is no setting "preferences"/],
    [{ 'providers.__proto__.x': 1 }, /There is no setting/], [{ 'screen.textPx': 99 }, /10.*24/], [{ 'screen.phoneAudio': null }, /has no default/],
    [{ 'preferences.theme': 'pink', 'profile.name': 'X' }, /theme/],
  ] as Array<[Record<string, unknown>, RegExp]>) {
    const output = await h.call('settings.change', { set });
    assert.ok(output.isError, JSON.stringify(set));
    assert.match(textOf(output), why);
  }
  assert.ok((await h.call('settings.change', {})).isError);
  assert.ok((await h.call('settings.change', { set: { 'profile.name': 'X' }, call: { method: 'devices.list' } })).isError);
  assert.match(textOf(await h.call('settings.change', { call: { method: 'runs.list' } })), /No Settings page has the command "runs\.list"/);
  assert.match(textOf(await h.call('settings.change', { call: { method: 'system.info' } })), /No Settings page has the command "system\.info"/);
  assert.equal(JSON.stringify(h.services.settings.get()), before);
});

test('a command of a page runs as the agent', async (t) => {
  const h = rig(t);
  const output = await h.call('settings.change', { call: { method: 'security.requests', params: {} } });
  assert.ok(!output.isError, textOf(output));
  assert.match(textOf(output), /^security\.requests: /);
  assert.match(textOf(await h.call('settings.change', { call: { method: 'devices.list' } })), /runs with the tool devices\.list/);
});

test('Secure mode asks the person for a change of the PC and of a screen; reading stays open; nothing changed meanwhile', async (t) => {
  const h = rig(t, 'secure');
  const pixel = screen(h, { kind: 'device', deviceId: 'dev_pixel' }, { textPx: 14 });
  const read = await h.call('settings.open', { page: 'general', screen: 3 });
  assert.ok(!read.isError, textOf(read));
  assert.equal(h.services.security!.requests().length, 0);
  const pc = await h.call('settings.change', { set: { 'profile.name': 'Eve' } });
  const phone = await h.call('settings.change', { set: { 'screen.textPx': 20 }, screen: 3 });
  assert.ok(pc.isError && phone.isError);
  assert.ok(h.services.security!.requests().length > 0, 'the person is asked');
  assert.deepEqual([h.services.settings.get().profile.name, pixel.textPx], ['Mia', 14]);
});

test('the security section and the person\'s own commands are refused in every mode', async (t) => {
  for (const mode of ['trust', 'secure'] as const) {
    const h = rig(t, mode);
    const section = await h.call('settings.change', { set: { 'security.mode': mode === 'trust' ? 'secure' : 'trust' } });
    assert.ok(section.isError, textOf(section));
    const answer = await h.call('settings.change', { call: { method: 'security.answer', params: { id: 'apr_1', answer: 'once' } } });
    assert.ok(answer.isError, textOf(answer));
    assert.doesNotMatch(textOf(answer), /Invalid|not found/i, 'refused by the guard, not by the params');
    assert.equal(h.services.settings.get().security!.mode, mode);
  }
});

test('a phone\'s own values are read and changed there, and only by the phone that is asked', async (t) => {
  const h = rig(t);
  const pixel = screen(h, { kind: 'device', deviceId: 'dev_pixel' }, { textPx: 14, labelPx: 15 });
  const other = screen(h, { kind: 'device', deviceId: 'dev_other' }, { textPx: 11 });
  const window = screen(h, { kind: 'owner', person: true, desktop: true } as ClientScope, { textPx: 12 });
  const read = textOf(await h.call('settings.open', { screen: 3 }));
  assert.match(read, /Kept by Pixel for itself:\nscreen\.textPx = 14/);
  assert.match(read, /screen\.phoneAudio = not there \(only in Autark's Android app\)/);
  const changed = await h.call('settings.change', { screen: 3, set: { 'screen.textPx': 18, 'screen.labelPx': null } });
  assert.equal(textOf(changed), 'On Pixel:\nscreen.textPx = 18\nscreen.labelPx = 13 (the default)');
  assert.deepEqual([pixel.textPx, other.textPx, window.textPx], [18, 11, 12]);
  await h.call('settings.change', { set: { 'screen.textPx': 16 } });
  assert.deepEqual([pixel.textPx, window.textPx], [18, 16], 'without screen: this PC\'s window');
  assert.match(textOf(await h.call('settings.change', { screen: 3, set: { 'profile.name': 'X' } })), /keeps only screen\.textPx/);
});

test('a screen that cannot do it says why; a part that was saved is named', async (t) => {
  const h = rig(t);
  screen(h, { kind: 'device', deviceId: 'dev_pixel' }, { textPx: 14 }, ['phoneAudio: only Autark\'s Android app has it.']);
  const output = await h.call('settings.change', { screen: 3, set: { 'profile.name': 'Mia L.', 'screen.phoneAudio': true } });
  assert.ok(output.isError);
  assert.match(textOf(output), /^profile\.name = "Mia L\."$/m);
  assert.match(textOf(output), /only Autark's Android app has it/);
});

test('a device that cannot be reached, is removed, unknown or another PC gets a clear answer', async (t) => {
  const h = rig(t);
  await assert.rejects(askScreen(h.services, { device: 'dev_pixel', name: 'Pixel', set: null }, undefined, 10), /Pixel did not answer, so nothing was read or changed there: Autark is not open on it/);
  for (const n of [4, 9]) assert.match(textOf(await h.call('settings.open', { screen: n })), new RegExp(`No device has the number ${n}\\. Phones and browsers here: 3 Pixel\\.`));
  assert.match(textOf(await h.call('settings.open', { screen: 2 })), /2 Notebook is another PC.*device, without screen/);
  assert.match(textOf(await h.call('settings.open', { device: 3 })), /take its number as screen/);
});

test('another PC: the call goes there by its number, and that PC runs a linked PC\'s call on its own settings', async (t) => {
  const h = rig(t);
  await h.call('settings.change', { device: 2, set: { 'preferences.keepPcAwake': false } });
  assert.deepEqual(h.forwarded.map((one) => [one.deviceId, one.method, (one.params as { name: string }).name, (one.params as { args: unknown }).args]), [['dev_note', 'tools.call', 'settings.change', { set: { 'preferences.keepPcAwake': false } }]]);
  assert.notEqual(h.services.settings.get().preferences.keepPcAwake, false, 'not changed here');
  const there = await runRemoteTool(h.services, { name: 'settings.change', args: { set: { 'preferences.keepPcAwake': false } }, agentId: 'ag_far', agentName: 'Lena', runId: 'run_far', callId: 'c1', mode: 'general' } as never, 'dev_note', new AbortController().signal);
  assert.match(textOf(there), /preferences\.keepPcAwake = false/);
  assert.equal(h.services.settings.get().preferences.keepPcAwake, false);
});

test('an agent of a linked PC or another company is never taken for this company\'s own, even with its id', async (t) => {
  const h = rig(t);
  const scopes: ClientScope[] = [];
  const through = h.server.call.bind(h.server);
  h.server.call = (method, params, scope, signal) => { scopes.push(scope); return through(method, params, scope, signal); };
  const guest = { name: 'settings.change', args: { call: { method: 'profiles.save', params: {} } }, agentId: 'ag_tom', agentName: 'Tom', runId: 'run_far', callId: 'c1', mode: 'general' };
  await assert.rejects(runRemoteTool(h.services, guest as never, 'dev_note', new AbortController().signal));
  await assert.rejects(runCompanyTool(h.services, { ...guest, from: 'Side Shop' } as never, new AbortController().signal));
  await h.call('settings.change', { call: { method: 'security.requests' } });
  assert.deepEqual(scopes.map((scope) => (scope.kind === 'owner' ? scope.guest : 'other')), [true, true, undefined]);
  // review of PR 838, finding 1: Trust AI opens the person's Secure-mode steps to this company's own agents only
  // (remote.decide itself now runs with devices.decide, pages-tool.ts OTHER_TOOL; remote.confirm is the same kind of step)
  const decide = { method: 'remote.confirm', params: {} };
  for (const call of [decide, { method: 'system.restore', params: { path: path.resolve('no-such-backup-838.zip') } }, { method: 'remote.invite', params: { role: 'own' } }]) { // remote.invite: 2.1.87, a join code
    const far = { ...guest, args: { call }, callId: `c_${call.method}` }; // a call id of its own: a repeated one gets the earlier answer
    await assert.rejects(runRemoteTool(h.services, far as never, 'dev_note', new AbortController().signal), /own step/, `${call.method} from a linked PC`);
    await assert.rejects(runCompanyTool(h.services, { ...far, from: 'Side Shop' } as never, new AbortController().signal), /own step/, `${call.method} from another company`);
  }
  const own = await h.call('settings.change', { call: decide }).then(textOf, (error: Error) => error.message);
  assert.doesNotMatch(own, /own step/, 'this company\'s own agent passes the guard in Trust AI (the request itself is unknown)');
  // 2.1.82 review: a join is answered with the tools that check the code, never through settings.change
  for (const [method, tool] of [['remote.decide', 'devices.decide'], ['remote.connect', 'devices.connect'], ['remote.state', 'devices.requests'], ['devices.revoke', 'devices.remove'], ['spaces.save', 'spaces.save']]) {
    const named = await h.call('settings.change', { call: { method, params: method === 'remote.decide' ? { id: 'req_none', accept: true } : method === 'devices.revoke' ? { id: 'dev_tower' } : method === 'spaces.save' ? { name: 'Garden' } : {} } }).then(textOf, (error: Error) => error.message);
    assert.ok(named.includes(`${method} runs with the tool ${tool}, not here`), named);
  }
});

test('a raw secret is refused, names the tool for it and is in no journal', async (t) => {
  const h = rig(t);
  const raw = 'hunter2-not-a-handle';
  for (const args of [
    { call: { method: 'accounts.add', params: { provider: 'openai', apiKey: raw } } }, { call: { method: 'secrets.save', params: { kind: 'password', value: raw } } },
    { call: { method: 'apps.add', params: { name: 'X', env: { X_TOKEN: raw } } } },
    { call: { method: 'apps.add', params: { name: 'Y', env: { STRIPE_KEY: raw } } } }, { set: { 'providers.mine': { key: raw } } }, { set: { 'providers.mine.key': raw } },
  ]) {
    const output = await h.call('settings.change', args);
    assert.ok(output.isError, JSON.stringify(args));
    assert.match(textOf(output), /secrets\.save/);
    assert.ok(!textOf(output).includes(raw));
  }
  await assert.rejects(runRemoteTool(h.services, { name: 'settings.change', args: { set: { 'providers.mine.key': raw } }, agentId: 'ag_far', agentName: 'Lena', runId: 'run_s', callId: 'c1', mode: 'general' } as never, 'dev_note', new AbortController().signal), (error: Error) => !error.message.includes(raw));
  await settle();
  assert.ok(!h.journal().includes(raw) && !h.journal(guestRunId({ runId: 'run_s' }, { kind: 'pc', id: 'dev_note' } as never)).includes(raw));
  await h.call('settings.change', { set: { 'profile.name': 'Mia Z.' } });
  const asked = JSON.stringify(h.services.runs.items('run_1').filter((item) => item.kind === 'tool_call').at(-1));
  assert.match(asked, /Change profile\.name/);
  assert.ok(!asked.includes('Mia Z.'), 'the journaled call names the key, not the value');
});
