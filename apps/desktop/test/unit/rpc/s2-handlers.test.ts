// R3-S2 handler modules (providers, security, devices, app) against fake services/extras.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HandlerTable, allowedScope, secureScope } from '../../../src/runtime/rpc/table.ts';
import type { HandlerContext } from '../../../src/runtime/rpc/table.ts';
import { register as registerProviders } from '../../../src/runtime/rpc/handlers/providers.ts';
import { register as registerSecurity } from '../../../src/runtime/rpc/handlers/security.ts';
import { register as registerDevices } from '../../../src/runtime/rpc/handlers/devices.ts';
import { register as registerApp } from '../../../src/runtime/rpc/handlers/app.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { RpcExtras } from '../../../src/runtime/rpc/extras.ts';
import type { ClientScope } from '../../../src/shared/api/protocol.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { memoryDb } from '../devices/fakes.ts';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { tempDir } from '../store/helpers.ts';
import { pendingAsk } from '../../../src/runtime/agents/model-ask.ts';
import { noteInjectedInput, useInjectedFile } from '../../../src/runtime/computer/injected.ts';

const OWNER: ClientScope = { kind: 'owner', person: true }; // FX1: the person
const PHONE: ClientScope = { kind: 'device', deviceId: 'dev_phone0000001' };
const BROWSER: ClientScope = { kind: 'device', deviceId: 'dev_browser00001' };
/** DEV2 tiers: a full-access phone with the opt-in 'permissions' capability, on a secure transport or plain LAN http. */
const FULL_SECURE: ClientScope = { kind: 'device', deviceId: 'dev_full00000001', secure: true };
const FULL_LAN: ClientScope = { ...FULL_SECURE, secure: false };

type Calls = Array<[string, ...unknown[]]>;

function setup() {
  const calls: Calls = [];
  const record = (name: string, result?: unknown) => (...args: unknown[]) => { calls.push([name, ...args]); return result; };
  const recordAsync = (name: string, result?: unknown) => async (...args: unknown[]) => { calls.push([name, ...args]); return result; };
  const db = memoryDb();
  const data = tempDir('wf-s2-');
  const agent: { id: string; name: string; mode: string; modelPolicy?: Record<string, unknown> } = { id: 'ag_01jab3k9z7mx2c4q', name: 'Manager', mode: 'manager' };
  const profile = { name: 'Alex', company: 'Studio' };
  const gate: { usable: boolean; runs: Array<{ agentId: string; runId: string; split?: unknown }> } = { usable: true, runs: [] };
  const services = {
    db,
    paths: { data: data.dir },
    host: { app: { dataDir: data.dir, companies: { first: data.dir, dir: data.dir } } },
    clock: { now: () => 1_000 },
    settings: { get: () => ({ profile }) },
    accounts: {
      list: record('accounts.list', []),
      detect: recordAsync('accounts.detect', { clis: [] }),
      add: recordAsync('accounts.add', { id: 'acc_1' }),
      update: record('accounts.update', { id: 'acc_1' }),
      login: recordAsync('accounts.login', { started: true }),
      logout: recordAsync('accounts.logout'),
      remove: recordAsync('accounts.remove'),
      install: recordAsync('accounts.install'),
      useReset: recordAsync('accounts.useReset', 'reset'),
      test: recordAsync('accounts.test', { models: ['gpt-6'] }),
      usage: recordAsync('accounts.usage', []),
    },
    catalog: {
      list: record('catalog.list', [{ id: 'codex:gpt-6.1-sol' }]),
      get: (id: string) => (id === 'claude:claude-opus-5-5' ? { id, efforts: ['low', 'high', 'max'] } : undefined),
    },
    org: { get: (id: string) => (id === agent.id ? agent : undefined) },
    // one "too small" answer of the agent and one plain failure (models.setPolicy `failed`)
    chats: { message: (id: string) => ({
      msg_small: { id, authorId: agent.id, state: 'failed', meta: { modelContextRejected: 'ollama:gemma3:1b' } },
      msg_plain: { id, authorId: agent.id, state: 'failed', meta: {} },
    } as Record<string, unknown>)[id] },
    dispatcher: { activity: () => gate.runs, accountsUsable: () => gate.usable },
    wakes: { wake: record('wakes.wake'), cancelKey: record('wakes.cancelKey', true) },
    log: { info: record('log.info') },
    modes: { get: (key: string) => ({ key }) },
    router: { route: recordAsync('router.route', { modelId: 'codex:gpt-6.1-sol' }) },
    secrets: {
      list: () => [{ id: 'sec_1', label: 'Visa', kind: 'card', hint: '4242', createdAt: 1, value: 'LEAK', cipher: 'LEAK' }],
      save: async (input: Record<string, unknown>) => { calls.push(['secrets.save', input]); return { id: 'sec_2', label: input.label, kind: input.kind, createdAt: 2, value: input.value }; },
      remove: record('secrets.remove'),
    },
    devices: { list: () => deviceRows },
  } as unknown as RuntimeServices;
  const deviceRows: Array<Record<string, unknown>> = [{ id: 'dev_phone0000001', kind: 'phone' }, { id: 'dev_laptop000001', kind: 'pc' }];
  const askedRows: Array<Record<string, unknown>> = []; // out already, and a person is asked about them
  const companyKeys = new Map<string, string>(); // devices that are in the company by a key
  const extras = {
    catalogRefresh: recordAsync('extras.catalogRefresh', { models: 42, fetchedAt: 5 }),
    policies: { set: record('policies.set') },
    mesh: { rename: record('mesh.rename', { id: 'dev_laptop000001' }), revoke: record('mesh.revoke'), asked: () => askedRows },
    company: { keyOf: (deviceId: string) => companyKeys.get(deviceId), remove: record('company.remove'), removeSelf: recordAsync('company.removeSelf'), keep: record('company.keep'), setCommOnly: record('company.setCommOnly'), give: record('company.give'), giveBack: record('company.giveBack'), given: record('company.given', {}) },
    pwa: {
      state: recordAsync('pwa.state', { enabled: true }),
      enable: recordAsync('pwa.enable', { enabled: true }),
      revoke: recordAsync('pwa.revoke'),
      pushSubscribe: record('pwa.pushSubscribe'),
      pushConfig: recordAsync('pwa.pushConfig', { pushReady: true, vapidPublicKey: 'BKey', subscribed: false }),
      pushUnsubscribe: record('pwa.pushUnsubscribe', 1),
    },
    computer: { preview: recordAsync('computer.preview', { dataUrl: 'data:', width: 1, height: 1, at: 0 }) },
    feedback: { status: () => ({ sending: true, receiving: false }) },
    onboarding: { reset: record('onboarding.reset'), start: record('onboarding.start', { conversationId: 'cv_1' }), waiting: record('onboarding.waiting', { pcs: ['Office'] }), startWithout: record('onboarding.startWithout', { conversationId: 'cv_1' }) },
    voice: { transcribe: recordAsync('voice.transcribe', { text: 'hallo' }) },
  } as unknown as RpcExtras;

  const table = new HandlerTable();
  registerProviders(table);
  registerSecurity(table);
  registerDevices(table);
  registerApp(table);

  /** Dispatches like the RPC server: scope check, then the handler. */
  async function call(method: string, params?: unknown, scope: ClientScope = OWNER): Promise<any> {
    const entry = table.get(method);
    if (!entry) throw new WorkforceError('not_found', `Unknown method ${method}`);
    if (!allowedScope(entry.rule, scope)) throw new WorkforceError('forbidden', 'Not allowed');
    const ctx: HandlerContext = { scope, services, extras, topics: new Set(), signal: new AbortController().signal, secure: secureScope(scope) };
    return entry.handler(params as never, ctx);
  }
  const named = (name: string) => calls.filter((entry) => entry[0] === name);
  return { table, call, calls, named, db, services, data: data.dir, agent, profile, gate, companyKeys, deviceRows, askedRows };
}

