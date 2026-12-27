// B-078 ("alles vom Handy"): accounts.* for the owner's phone on a secure transport (the app's loopback tunnel) – a
// sign-in it starts opens its page as a tab in the PC's own pane – and the phone-use handlers (phoneUse.attach /
// only for the device itself, its PCs list); identity-sync P8: a step is a call on the phone's own link, never an event.
// B-091: a Codex/Claude Code sign-in the phone starts is "away" (finished on the phone, nothing opens on the PC) and
// accounts.loginCode hands the Claude page's code on. 2.1.110: accounts.loginReturn hands the page's own answer on.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HandlerTable, allowedScope, secureScope } from '../../../src/runtime/rpc/table.ts';
import type { HandlerContext } from '../../../src/runtime/rpc/table.ts';
import { register as registerProviders } from '../../../src/runtime/rpc/handlers/providers.ts';
import { myPcs, register as registerPhoneUse } from '../../../src/runtime/rpc/handlers/phone-use.ts';
import { mayReceive } from '../../../src/runtime/rpc/scopes.ts';
import { DevicesRepo, type DeviceRecord } from '../../../src/runtime/devices/repo.ts';
import type { ClientScope } from '../../../src/shared/api/protocol.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { memoryDb, recordingBus } from '../devices/fakes.ts';
import { rpcFixture, s1Table, TestClient } from './s1-helpers.ts';
import { MemoryLogger } from '../fakes.ts';
import { BubbleInputs } from '../../../src/runtime/phone/bubble-input.ts';
import { LINE_TEXT_MAX } from '../../../src/shared/model/task-center.ts';

const OWNER: ClientScope = { kind: 'owner', person: true }; // FX1: the person
const PHONE: ClientScope = { kind: 'device', deviceId: 'dev_phone0000001', secure: true };
const LAN: ClientScope = { ...PHONE, secure: false };
/** The same phone where it is another user's: a member's phone on a CEO's PC (devices/phones/scope.ts). */
const MEMBERS: ClientScope = { kind: 'person', personId: 'per_ana', deviceId: 'dev_phone0000001', secure: true, role: 'member' };

function setup(accounts: Record<string, unknown> = {}, more: Record<string, unknown> = {}) {
  const table = new HandlerTable();
  registerProviders(table);
  registerPhoneUse(table);
  const db = memoryDb();
  // the phone app's own row: a paired phone with its key (rendezvous pairing)
  new DevicesRepo(db).upsert({ id: 'dev_phone0000001', name: 'Pixel', kind: 'phone', role: 'client', fingerprint: 'fphone', publicKey: 'B'.repeat(43), addresses: [], caps: {}, status: 'online', self: false });
  const { bus, events } = recordingBus();
  const opened: unknown[] = [];
  const warnings: unknown[][] = [];
  const services = {
    db, bus, log: { warn(...args: unknown[]) { warnings.push(args); }, info() {}, debug() {}, error() {} },
    host: { sideBrowser: async (call: unknown) => { opened.push(call); return { ok: true, tab: 'web-1' }; } },
    accounts: {
      list: () => [], login: async () => ({ started: true, url: 'https://auth.openai.com/oauth/authorize?x=1' }),
      add: async () => ({ id: 'acc_1', signInUrl: 'https://claude.ai/oauth/authorize' }),
      ...accounts,
    },
    ...more,
  } as never;
  const extras = {} as never;
  const aborts: AbortController[] = [];
  async function call(method: string, params: unknown, scope: ClientScope): Promise<any> {
    const entry = table.get(method);
    if (!entry) throw new WorkforceError('not_found', method);
    if (!allowedScope(entry.rule, scope)) throw new WorkforceError('forbidden', 'Not allowed');
    const abort = new AbortController();
    aborts.push(abort);
    const ctx: HandlerContext = { scope, services, extras, topics: new Set(), signal: abort.signal, secure: secureScope(scope) };
    return entry.handler(params as never, ctx);
  }
  return { call, events, opened, db, aborts, warnings };
}

const rejects = (promise: Promise<unknown>, code: string) => assert.rejects(promise, (error: unknown) => error instanceof WorkforceError && error.code === code);

test('accounts.* reach the owner\'s phone on a secure transport, never a plain LAN browser', async () => {
  const { call } = setup();
  assert.deepEqual(await call('accounts.list', undefined, PHONE), []);
  await rejects(call('accounts.list', undefined, LAN), 'forbidden');
  await rejects(call('accounts.login', { id: 'acc_1' }, LAN), 'forbidden');
});

test('a sign-in started on the phone opens its page as a tab in the PC\'s own pane; the owner\'s window opens it itself', async () => {
  const { call, opened } = setup();
  const started = await call('accounts.login', { id: 'acc_1' }, PHONE);
  assert.equal(started.url, 'https://auth.openai.com/oauth/authorize?x=1', 'the phone still gets the page');
  assert.equal(opened.length, 1);
  assert.deepEqual(opened[0], { action: 'open', url: started.url, newTab: true, show: true, space: 'global', agent: { id: 'human', name: 'Sign-in' } });
  await call('accounts.add', { provider: 'claude' }, PHONE);
  assert.equal((opened[1] as { url: string }).url, 'https://claude.ai/oauth/authorize', 'an add with a sign-in page too');
  await call('accounts.login', { id: 'acc_1' }, OWNER);
  assert.equal(opened.length, 2, 'the owner\'s window opens the page itself');
});

test('B-091: the phone\'s Codex/Claude Code sign-in is away – finished on the phone, nothing opens on the PC; the code goes to accounts.loginCode', async () => {
  const asked: unknown[][] = [];
  const codes: unknown[][] = [];
  const DEVICE_URL = 'https://auth.openai.com/codex/device';
  const { call, opened } = setup({
    login: async (...args: unknown[]) => { asked.push(['login', ...args]); return { started: true, url: DEVICE_URL, code: 'FR4A-CONBK' }; },
    add: async (...args: unknown[]) => { asked.push(['add', ...args]); return { id: 'acc_2', signInUrl: 'https://claude.com/cai/oauth/authorize?x=1', paste: true }; },
    loginCode: async (...args: unknown[]) => { codes.push(args); return { ok: true }; },
  });
  assert.deepEqual(await call('accounts.login', { id: 'acc_1' }, PHONE), { started: true, url: DEVICE_URL, code: 'FR4A-CONBK' });
  assert.equal((await call('accounts.add', { provider: 'claude' }, PHONE)).paste, true);
  assert.deepEqual(opened, [], 'nothing opens in the PC\'s pane');
  await call('accounts.login', { id: 'acc_1' }, OWNER);
  await call('accounts.add', { provider: 'claude' }, OWNER);
  await call('accounts.add', { provider: 'claude' }, { kind: 'owner', agentId: 'agt_1' });
  assert.deepEqual(asked, [
    ['login', 'acc_1', { page: true, away: true, fresh: true, device: PHONE.deviceId }], ['add', { provider: 'claude', label: undefined, apiKey: undefined, baseUrl: undefined }, { away: true, fresh: true, device: PHONE.deviceId }],
    ['login', 'acc_1', { page: true, away: false, fresh: true }], ['add', { provider: 'claude', label: undefined, apiKey: undefined, baseUrl: undefined }, { away: false, fresh: true }],
    ['add', { provider: 'claude', label: undefined, apiKey: undefined, baseUrl: undefined }, { away: false, as: 'agt_1' }],
  ], 'the PC window signs in at the PC; the person\'s add starts a fresh sign-in, an agent\'s never ends theirs (Stanislaus 20.12.2026)');

  assert.deepEqual(await call('accounts.loginCode', { id: 'acc_2', code: ' abc#def ' }, PHONE), { ok: true });
  assert.deepEqual(codes, [['acc_2', ' abc#def ', PHONE.deviceId]], 'with the phone it came from: whose sign-in it is (accounts/signer.ts)');
  await rejects(call('accounts.loginCode', { id: 'acc_2', code: 'abc' }, LAN), 'forbidden');
  for (const params of [{ id: 'acc_2', code: '' }, { id: 'acc_2', code: 'a\nb' }, { id: 'acc_2', code: 'a\u0007b' }, { id: 'acc_2', code: 'x'.repeat(4097) }, { id: 'acc_2', code: 'a', extra: 1 }]) {
    await rejects(call('accounts.loginCode', params, PHONE), 'bad_request');
  }
  assert.equal(codes.length, 1);
});