async function rejectsCode(promise: Promise<unknown>, code: string): Promise<void> {
  await assert.rejects(promise, (error: unknown) => error instanceof WorkforceError && error.code === code);
}

test('all S2 methods are registered once with the specified scopes', () => {
  const { table } = setup();
  const expected = [
    'accounts.list', 'accounts.detect', 'accounts.add', 'accounts.update', 'accounts.login', 'accounts.logout', 'accounts.remove', 'accounts.install',
    'accounts.loginCode', // B-091: the Claude page's code from the phone (handler: rpc/phone-access.test.ts)
    'accounts.loginReturn', 'accounts.pendingLogin', // 2.1.110: the page's own answer from the phone app (same test)
    'accounts.cancelLogin', // 3.1.93: the X on the sheet (same test)
    'accounts.useFound', 'accounts.declineFound', // 17.11.2026: the person's "Use" / "Not here" for a found plan login (accounts/consent.test.ts)
    'accounts.planPc', // 2.1.164: the person's word whether a PC is theirs (accounts/plan-offers.test.ts)
    'usage.list', 'models.list', 'models.setPolicy', 'routing.preview',
    'models.runnable', // 3.4.60: what the router could run now, for the "too small" card (routing/runnable-now.test.ts)
    'accounts.useReset', 'accounts.test', // B-044 (owner)
    'accounts.try', // B-051 (owner): one tiny real turn on one account (handler: accounts/try-rpc.test.ts)
    'accounts.running', // 06.12.2026: running turns per account on Settings › Models (accounts/account-view.test.ts)
    'models.uses', 'models.setUse', // what each use resolves to now (models/uses.test.ts) – the owner and the secure phone, like accounts.*
    'secrets.list', 'secrets.save', 'secrets.delete', 'secrets.capture',
    'secrets.fromMessage', // 16.11.2026: a key or a marked piece of a message into the catalog (secrets/text-capture.test.ts)
    'secrets.groups', 'secrets.saveGroup', 'secrets.deleteGroup', // X05
    'secrets.folder', // B-044 (SECRETS): the metadata files' state
    'secrets.import', // 29.10.2026: a password export into the catalog
    'secrets.export', // B-075 (owner 04.11.2026): the chosen entries into one CSV file
    'secrets.browserSources', 'secrets.browserImport', // 15.12.2026: browser login stores found on this PC, counted read-only, and their import, Trust AI mode only (secrets/browser-import.test.ts)
    'secrets.fillChoices', 'secrets.fillLogin', // B-078 (D20): Fill login in this PC's own browser (owner)
    'secrets.inputLog', // 06.12.2026: an input recording's log (phone/input-tools.test.ts)
    'spend.list', // 28.12.2026: what agents bought, on Settings > Models (spend/list.test.ts)
    'devices.list', 'devices.rename', 'devices.revoke', 'devices.keep', 'devices.elsewhere', 'devices.commOnly', 'devices.setSecurity', 'devices.give', 'devices.giveBack', 'devices.given', 'devices.bye', 'devices.wake', 'devices.waiting', 'folders.list', 'folders.settle', 'folders.end', // 2.1.83: a member's PC's mode; P5: communication only; 19.11.2026: the goodbye (main) and the start of a closed Autark
    'pwa.state', 'pwa.enable', 'pwa.pushSubscribe', 'pwa.pushConfig', 'pwa.pushUnsubscribe', 'computer.preview',
    'computer.activity', 'computer.stop', 'computer.resume',
    'computer.agentInput', // 5.1.2: whose input a window got (ui/lib/at-device.ts)
    'theme.get', 'voice.transcribe', 'voice.retranscribe', // B-082: Transcribe again on a sent recording
    'voice.best', // 2.1.114: the hearing model's words for a take in a text field
    'voice.hearWake', // "Hey Autark" on this PC: one take read by the local model (main/float-hey.ts)
    'onboarding.reset', 'onboarding.start', // B-044 first run
    'onboarding.waiting', 'onboarding.startWithout', // a joined PC whose agents have not come yet
    'voice.localModels', 'voice.pullLocal', // B-047 D14 local speech
  ];
  assert.deepEqual(table.methods(), [...expected].sort());
  // Einfach-Runde 2 (one statement per method): every paired phone calls all of these; the rest is `secure` – plans, keys
  // and sign-ins, secrets and spend, devices, the voice download, and what was the owner's alone (B-078, B-084).
  const PLAIN = new Set(['pwa.pushSubscribe', 'pwa.pushConfig', 'pwa.pushUnsubscribe', 'usage.list', 'models.list', 'models.runnable', 'models.setPolicy',
    'routing.preview', 'computer.activity', 'computer.agentInput', 'computer.stop', 'computer.resume', 'voice.transcribe',
    'voice.retranscribe', 'voice.best', 'voice.localModels']);
  for (const method of expected) {
    const want = method === 'theme.get' ? { person: 'member' } : method === 'devices.list' || method === 'devices.revoke' ? { secure: true, person: 'member', personSecure: true } : PLAIN.has(method) ? {} : method === 'spend.list' ? { secure: true, person: 'ceo', personSecure: true } : { secure: true }; // theme.get: also an employee's device
    assert.deepEqual(table.get(method)!.rule, want, method);
  }
});

test('computer.agentInput: an input at the time of an agent\'s step is the agent\'s, one well before or after it the person\'s', async () => {
  const { call, data } = setup(); // its clock stands at 1,000
  useInjectedFile(path.join(data, 'injected.json'));
  const agents = async (at: number) => (await call('computer.agentInput', { at })).agent;
  assert.equal(await agents(1_000), false, 'no agent used the mouse');
  noteInjectedInput(-9_000, -6_000);
  assert.equal(await agents(-7_000), true);
  assert.equal(await agents(-4_500), true, 'its last move may arrive a little later');
  assert.equal(await agents(1_000), false);
  assert.equal(await agents(-12_000), false);
  await rejectsCode(call('computer.agentInput', { at: 'now' }), 'bad_request');
  useInjectedFile(path.join(data, 'none.json'));
});

test('spend.list: the company money is for the owner and a CEO over a secure transport, not for an employee', () => {
  const { table } = setup();
  const rule = table.get('spend.list')!.rule;
  const person = (role: 'member' | 'ceo'): ClientScope => ({ kind: 'person', personId: 'per_1', deviceId: 'dev_person000001', secure: true, role });
  assert.equal(allowedScope(rule, OWNER), true);
  assert.equal(allowedScope(rule, person('ceo')), true);
  assert.equal(allowedScope(rule, person('member')), false);
  assert.equal(allowedScope(rule, { ...person('ceo'), secure: false } as ClientScope), false);
  assert.equal(allowedScope(rule, FULL_LAN), false);
  assert.equal(allowedScope(rule, PHONE), false);
});

test('a phone on plain LAN http reaches the plain methods; secrets and accounts need a secure transport', async () => {
  const { call, data } = setup();
  await rejectsCode(call('secrets.list', undefined, PHONE), 'forbidden');
  await rejectsCode(call('accounts.list', undefined, PHONE), 'forbidden');
  assert.ok(await call('usage.list', {}, PHONE));
  assert.deepEqual(await call('theme.get', undefined, BROWSER), { css: '' }, 'no theme.css yet');
  writeFileSync(path.join(data, 'theme.css'), ':root { --accent: teal; }');
  assert.deepEqual(await call('theme.get', undefined, PHONE), { css: ':root { --accent: teal; }' }, 'every device reads the look');
  const employee: ClientScope = { kind: 'person', personId: 'per_anna000000', deviceId: 'dev_anna00000001', tokenId: 'tok_1' };
  assert.deepEqual(await call('theme.get', undefined, employee), { css: ':root { --accent: teal; }' }, "an employee's device too");
});