test('3.1.93: accounts.cancelLogin is for the same callers as loginCode and names the phone it came from', async () => {
  const cancels: unknown[][] = [];
  const { call } = setup({ cancelLogin: async (...args: unknown[]) => { cancels.push(args); return { ended: true }; } });
  assert.deepEqual(await call('accounts.cancelLogin', { id: 'acc_1' }, PHONE), { ended: true });
  assert.deepEqual(cancels, [['acc_1', PHONE.deviceId]]);
  await rejects(call('accounts.cancelLogin', { id: 'acc_1' }, LAN), 'forbidden');
  for (const params of [{}, { id: 'acc_1', extra: 1 }]) await rejects(call('accounts.cancelLogin', params, PHONE), 'bad_request');
  assert.equal(cancels.length, 1);
});

test('2.1.110: a phone app that can take the page\'s answer asks with returns, hands it over with loginReturn and finds its own sign-in again', async () => {
  const PAGE = 'https://claude.com/cai/oauth/authorize?redirect_uri=http%3A%2F%2Flocalhost%3A40123%2Fcallback&state=s';
  const asked: unknown[] = [];
  const answers: unknown[][] = [];
  const { call, opened, warnings } = setup({
    login: async (_id: string, options: unknown) => { asked.push(options); return { started: true, url: PAGE, returns: true }; },
    add: async (_input: unknown, options: unknown) => { asked.push(options); return { id: 'acc_2', signInUrl: PAGE, returns: true }; },
    loginReturn: async (...args: unknown[]) => { answers.push(args); return { ok: true }; },
    pendingLogin: (device: string) => (device === PHONE.deviceId ? { id: 'acc_1', url: PAGE, returns: true } : undefined),
  });
  assert.equal((await call('accounts.login', { id: 'acc_1', returns: true }, PHONE)).returns, true);
  assert.equal((await call('accounts.add', { provider: 'claude', returns: true }, PHONE)).returns, true);
  assert.deepEqual(opened, [], 'nothing opens in the PC\'s pane');
  await call('accounts.login', { id: 'acc_1', returns: true }, OWNER);
  const phone = { away: true, fresh: true, returns: true, device: PHONE.deviceId };
  assert.deepEqual(asked, [{ page: true, ...phone }, phone, { page: true, away: false, fresh: true }], 'the PC\'s own window opens the page beside the CLI: nothing to hand back');

  assert.deepEqual(await call('accounts.loginReturn', { id: 'acc_1', query: 'code=a%23b&state=s' }, PHONE), { ok: true });
  assert.deepEqual(answers, [['acc_1', 'code=a%23b&state=s', PHONE.deviceId]]);
  await rejects(call('accounts.loginReturn', { id: 'acc_1', query: 'code=a&state=s' }, LAN), 'forbidden');
  for (const params of [{ id: 'acc_1', query: '' }, { id: 'acc_1', query: 'a\nb' }, { id: 'acc_1', query: 'x'.repeat(8193) }, { id: 'acc_1', query: 'a', extra: 1 }]) await rejects(call('accounts.loginReturn', params, PHONE), 'bad_request');
  assert.equal(answers.length, 1);
  assert.deepEqual(warnings, [], 'nothing about it is logged');

  assert.deepEqual(await call('accounts.pendingLogin', undefined, PHONE), { id: 'acc_1', url: PAGE, returns: true });
  assert.equal(await call('accounts.pendingLogin', undefined, { ...PHONE, deviceId: 'dev_other0000001' } as ClientScope), null, 'another phone\'s is not shown');
  assert.equal(await call('accounts.pendingLogin', undefined, OWNER), null);
  await rejects(call('accounts.pendingLogin', undefined, LAN), 'forbidden');
});