test('secrets never leave the runtime: list/save return metadata only', async () => {
  const { call, named } = setup();
  const list = await call('secrets.list');
  assert.deepEqual(list, [{ id: 'sec_1', label: 'Visa', kind: 'card', hint: '4242', createdAt: 1 }]);
  const saved = await call('secrets.save', { label: 'YouTube', kind: 'password', value: 'hunter2', route: 'logins', tags: ['for the web at youtube.com'] });
  assert.equal(saved.value, undefined);
  assert.equal(JSON.stringify(saved).includes('hunter2'), false);
  assert.equal((named('secrets.save')[0][1] as { value: string }).value, 'hunter2');
  await rejectsCode(call('secrets.save', { label: 'x', kind: 'diary' }), 'bad_request');
  await rejectsCode(call('secrets.save', { label: 'x', kind: 'note', domains: ['youtube.com'] }), 'bad_request'); // owner 29.10.2026: nobody can restrict a secret to sites
  await rejectsCode(call('secrets.save', { label: 'x', kind: 'note', agents: ['ag_1'] }), 'bad_request'); // every secret is for every agent
  assert.deepEqual(await call('secrets.delete', { id: 'sec_1' }), { ok: true });
});

test('accounts: add hands the API key to the service; update/install validate', async () => {
  const { call, named } = setup();
  await call('accounts.add', { provider: 'openai', label: 'Work', apiKey: 'sk-test', baseUrl: 'https://api.example.com/v1' });
  assert.deepEqual(named('accounts.add')[0][1], { provider: 'openai', label: 'Work', apiKey: 'sk-test', baseUrl: 'https://api.example.com/v1' });
  await rejectsCode(call('accounts.add', { provider: 'myspace' }), 'bad_request');
  await rejectsCode(call('accounts.add', { provider: 'compatible', baseUrl: 'file:///etc/passwd' }), 'bad_request');
  await call('accounts.update', { id: 'acc_1', priority: 2, enabled: false });
  assert.deepEqual(named('accounts.update')[0], ['accounts.update', 'acc_1', { priority: 2, enabled: false }]);
  await rejectsCode(call('accounts.install', { provider: 'openai' }), 'bad_request');
  assert.deepEqual(await call('accounts.install', { provider: 'codex' }), { ok: true });
  assert.deepEqual(await call('accounts.logout', { id: 'acc_1' }), { ok: true });
  await call('usage.list', { refresh: true });
  assert.deepEqual(named('accounts.usage')[0], ['accounts.usage', true]);
  await rejectsCode(call('accounts.install', { provider: 'opencode' }), 'bad_request');
  await rejectsCode(call('accounts.add', { provider: 'opencode' }), 'bad_request');
});

test('B-083 accounts.update: an Anthropic API key holding plan credits is marked and unmarked through the handler', async () => {
  const { call, services } = setup();
  const key = { id: 'acc_anthropic', provider: 'anthropic', auth: 'api_key', enabled: true };
  const sent: unknown[] = [];
  (services.accounts as unknown as { update: unknown }).update = (accountId: string, patch: Record<string, unknown>) => { sent.push([accountId, patch]); return { ...key, ...patch }; };
  assert.deepEqual(await call('accounts.update', { id: 'acc_anthropic', credits: true }), { ...key, credits: true });
  assert.deepEqual(await call('accounts.update', { id: 'acc_anthropic', credits: false }, FULL_SECURE), { ...key, credits: false }, "the owner's phone too");
  assert.deepEqual(sent, [['acc_anthropic', { credits: true }], ['acc_anthropic', { credits: false }]]);
  await rejectsCode(call('accounts.update', { id: 'acc_anthropic', credits: 'x' }), 'bad_request');
  assert.equal(sent.length, 2, 'a refused value never reaches the service');
});

test('B-044 accounts.useReset and accounts.test: the owner and the secure phone (B-078), checked params, the service answers', async () => {
  const { call, named } = setup();
  assert.deepEqual(await call('accounts.useReset', { id: 'acc_1', creditId: 'credit_1' }), { outcome: 'reset' });
  assert.deepEqual(named('accounts.useReset')[0], ['accounts.useReset', 'acc_1', 'credit_1']);
  await rejectsCode(call('accounts.useReset', { id: 'acc_1', key: 'k' }), 'bad_request');
  await rejectsCode(call('accounts.useReset', { id: 'acc_1' }, FULL_LAN), 'forbidden');
  assert.deepEqual(await call('accounts.test', { provider: 'compatible', baseUrl: 'https://api.moonshot.ai/v1', apiKey: 'sk-test' }), { models: ['gpt-6'] });
  assert.deepEqual(named('accounts.test')[0][1], { provider: 'compatible', baseUrl: 'https://api.moonshot.ai/v1', apiKey: 'sk-test' });
  // a local server's Test (Settings › Add a local server): Ollama, LM Studio, llama.cpp and vLLM are HTTP endpoints too
  for (const provider of ['ollama', 'lmstudio', 'llamacpp', 'vllm']) assert.deepEqual(await call('accounts.test', { provider, baseUrl: 'http://127.0.0.1:1234/v1' }), { models: ['gpt-6'] }, provider);
  await rejectsCode(call('accounts.test', { provider: 'codex' }), 'bad_request');
  await rejectsCode(call('accounts.test', { provider: 'compatible', baseUrl: 'file:///etc/passwd' }), 'bad_request');
  await rejectsCode(call('accounts.test', { provider: 'openai' }, FULL_LAN), 'forbidden');
});