test('phoneUse.attach: only the device itself; it is reachable until its socket closes; the answer lists my PCs only', async () => {
  const { call, events, db, aborts } = setup();
  const repo = new DevicesRepo(db);
  const pc = (id: string, extra: Partial<DeviceRecord> = {}): DeviceRecord => ({ id, name: id, kind: 'pc', role: 'home', fingerprint: `f${id}`, publicKey: 'A'.repeat(43), addresses: [], caps: {}, status: 'online', self: false, ...extra });
  repo.upsert(pc('dev_self0000001', { self: true }));
  repo.upsert(pc('dev_mine0000001'));
  repo.upsert(pc('dev_employee001', { personId: 'per_1' }));
  repo.upsert(pc('dev_employer001', { joinedAs: 'employee' }));
  repo.upsert(pc('dev_gone0000001', { revokedAt: 1, status: 'revoked' }));
  await rejects(call('phoneUse.attach', {}, OWNER), 'forbidden');
  const attached = await call('phoneUse.attach', { model: 'Pixel 8', screen: { width: 1080, height: 2400 }, ready: true }, PHONE);
  assert.deepEqual(attached.pcs.map((entry: { deviceId: string }) => entry.deviceId), ['dev_self0000001', 'dev_mine0000001']);
  assert.deepEqual(myPcs({ db }).length, 2);
  assert.deepEqual(events.at(-1), { event: 'phoneUse.attached', data: { deviceId: 'dev_phone0000001', on: true, model: 'Pixel 8', screen: { width: 1080, height: 2400 }, ready: true } });
  aborts.at(-1)!.abort();
  assert.deepEqual(events.at(-1), { event: 'phoneUse.attached', data: { deviceId: 'dev_phone0000001', on: false } });
  await rejects(call('phoneUse.attach', { screen: { width: -1, height: 2 } }, PHONE), 'bad_request');
  await rejects(call('phoneUse.attach', {}, LAN), 'forbidden'); // plain LAN http never carries typed secrets
  repo.upsert({ id: 'dev_browser0001', name: 'Old browser', kind: 'browser', role: 'client', fingerprint: 'fb', addresses: [], caps: {}, status: 'online', self: false });
  await rejects(call('phoneUse.attach', {}, { ...PHONE, deviceId: 'dev_browser0001' }), 'forbidden'); // a QR-paired browser is no phone
});

test('phone.forget: the phone app removes its own row (Forget there), never another device\'s, never from plain LAN', async () => {
  const { call } = setup();
  const revoked: string[] = [];
  const table = new HandlerTable();
  registerPhoneUse(table);
  const db = memoryDb();
  new DevicesRepo(db).upsert({ id: 'dev_phone0000001', name: 'iPhone', kind: 'phone', role: 'client', fingerprint: 'fphone', publicKey: 'B'.repeat(43), addresses: [], caps: {}, status: 'online', self: false });
  const forget = async (params: unknown, scope: ClientScope) => {
    const entry = table.get('phone.forget')!;
    if (!allowedScope(entry.rule, scope)) throw new WorkforceError('forbidden', 'Not allowed');
    const ctx = { scope, services: { db }, extras: { pwa: { revoke: async (id: string) => { revoked.push(id); } } }, topics: new Set(), signal: new AbortController().signal, secure: secureScope(scope) } as unknown as HandlerContext;
    return Promise.resolve().then(() => entry.handler(params as never, ctx));
  };
  await rejects(forget(undefined, OWNER), 'forbidden');
  await rejects(forget(undefined, LAN), 'forbidden');
  await rejects(forget(undefined, { ...PHONE, deviceId: 'dev_other000001' }), 'forbidden');
  await rejects(forget({ deviceId: 'dev_other000001' }, PHONE), 'bad_request');
  assert.deepEqual(revoked, []);
  assert.deepEqual(await forget(undefined, PHONE), { ok: true });
  assert.deepEqual(revoked, ['dev_phone0000001'], 'exactly its own row');
  await rejects(call('phone.forget', undefined, OWNER), 'forbidden');
  // 23.12.2026: a member's "Delete from this phone" was refused, so the phone stayed in the company's list
  await rejects(forget(undefined, { ...MEMBERS, secure: false }), 'forbidden');
  await rejects(forget(undefined, { ...MEMBERS, deviceId: 'dev_other000001' }), 'forbidden');
  await rejects(forget({ deviceId: 'dev_other000001' }, MEMBERS), 'bad_request');
  assert.equal(revoked.length, 1);
  assert.deepEqual(await forget(undefined, MEMBERS), { ok: true });
  assert.deepEqual(revoked, ['dev_phone0000001', 'dev_phone0000001'], 'a member\'s phone ends its own row too');
  await rejects(call('phoneUse.attach', {}, MEMBERS), 'forbidden'); // and nothing else of phone use is open to it
});