test('models, policies and routing preview', async () => {
  const { call, named, calls } = setup();
  await call('models.list', { refresh: true });
  assert.deepEqual(calls.slice(-2).map((entry) => entry[0]), ['extras.catalogRefresh', 'catalog.list']);

  await call('models.setPolicy', { agentId: 'ag_01jab3k9z7mx2c4q', policy: { pin: 'claude:claude-opus-5-5', effort: 'high', avoid: ['codex:gpt-6.1-sol'] } });
  assert.deepEqual(named('policies.set')[0], ['policies.set', { agentId: 'ag_01jab3k9z7mx2c4q' }, { effort: 'high', avoid: ['codex:gpt-6.1-sol'] }], 'the new pin is asked, not stored');
  assert.equal(named('wakes.wake').length, 1);
  await rejectsCode(call('models.setPolicy', { policy: { floorTier: 'frontier', ceilingTier: 'small' } }), 'bad_request');
  await rejectsCode(call('models.setPolicy', { policy: { effort: 'turbo' } }), 'bad_request');

  await call('routing.preview', { agentId: 'ag_01jab3k9z7mx2c4q', text: 'cut the intro video' });
  const first = named('router.route')[0][1] as { mode: { key: string }; text: string };
  assert.equal(first.mode.key, 'manager'); // agent's default mode
  await call('routing.preview', { agentId: 'ag_01jab3k9z7mx2c4q', mode: 'video' });
  assert.equal((named('router.route')[1][1] as { mode: { key: string } }).mode.key, 'video');
  await rejectsCode(call('routing.preview', { agentId: 'ag_missing00000' }), 'not_found');
});

test('devices: revoke routes phones to PWA revocation, PCs to the mesh, a device with a key to the company; rename goes to the mesh', async () => {
  const { call, named, companyKeys, deviceRows } = setup();
  await call('devices.revoke', { id: 'dev_phone0000001' });
  await call('devices.revoke', { id: 'dev_laptop000001' });
  assert.deepEqual(named('pwa.revoke')[0], ['pwa.revoke', 'dev_phone0000001']);
  assert.deepEqual(named('mesh.revoke')[0], ['mesh.revoke', 'dev_laptop000001']);
  companyKeys.set('dev_laptop000001', 'key-laptop');
  await call('devices.revoke', { id: 'dev_laptop000001' });
  assert.deepEqual(named('company.remove'), [['company.remove', 'key-laptop', { own: true }]], 'the person at this PC pressed it');
  assert.equal(named('mesh.revoke').length, 1, 'the company removes it everywhere, the mesh is not asked again');
  await rejectsCode(call('devices.revoke', { id: 'dev_unknown00001' }), 'not_found');
  deviceRows.push({ id: 'dev_self00000001', kind: 'pc', self: true }); // 5.1.20: for a person's window or phone, never for an agent
  for (const scope of [OWNER, FULL_SECURE]) await call('devices.revoke', { id: 'dev_self00000001' }, scope);
  for (const scope of [{ kind: 'owner' }, { ...OWNER, agentId: 'ag_01' }] as ClientScope[]) await rejectsCode(call('devices.revoke', { id: 'dev_self00000001' }, scope), 'forbidden');
  assert.deepEqual(['company.removeSelf', 'company.remove', 'mesh.revoke'].map((name) => named(name).length), [2, 1, 1]);
  await call('devices.rename', { id: 'dev_laptop000001', name: 'Studio' });
  assert.deepEqual(named('mesh.rename')[0], ['mesh.rename', 'dev_laptop000001', 'Studio']);
});

test('devices.revoke: an agent and a phone this PC has not proven remove a device here, not in the person\'s name, and never from their other companies', async () => {
  const { call, named, companyKeys } = setup();
  companyKeys.set('dev_laptop000001', 'key-laptop');
  const agent = { ...OWNER, agentId: 'ag_01' } as ClientScope;
  for (const scope of [agent, FULL_SECURE]) {
    await call('devices.revoke', { id: 'dev_laptop000001' }, scope);
    await rejectsCode(call('devices.revoke', { id: 'dev_laptop000001', companies: ['company-2'] }, scope), 'forbidden');
  }
  assert.equal(await call('devices.elsewhere', { id: 'dev_laptop000001' }, FULL_SECURE), null, 'the phone is told of no other company');
  await rejectsCode(call('devices.elsewhere', { id: 'dev_laptop000001' }, agent), 'forbidden');
  assert.deepEqual(named('company.remove'), [['company.remove', 'key-laptop', { own: false }], ['company.remove', 'key-laptop', { own: false }]]);
});

test('devices.revoke: a device that is out and asked about stays out by a person\'s word; an agent finds no such device', async () => {
  const { call, named, companyKeys, askedRows } = setup();
  askedRows.push({ id: 'dev_gone00000001', kind: 'pc', name: 'Alpha', status: 'revoked' });
  companyKeys.set('dev_gone00000001', 'key-gone');
  for (const scope of [{ ...OWNER, agentId: 'ag_01' }, { kind: 'owner' }] as ClientScope[]) await rejectsCode(call('devices.revoke', { id: 'dev_gone00000001' }, scope), 'not_found');
  assert.equal(named('company.remove').length, 0);
  await call('devices.revoke', { id: 'dev_gone00000001' });
  assert.deepEqual(named('company.remove'), [['company.remove', 'key-gone', { own: true }]]);
});

test('devices: removing a phone removes the PC inside its app too – of the same person only, and a claim removes nothing else', async () => {
  const { call, named, deviceRows } = setup();
  const row = (id: string, kind: 'pc' | 'phone', user: number, onPhone?: string, extra = {}) => ({ id, kind, name: id, user, status: 'offline', role: 'home', addresses: [], pairedAt: 1, caps: onPhone ? { onPhone } : {}, ...extra });
  deviceRows.push(
    row('dev_s23000000001', 'phone', 1), row('dev_inside000001', 'pc', 1, 'dev_s23000000001'),
    row('dev_member000001', 'pc', 2, 'dev_s23000000001'), row('dev_gone00000001', 'pc', 1, 'dev_s23000000001', { status: 'revoked' }),
  );
  await call('devices.revoke', { id: 'dev_inside000001' });
  assert.deepEqual(named('mesh.revoke'), [['mesh.revoke', 'dev_inside000001']], 'the PC alone: the phone stays');
  assert.equal(named('pwa.revoke').length, 0);
  await call('devices.revoke', { id: 'dev_s23000000001' });
  assert.deepEqual(named('mesh.revoke').slice(1), [['mesh.revoke', 'dev_inside000001']], "a member's PC that claims to be inside this phone and a removed one are left alone");
  assert.deepEqual(named('pwa.revoke'), [['pwa.revoke', 'dev_s23000000001']]);
});

test('pwa: pushSubscribe binds the caller scope, enable validates', async () => {
  const { call, named } = setup();
  const subscription = { endpoint: 'https://fcm.googleapis.com/fcm/send/abc', keys: { p256dh: 'k', auth: 'a' } };
  assert.deepEqual(await call('pwa.pushSubscribe', { subscription }, PHONE), { ok: true });
  assert.deepEqual(named('pwa.pushSubscribe')[0], ['pwa.pushSubscribe', subscription, PHONE]);
  await rejectsCode(call('pwa.pushSubscribe', { subscription: { endpoint: 'http://insecure' } }, PHONE), 'bad_request');
  // DEV5A: config and unsubscribe are bound to the caller's scope, the endpoint is checked
  assert.equal((await call('pwa.pushConfig', { endpoint: subscription.endpoint }, PHONE)).vapidPublicKey, 'BKey');
  assert.deepEqual(named('pwa.pushConfig')[0], ['pwa.pushConfig', PHONE, subscription.endpoint]);
  assert.deepEqual(await call('pwa.pushUnsubscribe', undefined, PHONE), { ok: true, removed: 1 });
  assert.deepEqual(named('pwa.pushUnsubscribe')[0], ['pwa.pushUnsubscribe', PHONE, undefined]);
  await rejectsCode(call('pwa.pushUnsubscribe', { endpoint: 'http://insecure' }, PHONE), 'bad_request');
  await rejectsCode(call('pwa.pushConfig', { endpoint: subscription.endpoint, deviceId: 'dev_other' }, PHONE), 'bad_request');

  await call('pwa.enable', { enabled: true, bind: 'lan' });
  assert.deepEqual(named('pwa.enable')[0][1], { enabled: true, bind: 'lan' });
  await rejectsCode(call('pwa.enable', { enabled: true, bind: 'internet' }), 'bad_request');
  await rejectsCode(call('pwa.enable', { bind: 'lan' }), 'bad_request');
  await rejectsCode(call('pwa.link', {}, PHONE), 'not_found'); // gone: a phone comes in through the one pairing flow
  await call('computer.preview', { display: 1 });
  assert.deepEqual(named('computer.preview')[0][1], { deviceId: undefined, display: 1 });
});