test('phone.leave (21.12.2026): only the paired phone itself, with its own key; the answer goes out before the leave is carried out', async () => {
  const asked: string[] = [];
  const order: string[] = [];
  const table = new HandlerTable();
  registerPhoneUse(table);
  const db = memoryDb();
  new DevicesRepo(db).upsert({ id: 'dev_phone0000001', name: 'iPhone', kind: 'phone', role: 'client', fingerprint: 'fphone', publicKey: 'B'.repeat(43), addresses: [], caps: {}, status: 'online', self: false });
  const wishes: unknown[] = [];
  const company = { leaveForPhone: async (key: string, answer: () => void, at?: number) => { asked.push(key); wishes.push(at); answer(); order.push('left'); } };
  const leave = async (params: unknown, scope: ClientScope) => {
    const entry = table.get('phone.leave')!;
    if (!allowedScope(entry.rule, scope)) throw new WorkforceError('forbidden', 'Not allowed');
    const ctx = { scope, services: { db }, extras: { company }, topics: new Set(), signal: new AbortController().signal, secure: secureScope(scope), replyNow: (value: unknown) => order.push(`reply ${JSON.stringify(value)}`) } as unknown as HandlerContext;
    return Promise.resolve().then(() => entry.handler(params as never, ctx));
  };
  await rejects(leave(undefined, OWNER), 'forbidden');
  await rejects(leave(undefined, LAN), 'forbidden');
  await rejects(leave(undefined, { ...PHONE, deviceId: 'dev_other000001' }), 'forbidden');
  await rejects(leave({ id: 'cmp_1' }, PHONE), 'bad_request');
  await rejects(leave({ at: 'yesterday' }, PHONE), 'bad_request');
  assert.deepEqual(asked, []);
  assert.deepEqual(await leave(undefined, PHONE), { ok: true });
  assert.deepEqual(asked, ['B'.repeat(43)], 'the leave is for the phone\'s own key');
  assert.deepEqual(order, ['reply {"ok":true}', 'left'], 'the phone hears its answer before this PC acts on the leave');
  assert.deepEqual(await leave({ at: 1_797_000_000_000 }, PHONE), { ok: true });
  assert.deepEqual(wishes, [undefined, 1_797_000_000_000], 'a wish it kept says when its person asked');
  // 23.12.2026: a member's phone on a CEO's PC says it the same way
  await rejects(leave(undefined, { ...MEMBERS, secure: false }), 'forbidden');
  await rejects(leave(undefined, { ...MEMBERS, deviceId: 'dev_other000001' }), 'forbidden');
  assert.equal(asked.length, 2);
  assert.deepEqual(await leave(undefined, MEMBERS), { ok: true });
  assert.deepEqual(asked, Array(3).fill('B'.repeat(43)), 'for its own key');
});

test('identity-sync P8: no phoneUse.reply method – a step is a call on the phone\'s own link; phoneUse.request reaches no client as an event', async () => {
  const { call } = setup();
  await rejects(Promise.resolve().then(() => call('phoneUse.reply', { id: 'pu_1', result: { ok: 1 } }, PHONE)), 'not_found');
  const request = { deviceId: 'dev_phone0000001', id: 'pu_3', op: 'type', args: { text: 'secret value' } };
  assert.equal(mayReceive(PHONE, 'system', 'phoneUse.request'), false, 'not even the phone itself: its link calls it (devices/phones)');
  assert.equal(mayReceive(OWNER, 'system', 'phoneUse.request'), false, 'not even the owner\'s window');
  assert.equal(mayReceive(OWNER, 'system', 'phoneUse.reply'), false, 'bus only');
  assert.equal(mayReceive(PHONE, 'providers', 'account.upserted'), true, 'accounts on the secure phone');
  assert.equal(mayReceive(LAN, 'providers', 'account.upserted'), false);
});