test('app: no feedback report relay, onboarding, import, voice', async () => {
  const { call, named, profile } = setup();
  await rejectsCode(call('feedback.create' as never, { text: 'x' }), 'not_found'); // gone (Einfach-Runde 29.11.2026): each device writes its own row

  assert.deepEqual(await call('onboarding.reset'), { ok: true });
  profile.company = '  ';
  await rejectsCode(call('onboarding.start'), 'bad_request');
  profile.company = 'Studio';
  assert.deepEqual(await call('onboarding.start'), { conversationId: 'cv_1' }); // B-044: the app's start text in the Manager's chat
  await rejectsCode(call('onboarding.start', { chat: 'x' }), 'bad_request');
  assert.deepEqual(await call('onboarding.waiting'), { pcs: ['Office'] });
  assert.deepEqual(await call('onboarding.startWithout'), { conversationId: 'cv_1' });

  assert.deepEqual(await call('voice.transcribe', { fileId: 'c'.repeat(64), language: 'de-DE' }), { text: 'hallo' });
  await rejectsCode(call('voice.transcribe', { fileId: 'nope' }), 'bad_request');
  await rejectsCode(call('voice.transcribe', { fileId: 'c'.repeat(64), language: 'de; rm -rf' }), 'bad_request');
  // B-082: the take's earlier text (context, ≤ 2000 chars) and a live conversation line
  await call('voice.transcribe', { fileId: 'c'.repeat(64), before: 'Erster Teil.\nZweiter.', live: true });
  assert.deepEqual(named('voice.transcribe').at(-1)![1], { fileId: 'c'.repeat(64), language: undefined, before: 'Erster Teil.\nZweiter.', live: true });
  await call('voice.transcribe', { fileId: 'c'.repeat(64), before: '' });
  assert.deepEqual(named('voice.transcribe').at(-1)![1], { fileId: 'c'.repeat(64), language: undefined }, 'an empty before is none');
  await rejectsCode(call('voice.transcribe', { fileId: 'c'.repeat(64), before: 'x'.repeat(2_001) }), 'bad_request');
  await call('voice.transcribe', { fileId: 'c'.repeat(64), voicedWindow: true });
  assert.deepEqual(named('voice.transcribe').at(-1)![1], { fileId: 'c'.repeat(64), language: undefined, voicedWindow: true });
  await rejectsCode(call('voice.transcribe', { fileId: 'c'.repeat(64), live: false }), 'bad_request');
});

test('DEV2: the permissions tier needs a secure transport; a secure owner device may edit, delete and (16.11.2026) export', async () => {
  const { call, named } = setup();
  await rejectsCode(call('secrets.list', undefined, FULL_LAN), 'forbidden');
  await rejectsCode(call('secrets.list', undefined, PHONE), 'forbidden');
  assert.equal((await call('secrets.list', undefined, FULL_SECURE))[0].value, undefined);
  const created = await call('secrets.save', { label: 'Shop', kind: 'password', value: 'pw-1' }, FULL_SECURE);
  assert.equal(created.value, undefined);
  await call('secrets.save', { id: 'sec_1', label: 'Visa', kind: 'card', value: 'overwrite' }, FULL_SECURE);
  assert.equal(named('secrets.save').length, 2, 'secure owner-device update reaches the vault');
  await call('secrets.delete', { id: 'sec_1' }, FULL_SECURE);
  await rejectsCode(call('secrets.export', {}, FULL_LAN), 'forbidden'); // the plaintext file never over plain LAN http
});

test('16.12.2026 models.setPolicy: a person\'s new model is asked of the agent, never stored; an unchanged pin keeps its origin, Auto carries none', async () => {
  const { call, named, agent, profile, db } = setup();
  const AGENT = 'ag_01jab3k9z7mx2c4q';
  const stored = () => named('policies.set').at(-1)?.slice(1);
  const asked = () => named('wakes.wake').at(-1)?.[1] as { agentId: string; reason: string; note: string } | undefined;
  agent.modelPolicy = { pin: 'claude:claude-opus-5-5', pinBy: { name: 'Manager', at: 5, self: true } };
  await call('models.setPolicy', { agentId: AGENT, policy: { pin: 'codex:gpt-6.1-sol', effort: 'high' }, text: 'Sol is cheaper for this' }, FULL_SECURE);
  assert.deepEqual(stored(), [{ agentId: AGENT }, { pin: 'claude:claude-opus-5-5', effort: 'high', pinBy: { name: 'Manager', at: 5, self: true } }], 'its own model stays; the rest is stored');
  assert.equal(asked()?.agentId, AGENT);
  assert.equal(asked()?.reason, 'manual');
  assert.match(asked()!.note, /^Alex asks me to switch to codex:gpt-6\.1-sol: "Sol is cheaper for this"\. My call: models\.set \{model: "codex:gpt-6\.1-sol", now: true\} switches; if I keep my model, I tell Alex why/);
  assert.deepEqual(pendingAsk({ db }, AGENT), { modelId: 'codex:gpt-6.1-sol', by: 'Alex', at: 1_000, text: 'Sol is cheaper for this' });
  const wakes = named('wakes.wake').length;
  await call('models.setPolicy', { agentId: AGENT, policy: { pin: 'claude:claude-opus-5-5', effort: 'low' } });
  assert.deepEqual(stored()?.[1], { pin: 'claude:claude-opus-5-5', effort: 'low', pinBy: { name: 'Manager', at: 5, self: true } }, 'the same start model keeps who set it');
  assert.equal(named('wakes.wake').length, wakes, 'nothing to ask');
  await call('models.setPolicy', { agentId: AGENT, policy: { pin: 'auto' } });
  assert.deepEqual(stored()?.[1], { pin: 'auto' }, "'auto' is no start model: stored, not asked");
  profile.name = '  ';
  agent.modelPolicy = undefined;
  await call('models.setPolicy', { agentId: AGENT, policy: { pin: 'codex:gpt-6.1-sol', pinBy: { name: 'Mallory', at: 1 } }, now: true });
  assert.deepEqual(stored()?.[1], {}, 'no start model before: none now; a sent pinBy and `now` are ignored');
  assert.match(asked()!.note, /^the person asks me/, 'no profile name');
});

test('16.12.2026 models.setPolicy on a "too small" card (`failed`): the pick is set at once in the person\'s name, no ask; another failure still asks', async () => {
  const { call, named, agent, db } = setup();
  const AGENT = 'ag_01jab3k9z7mx2c4q';
  const stored = () => named('policies.set').at(-1)?.slice(1);
  agent.modelPolicy = { pin: 'ollama:gemma3:1b' };
  await call('models.setPolicy', { agentId: AGENT, policy: { pin: 'codex:gpt-6.1-sol' }, failed: 'msg_small' }, FULL_SECURE);
  assert.deepEqual(stored(), [{ agentId: AGENT }, { pin: 'codex:gpt-6.1-sol', pinBy: { name: 'Alex', at: 1_000 } }], 'set now');
  assert.equal(named('wakes.wake').length, 0, 'nothing asked: the card\'s Retry runs on it');
  assert.equal(pendingAsk({ db }, AGENT), undefined);
  await call('models.setPolicy', { agentId: AGENT, policy: { pin: 'codex:gpt-6.1-sol' }, failed: 'msg_plain' }, FULL_SECURE);
  assert.deepEqual(stored()?.[1], { pin: 'ollama:gemma3:1b' }, 'a failure that was no size limit: the agent is asked');
  assert.equal(named('wakes.wake').length, 1);
});

test('19.12.2026 models.setPolicy for an agent whose model cannot run: no turn of it can hear an ask, so the pick is set at once in the person\'s name', async () => {
  const { call, named, agent, gate, db } = setup();
  const AGENT = 'ag_01jab3k9z7mx2c4q';
  const stored = () => named('policies.set').at(-1)?.slice(1);
  const pick = { agentId: AGENT, policy: { pin: 'codex:gpt-6.1-sol', effort: 'high' } };
  agent.modelPolicy = { pin: 'claude:claude-opus-5-5', pinBy: { name: 'Manager', at: 5 } };
  gate.usable = false;
  // its own turn still runs: it hears the ask there
  gate.runs = [{ agentId: AGENT, runId: 'run_1' }];
  await call('models.setPolicy', pick, FULL_SECURE);
  assert.deepEqual(stored()?.[1], { pin: 'claude:claude-opus-5-5', effort: 'high', pinBy: { name: 'Manager', at: 5 } });
  assert.equal(pendingAsk({ db }, AGENT)?.modelId, 'codex:gpt-6.1-sol');
  const asks = named('wakes.wake').length;
  assert.equal(named('wakes.cancelKey').length, 0);
  // only a part of it runs: no turn of its own can start
  gate.runs = [{ agentId: AGENT, runId: 'run_2', split: { idx: 1 } }];
  await call('models.setPolicy', pick, FULL_SECURE);
  assert.deepEqual(stored(), [{ agentId: AGENT }, { pin: 'codex:gpt-6.1-sol', effort: 'high', pinBy: { name: 'Alex', at: 1_000 } }], 'set now');
  assert.equal(pendingAsk({ db }, AGENT), undefined, 'the older ask is answered by it');
  assert.deepEqual(named('wakes.cancelKey').map((entry) => entry.slice(1)), [[AGENT, `model-ask:${AGENT}`]], 'and no turn tells it later');
  assert.equal(named('wakes.wake').length, asks, 'nothing asked');
  // the same model again (another field changed) keeps who set it
  await call('models.setPolicy', { agentId: AGENT, policy: { pin: 'claude:claude-opus-5-5', effort: 'low' } }, FULL_SECURE);
  assert.deepEqual(stored()?.[1], { pin: 'claude:claude-opus-5-5', effort: 'low', pinBy: { name: 'Manager', at: 5 } });
});

test('every phone reads usage and models with a refresh and sets an agent\'s policy; phone access over a secure transport', async () => {
  const { call, named } = setup();
  await call('usage.list', { refresh: true }, BROWSER);
  assert.deepEqual(named('accounts.usage')[0], ['accounts.usage', true]);
  await call('models.setPolicy', { agentId: 'ag_01jab3k9z7mx2c4q', policy: { effort: 'high' } }, FULL_LAN);
  assert.equal(named('policies.set').length, 1);
  await rejectsCode(call('pwa.state', undefined, FULL_LAN), 'forbidden');
  await rejectsCode(call('devices.list', undefined, FULL_LAN), 'forbidden'); // B-084: secure phone yes, plain LAN no
  for (const method of ['accounts.list', 'accounts.install']) await rejectsCode(call(method, method === 'accounts.install' ? { provider: 'codex' } : undefined, FULL_LAN), 'forbidden');
});

test('dictation from every device; the voice download and onboarding over a secure transport', async () => {
  const { call, named } = setup();
  assert.deepEqual(await call('voice.transcribe', { fileId: 'c'.repeat(64) }, BROWSER), { text: 'hallo' });
  await rejectsCode(call('voice.pullLocal', { id: 'kokoro' }, FULL_LAN), 'forbidden'); // B-084: the secure phone may download, plain LAN not
  for (const method of ['onboarding.reset', 'onboarding.start', 'onboarding.waiting', 'onboarding.startWithout']) {
    await rejectsCode(call(method, undefined, FULL_LAN), 'forbidden');
  }
});