test('phone.log checks the paired phone and accepts bounded generic fields without deduplication', async () => {
  const { call, warnings } = setup();
  const item = { id: 'failure-1', at: '2026-12-08T14:40:00.000Z', event: 'call.failed', fields: { reason: 'failed\nstack trace', chatId: 'chat-1', retry: false, count: 2 } };
  await rejects(call('phone.log', item, OWNER), 'forbidden');
  await rejects(call('phone.log', item, LAN), 'forbidden');
  assert.deepEqual(await call('phone.log', item, PHONE), { ok: true });
  assert.deepEqual(await call('phone.log', item, PHONE), { ok: true });
  assert.deepEqual(warnings, Array(2).fill(['phone log', { device: 'dev_phone0000001', ...item }]));
  for (const invalid of [
    { ...item, id: '' }, { ...item, id: 'x'.repeat(129) }, { ...item, at: 'x'.repeat(65) },
    { ...item, event: 'x'.repeat(129) }, { ...item, extra: true }, { ...item, fields: undefined },
    { ...item, fields: { reason: 'x'.repeat(4097) } }, { ...item, fields: { nested: {} } },
    { ...item, fields: { number: Infinity } }, { ...item, fields: { ['x'.repeat(129)]: true } },
    { ...item, fields: Object.fromEntries(Array.from({ length: 33 }, (_, i) => [`k${i}`, i])) },
  ]) await rejects(call('phone.log', invalid, PHONE), 'bad_request');
});

test('phone.log crosses the real RPC server with multiline fields', async (t) => {
  const table = s1Table();
  registerPhoneUse(table);
  const f = rpcFixture({ table });
  t.after(f.cleanup);
  new DevicesRepo(f.services.db).upsert({ id: 'dev_phone0000001', name: 'Pixel', kind: 'phone', role: 'client', fingerprint: 'fphone', publicKey: 'B'.repeat(43), addresses: [], caps: {}, status: 'online', self: false });
  const log = new MemoryLogger();
  Object.assign(f.services, { log });
  const phone = new TestClient(f.server, PHONE);
  const item = { id: '1', at: '2026-12-08T14:40:00Z', event: 'call.failed', fields: { reason: 'first line\nsecond line', count: 2, retry: false } };
  assert.deepEqual(await phone.call('phone.log', item), { ok: true });
  assert.deepEqual(await phone.call('phone.log', item), { ok: true });
  assert.deepEqual(log.entries, Array(2).fill({ level: 'warn', message: 'phone log', data: { device: PHONE.deviceId, ...item } }));
  assert.ok((await phone.request('phone.log', { ...item, fields: { nested: {} } })).error);
});

test('phoneUse.line (3.4.13): only the paired phone itself, for a run that holds it – once per client id, told to that run, never a chat', async () => {
  const told: unknown[][] = [];
  const inputs = new BubbleInputs({ ready: () => true, tell: async (...args) => { told.push(args); return 'all'; }, post: () => assert.fail('no chat line') });
  inputs.hold('run_a', 'dev_phone0000001', { agent: 'agent_1' });
  const { call } = setup({}, { phones: { inputs } });
  const line = { job: 'run_a', id: 'c1', text: 'take the second link' };
  await rejects(call('phoneUse.line', line, OWNER), 'forbidden');
  await rejects(call('phoneUse.line', line, LAN), 'forbidden');
  await rejects(call('phoneUse.line', line, { ...PHONE, deviceId: 'dev_browser0001' }), 'forbidden');
  assert.deepEqual(await call('phoneUse.line', line, PHONE), { ok: true });
  assert.deepEqual(await call('phoneUse.line', line, PHONE), { ok: true }, 'a resend is the same line');
  assert.deepEqual([told.length, told[0].slice(0, 2)], [1, ['agent_1', 'run_a']]);
  assert.deepEqual(await call('phoneUse.line', { ...line, id: 'c4', text: `${'word '.repeat(8500)}end` }, PHONE), { ok: true }, 'a long dictated line (12.12.2026, ~42,000 characters) goes whole');
  await rejects(call('phoneUse.line', { ...line, id: 'c2', job: 'run_other' }, PHONE), 'not_found'); // a run that does not hold this phone
  inputs.finished('run_a');
  await rejects(call('phoneUse.line', { ...line, id: 'c3' }, PHONE), 'not_found'); // the run ended
  for (const invalid of [{ ...line, id: '' }, { ...line, job: '' }, { ...line, text: '' }, { ...line, extra: 1 }, { job: 'run_a', id: 'x' }, { ...line, text: 'x'.repeat(LINE_TEXT_MAX + 1) }]) await rejects(call('phoneUse.line', invalid, PHONE), 'bad_request');
  assert.equal(told.length, 2);
});

test('phoneUse.line without a phone service on this PC is not_found', async () => {
  const { call } = setup();
  await rejects(call('phoneUse.line', { job: 'run_a', id: 'c1', text: 'hi' }, PHONE), 'not_found');
});
