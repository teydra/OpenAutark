// 17.11.2026 (Konrad task_bgykyzcx): a plan login this PC found is OFFERED, never an account – so never used and never
// synced to the company's other PCs – until the person says "Use" (accounts.useFound); "Not here" (accounts.declineFound)
// keeps it out; accounts that exist stay as they are. The calls are the person's own click (window or phone) – in Secure
// mode never an agent's `wf` or a script; in Trust AI mode those do them too (14.12.2026, 20.12.2026). A plan's extra usage (Account.extraUsage, migration 104) is the person's switch: off by default,
// refused where the provider has none, and a plan that may go on past its limit is no longer held by a used-up window.
// 17.11.2026 (#109): "Use" asks where the login goes – only on this PC or on all PCs of the company; the person changes it later in the row.
// 24.11.2026 (Konrad #830, 0.3.20): they are the person's own PCs – the default of a newly used login is all PCs of the company; only "Only on this PC" keeps it here.
// Owns: these assertions only. Never: a real CLI, account or login (the account harness's scripted CLIs).

import { test } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SettingsStore } from '../../../src/runtime/settings/service.ts';
import { settingsPatch, syncedSettings } from '../../../src/runtime/devices/sync/settings.ts';
import assert from 'node:assert/strict';
import { HandlerTable, allowedScope, secureScope, type HandlerContext } from '../../../src/runtime/rpc/table.ts';
import { register as registerProviders } from '../../../src/runtime/rpc/handlers/providers.ts';
import { offersFor, offersOnly } from '../../../src/runtime/rpc/handlers/provider-caller.ts';
import { inTrustMode } from '../../../src/runtime/security/rpc-guard.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { RpcExtras } from '../../../src/runtime/rpc/extras.ts';
import type { ClientScope } from '../../../src/shared/api/protocol.ts';
import type { Account, DetectionReport, LimitWindow, ProviderId } from '../../../src/shared/model/providers.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { extraUsageOf } from '../../../src/shared/model/charge.ts';
import { blockedUntil, inOverage, isHealthy, selectCandidates } from '../../../src/runtime/accounts/candidates.ts';
import { DismissedLogins } from '../../../src/runtime/accounts/dismissed.ts';
import { harness, row } from './harness.ts';

const T0 = Date.UTC(2026, 10, 17, 9, 0, 0);
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const CODEX = { key: 'codex:default', provider: 'codex', where: 'this-pc' };
const DECLINED = { ...CODEX, declined: true };

// ------------------------------------------------------------------ found logins are offered, not used

test('a login found on this PC is no account: nothing uses it, nothing is checked, nothing is synced – until "Use"', async () => {
  const h = harness();
  const report = await h.service.detect();
  await h.settle();
  assert.deepEqual(report.found, [CODEX], 'Codex is signed in on this PC; Claude Code is installed but signed out: not offered');
  assert.deepEqual(h.repo.list(), [], 'no row: the device sync (devices/sync/tables.ts accounts) has nothing to hand to the company\'s other PCs');
  assert.deepEqual(h.checks, [], 'no check, so no token is touched here');
  assert.deepEqual(h.service.candidates('codex'), [], 'routing has nothing to pick');
  assert.deepEqual(h.service.lastDetection()?.found, [CODEX], 'the cached report offers it too');

  const account = await h.service.useFound('codex:default');
  await h.settle();
  assert.deepEqual([account.provider, account.auth, account.enabled, account.detected], ['codex', 'cli', true, true]);
  assert.equal(account.thisPcOnly, true, 'a new plan is not shared with the team until the person switches that on (U14)');
  assert.deepEqual(h.checks, [account.id], 'one check, after the person\'s word');
  assert.deepEqual(h.service.lastDetection()?.found, [], 'no longer on offer');
  assert.equal((await h.service.useFound('codex:default')).id, account.id, 'a second click returns the same account');
  assert.equal(h.repo.list().length, 1, 'nothing doubled');
});

test('Codex signed in with an API key is no ChatGPT plan: not offered, not added as a found login (feedback 30.12.2026)', async () => {
  const h = harness();
  h.login.codexKey = true;
  const report = await h.service.detect();
  const codex = report.clis.find((cli) => cli.provider === 'codex');
  assert.deepEqual([codex?.loggedIn, codex?.method, report.found], [true, 'api', []]);
  await assert.rejects(h.service.useFound('codex:default'));
  await assert.rejects(h.service.add({ provider: 'codex', detected: true }));
  assert.deepEqual(h.repo.list(), [], 'no account nobody signed in to');
  h.login.codexKey = false;
  assert.deepEqual((await h.service.detect(true)).found, [CODEX], 'the same program with a ChatGPT login is offered as before');
});

test('"Not here": the login stays out of this company, stays on the PC, and "Add again" brings it back', async () => {
  const h = harness();
  await h.service.detect();
  await h.service.declineFound('codex:default');
  assert.deepEqual(new DismissedLogins(h.db, () => 0).list(), ['codex:default']);
  const report = await h.service.detect(true);
  assert.deepEqual([report.found, report.clis.find((cli) => cli.provider === 'codex')?.dismissed], [[DECLINED], true], 'not offered at the top again; still available under My plans');
  assert.deepEqual(h.repo.list(), []);
  const restarted = harness({ db: h.db }); // the same database after a restart
  assert.deepEqual((await restarted.service.detect()).found, [DECLINED]);
  const again = await h.service.add({ provider: 'codex', detected: true });
  assert.equal(again.provider, 'codex');
  assert.deepEqual(new DismissedLogins(h.db, () => 0).list(), []);
});

test('"Not here" reaches another PC, survives restart and rescans, and can be undone explicitly', async (t) => {
  const dirs = ['a', 'b'].map((name) => mkdtempSync(join(tmpdir(), `autark-decline-${name}-`)));
  t.after(() => { for (const dir of dirs) rmSync(dir, { recursive: true, force: true }); });
  const seed = harness();
  const [a, b] = dirs.map((dataDir) => new SettingsStore({ bus: seed.bus, clock: seed.clock, dataDir }));
  const left = harness({ settings: a });
  const right = harness({ settings: b });
  const copy = (from: SettingsStore, to: SettingsStore) => to.update(settingsPatch(to.get(), JSON.parse(JSON.stringify(syncedSettings(from.get())))));
  assert.deepEqual((await right.service.detect()).found, [CODEX], 'the other PC already has a cached offer');
  await left.service.declineFound('codex:default');
  assert.deepEqual(syncedSettings(a.get())['preferences.declinedLogins'], ['codex:default']);
  assert.deepEqual(new DismissedLogins(left.db, () => 0).list(), [], 'not stored in PC-local dismissal kv');
  copy(a, b);
  assert.deepEqual(right.service.lastDetection()?.found, [DECLINED], 'even a cached scan reflects the synced decision');
  const reopened = new SettingsStore({ bus: seed.bus, clock: seed.clock, dataDir: dirs[1] });
  const restarted = harness({ db: right.db, settings: reopened });
  const scan = await restarted.service.detect(true);
  assert.deepEqual([scan.found, scan.clis.find((cli) => cli.provider === 'codex')?.dismissed], [[DECLINED], true]);
  assert.deepEqual(restarted.repo.list(), []);
  await restarted.service.useFound(DECLINED.key);
  copy(reopened, a);
  assert.deepEqual(left.service.lastDetection()?.found, [CODEX], 'the deliberate Use cleared the shared dismissal');
});

test('an offer that is gone fails clearly; what is not offered cannot be used or declined', async () => {
  const h = harness();
  await h.service.detect();
  await assert.rejects(h.service.useFound('claude:default'), /not offered any more/);
  await assert.rejects(h.service.declineFound('claude:default'), /not offered any more/);
  await assert.rejects(h.service.useFound('codex:../x'), /not offered any more/);
  assert.deepEqual(h.repo.list(), []);
});

test('accounts that exist stay as they are: a detect neither offers their login nor touches them', async () => {
  const h = harness();
  h.repo.save(row('acc_mine', { provider: 'codex', auth: 'cli', detected: true, state: 'ok', enabled: false, label: 'Codex privat', priority: 7 }));
  const mine = h.repo.get('acc_mine');
  const report = await h.service.detect();
  await h.settle();
  assert.deepEqual(report.found, [], 'this PC\'s Codex login is already an account here, even a switched-off one');
  assert.deepEqual(h.repo.get('acc_mine'), mine, 'unchanged');
  assert.deepEqual(h.checks, []);
});

test('the first-run flow still adds a plan on the person\'s explicit request (accounts.add without `detected`)', async () => {
  const h = harness();
  await h.service.detect();
  const account = await h.service.add({ provider: 'codex' });
  assert.equal(account.provider, 'codex');
  await h.service.detect(true);
  await h.settle();
  assert.deepEqual(h.repo.list().map((entry) => entry.id), [account.id], 'the account the person added is the only one: the PC\'s own login is offered, not added beside it');
});

// ------------------------------------------------------------------ the person's own click

const WINDOW: ClientScope = { kind: 'owner', person: true };
const OWNER: ClientScope = { kind: 'owner' };
const AGENT_WF: ClientScope = { kind: 'owner', person: true, agentId: 'agt_felix000001' };
const MAIN: ClientScope = { kind: 'owner', main: true };
const PHONE: ClientScope = { kind: 'device', deviceId: 'dev_full00000001', secure: true };
const PHONE_PLAIN: ClientScope = { kind: 'device', deviceId: 'dev_lan000000001' };
const PHONE_ASIDE: ClientScope = { kind: 'device', deviceId: 'dev_full00000001', secure: true, aside: true }; // the phone app on an agent's second screen
const PHONE_AFTER: ClientScope = { kind: 'device', deviceId: 'dev_full00000001', secure: true, agentTap: true }; // its own screen, right after an agent's step
const tapsAgain = (call: Promise<unknown>): Promise<void> => assert.rejects(call, (error: unknown) => error instanceof WorkforceError && error.code === 'forbidden' && /Try again 10 seconds after the agent stops/.test(error.message));
const MCP: ClientScope = { kind: 'agent', agentId: 'agt_felix000001', runId: 'run_1' };

function handlers(mode?: 'trust' | 'secure', more: object = {}) {
  const table = new HandlerTable();
  registerProviders(table);
  const log: string[] = [];
  const services = {
    ...(mode ? { settings: { get: () => ({ security: { mode } }) } } : {}),
    ...more,
    accounts: {
      get: (id: string) => id === 'acc_x' ? { id, provider: 'codex', onlyFor: { ref: 'human', at: 1 } }
        : id === 'acc_shared' ? { id, provider: 'codex', onlyFor: { was: 'per_lena000001', at: 1 } } : undefined,
      detect: async () => ({ clis: [], envKeys: [], found: [CODEX], notMine: [{ device: 'dev_laptop000001', name: 'Laptop' }] }),
      useFound: async (key: string, everyone?: boolean) => { log.push(`use ${key}${everyone ? ' for everyone' : ''}`); return { id: 'acc_x' }; },
      remove: async (id: string, options?: { everywhere?: boolean }) => { log.push(`remove ${id}${options?.everywhere ? ' everywhere' : ''}`); },
      declineFound: async (key: string) => { log.push(`decline ${key}`); },
      install: async (provider: string) => { log.push(`install ${provider}`); },
      planPc: (device: string, mine: boolean) => { log.push(`planPc ${device} ${mine}`); },
      add: async (input: { provider: string }) => { log.push(`add ${input.provider}`); return { id: 'acc_x' }; },
      update: (id: string, patch: object) => { log.push(`update ${id} ${JSON.stringify(patch)}`); return { id }; },
    },
  } as unknown as RuntimeServices;
  async function call(method: string, params: unknown, scope: ClientScope): Promise<unknown> {
    const entry = table.get(method)!;
    if (!allowedScope(entry.rule, scope)) throw new WorkforceError('forbidden', 'Not allowed');
    const ctx: HandlerContext = { scope, services, extras: { openPage: () => {} } as unknown as RpcExtras, topics: new Set(), signal: new AbortController().signal, secure: secureScope(scope) };
    return entry.handler(params as never, ctx);
  }
  return { call, log };
}
const forbidden = (promise: Promise<unknown>) => assert.rejects(promise, (error: unknown) => error instanceof WorkforceError && error.code === 'forbidden');

test('use, decline, add again and allowing extra usage are the person\'s click: the window and the secure phone – no agent\'s wf, no script', async () => {
  const { call, log } = handlers();
  assert.deepEqual(await call('accounts.useFound', { key: 'codex:default' }, WINDOW), { id: 'acc_x' });
  assert.deepEqual(await call('accounts.declineFound', { key: 'codex:default' }, PHONE), { ok: true });
  assert.deepEqual(await call('accounts.update', { id: 'acc_x', extraUsage: true }, WINDOW), { id: 'acc_x' });
  assert.deepEqual(log, ['use codex:default', 'decline codex:default', 'update acc_x {"extraUsage":true}']);
  log.length = 0;
  assert.deepEqual(await call('accounts.update', { id: 'acc_x', thisPcOnly: false }, PHONE), { id: 'acc_x' });
  assert.deepEqual(log, ['update acc_x {"thisPcOnly":false}'], 'sharing with the team is the person\'s choice');
  log.length = 0;

  for (const scope of [OWNER, MAIN, AGENT_WF, MCP, PHONE_PLAIN]) {
    for (const [method, params] of [
      ['accounts.useFound', { key: 'codex:default' }],
      ['accounts.declineFound', { key: 'codex:default' }],
      ['accounts.update', { id: 'acc_x', extraUsage: true }],
      ['accounts.update', { id: 'acc_x', thisPcOnly: true }], // whether the team gets a plan: the person's choice either way
      ['accounts.update', { id: 'acc_x', thisPcOnly: false }],
      ['accounts.add', { provider: 'codex', detected: true }],
    ] as const) await forbidden(call(method, params, scope));
  }
  assert.deepEqual(log, [], 'nothing reached the service');

  // Switching it off, and everything else a script may do today, stays open: the person's switch off is never in the way.
  assert.deepEqual(await call('accounts.update', { id: 'acc_x', extraUsage: false }, OWNER), { id: 'acc_x' });
  assert.deepEqual(await call('accounts.update', { id: 'acc_x', enabled: false }, AGENT_WF), { id: 'acc_x' });
  assert.deepEqual(await call('accounts.add', { provider: 'codex' }, WINDOW), { id: 'acc_x' });
  await assert.rejects(call('accounts.useFound', { key: 1 }, WINDOW), (error: unknown) => error instanceof WorkforceError && error.code === 'bad_request');
  await assert.rejects(call('accounts.useFound', { key: 'k', extra: true }, WINDOW), (error: unknown) => error instanceof WorkforceError && error.code === 'bad_request');
});

test('Trust AI mode opens the person\'s click to this company\'s own agents, never to a guest from another PC or company', async () => {
  const { call, log } = handlers('trust', { host: { noScreen: true } }); // a phone: fetching a program there is a click too
  const guest: ClientScope = { kind: 'owner', agentId: 'agt_other000001', guest: true, agentName: 'Other' };
  const clicks = [
    ['accounts.useFound', { key: 'codex:default' }],
    ['accounts.update', { id: 'acc_x', extraUsage: true }],
    ['accounts.install', { provider: 'codex' }],
  ] as const;
  for (const [method, params] of clicks) {
    await assert.rejects(call(method, params, guest), (error: unknown) => error instanceof WorkforceError && error.code === 'forbidden' && /another PC or company/.test(error.message), method);
  }
  assert.deepEqual(log, [], 'nothing reached the service');
  for (const [method, params] of clicks) await call(method, params, AGENT_WF);
  assert.deepEqual(log, ['use codex:default', 'update acc_x {"extraUsage":true}', 'install codex'], 'its own agent does them');
});

test('the offers are this PC\'s person\'s alone: another CEO\'s phone, which works this PC as its own, sees none and answers none (22.12.2026)', async () => {
  // user 1 = this PC's; dev_full00000001 is their phone, dev_ceo000000001 the phone of user 2, a CEO too (devices/phones/scope.ts: 'device' as well)
  const users: Record<string, number> = { dev_pc0000000001: 1, dev_full00000001: 1, dev_ceo000000001: 2 };
  const numbers = { self: () => ({ user: 1 }), deviceByRef: (ref: string) => (ref in users ? { user: users[ref] } : undefined) };
  const CEO_PHONE: ClientScope = { kind: 'device', deviceId: 'dev_ceo000000001', secure: true };
  const UNLISTED: ClientScope = { kind: 'device', deviceId: 'dev_new000000001', secure: true };
  const { call, log } = handlers('trust', { numbers });
  const whole = { clis: [], envKeys: [], found: [CODEX], notMine: [{ device: 'dev_laptop000001', name: 'Laptop' }] };
  for (const scope of [WINDOW, PHONE, UNLISTED]) assert.deepEqual(await call('accounts.detect', {}, scope), whole);
  assert.deepEqual(await call('accounts.detect', {}, CEO_PHONE), { clis: [], envKeys: [], found: [] }, 'the rest of the report stays');
  for (const [method, params] of [
    ['accounts.useFound', { key: 'codex:default' }],
    ['accounts.declineFound', { key: 'codex:default' }],
    ['accounts.planPc', { device: 'dev_laptop000001', mine: true }],
    ['accounts.add', { provider: 'codex', detected: true }],
  ] as const) await forbidden(call(method, params, CEO_PHONE));
  assert.deepEqual(log, [], 'nothing reached the service');
  assert.deepEqual(await call('accounts.add', { provider: 'codex' }, CEO_PHONE), { id: 'acc_x' }, 'a plan they sign in to themselves is no offer');
  assert.deepEqual(await call('accounts.useFound', { key: 'codex:default' }, PHONE), { id: 'acc_x' });
  assert.deepEqual(log, ['add codex', 'use codex:default']);
});
test('the same for another CEO\'s phone that arrives as that person (scope person, role ceo): the table lets it reach no offer, and the check behind it holds alone', async () => {
  const CEO_PERSON: ClientScope = { kind: 'person', personId: 'per_ceo00000001', deviceId: 'dev_ceo000000001', secure: true, role: 'ceo' };
  const { call, log } = handlers('trust', { numbers: { self: () => ({ user: 1 }), deviceByRef: () => ({ user: 2 }) } });
  for (const [method, params] of [
    ['accounts.detect', {}],
    ['accounts.useFound', { key: 'codex:default' }],
    ['accounts.declineFound', { key: 'codex:default' }],
    ['accounts.planPc', { device: 'dev_laptop000001', mine: true }],
    ['accounts.add', { provider: 'codex', detected: true }],
  ] as const) await forbidden(call(method, params, CEO_PERSON));
  assert.deepEqual(log, [], 'nothing reached the service');
  const ctx = { scope: CEO_PERSON, services: {} as RuntimeServices }; // no devices list to ask: the scope says it
  const report = { clis: [], envKeys: [], found: [CODEX], notMine: [{ device: 'dev_laptop000001', name: 'Laptop' }] } as unknown as DetectionReport;
  assert.deepEqual(offersFor(ctx, report), { clis: [], envKeys: [], found: [] });
  assert.throws(() => offersOnly(ctx), (error: unknown) => error instanceof WorkforceError && error.code === 'forbidden');
});

test('a plan of the person\'s other PC is used by the person alone, and only they see the offers: no agent or script in any mode', async () => {
  const key = 'device:dev_laptop000001:claude:plan-1';
  for (const mode of ['trust', 'secure'] as const) {
    const { call, log } = handlers(mode);
    const uses = async (scope: ClientScope): Promise<void> => assert.deepEqual(await call('accounts.useFound', { key }, scope), { id: 'acc_x' });
    for (const scope of [WINDOW, PHONE]) await uses(scope);
    assert.deepEqual(log, [`use ${key}`, `use ${key}`]);
    for (const scope of [OWNER, MAIN, AGENT_WF, MCP, PHONE_PLAIN, PHONE_ASIDE]) await forbidden(call('accounts.useFound', { key }, scope));
    await tapsAgain(call('accounts.useFound', { key }, PHONE_AFTER));
    assert.equal(log.length, 2, mode);
  }
  const report = { clis: [], envKeys: [], found: [CODEX], notMine: [{ device: 'dev_laptop000001', name: 'Laptop' }] } as unknown as DetectionReport;
  const seen = (scope: ClientScope): DetectionReport => offersFor({ scope, services: {} as RuntimeServices }, report);
  assert.deepEqual([seen(WINDOW), seen(PHONE), seen(PHONE_AFTER)], [report, report, report]);
  for (const scope of [OWNER, MAIN, AGENT_WF, MCP, PHONE_ASIDE]) assert.deepEqual(seen(scope), { clis: [], envKeys: [], found: [] });
});

test('Use says for whom, and Remove takes a plan from all the person\'s companies only by their own click: an agent\'s, a script\'s or another CEO\'s stays in this company (23.12.2026)', async () => {
  const users: Record<string, number> = { dev_full00000001: 1, dev_ceo000000001: 2 };
  const ceos = ['human', 'per_lena000001'].map((ref, i) => ({ n: i + 1, ref, role: 'ceo', kind: 'human', status: 'active' }));
  const numbers = {
    self: () => ({ user: 1 }), deviceByRef: (ref: string) => (ref in users ? { user: users[ref] } : undefined),
    users: () => ceos, user: (n: number) => ceos.find(user => user.n === n), userOf: (ref: string) => ceos.find(user => user.ref === ref),
    devices: () => ceos.map(({ n }) => ({ kind: 'pc', user: n })),
  };
  const CEO_PHONE: ClientScope = { kind: 'device', deviceId: 'dev_ceo000000001', secure: true };
  for (const mode of ['trust', 'secure'] as const) {
    const { call, log } = handlers(mode, { numbers });
    for (const everyone of [true, false, null, undefined]) await call('accounts.useFound', { key: 'codex:default', everyone }, WINDOW);
    assert.deepEqual(log.splice(0), ['use codex:default for everyone', 'use codex:default', 'use codex:default', 'use codex:default'], 'for the person alone unless they say everyone');
    const removes = async (scope: ClientScope, params: object, as: string): Promise<void> => {
      await call('accounts.remove', { id: 'acc_x', ...params }, scope);
      assert.deepEqual(log.splice(0), [as], `${mode} ${JSON.stringify(scope)} ${JSON.stringify(params)}`);
    };
    for (const scope of [WINDOW, PHONE]) {
      await removes(scope, { everywhere: true }, 'remove acc_x everywhere');
      await removes(scope, {}, 'remove acc_x');
    }
    for (const scope of [OWNER, MAIN, AGENT_WF, CEO_PHONE, PHONE_ASIDE]) await removes(scope, { everywhere: true }, 'remove acc_x');
    await tapsAgain(call('accounts.remove', { id: 'acc_x', everywhere: true }, PHONE_AFTER));
    assert.deepEqual(log, [], 'removed nowhere: the next tap does all of it');
    await removes(PHONE_AFTER, {}, 'remove acc_x');
    for (const everywhere of [true, false]) {
      await assert.rejects(call('accounts.remove', { id: 'acc_shared', everywhere }, WINDOW), { code: 'forbidden' });
      assert.deepEqual(log, [], 'sharing a plan never gives the other CEO the right to remove it');
    }
  }
});

// ------------------------------------------------------------------ who else gets a used login (U14)

test('a used plan is not shared with the team until the person switches that on; only a plan login has the switch', async () => {
  const h = harness();
  await h.service.detect();
  const used = await h.service.useFound('codex:default');
  assert.equal(used.thisPcOnly, true, 'not shared');
  assert.equal(h.repo.get(used.id)?.thisPcOnly, true, 'stored in its own column');
  assert.equal(h.service.update(used.id, { thisPcOnly: false }).thisPcOnly, undefined, 'shared with the team');
  assert.equal(h.service.update(used.id, { label: 'Codex private' }).thisPcOnly, undefined, 'another change keeps it');
  assert.equal(h.service.update(used.id, { thisPcOnly: true }).thisPcOnly, true, 'and off again');
  assert.equal(harness({ db: h.db }).service.get(used.id)?.thisPcOnly, true, 'also after a restart');

  const k = harness();
  k.repo.save(row('acc_key', { provider: 'anthropic', auth: 'api_key' }));
  assert.throws(() => k.service.update('acc_key', { thisPcOnly: true }), (error: unknown) => error instanceof WorkforceError && error.code === 'bad_request');
  k.repo.save(row('acc_old', { provider: 'claude', auth: 'cli', detected: true }));
  assert.equal(k.service.get('acc_old')?.thisPcOnly, undefined, 'an account that exists stays shared');
});

// ------------------------------------------------------------------ extra usage

const win = (name: string, usedPercent: number, resetsAt?: number): LimitWindow => ({ name, windowMinutes: name.startsWith('5h') ? 300 : 10080, usedPercent, resetsAt });
const plan = (id: string, provider: ProviderId, patch: Partial<Account> = {}): Account => ({
  id, provider, label: id, auth: 'cli', state: 'ok', priority: 0, enabled: true, detected: false, createdAt: T0, ...patch,
});
const full = (extra: boolean, provider: ProviderId = 'claude', patch: Partial<Account> = {}) => plan(`acc_${provider}_${extra ? 'extra' : 'plain'}`, provider, {
  limits: { windows: [win('5h', 100, T0 + HOUR), win('weekly', 80, T0 + 3 * DAY)], readAt: T0 }, ...(extra ? { extraUsage: true } : {}), ...patch,
});
const ids = (accounts: Account[]) => accounts.map((account) => account.id);

test('extra usage: a plan the person allowed it for is not held by a used-up window; without the switch it waits as before', () => {
  const off = full(false);
  const on = full(true);
  assert.equal(blockedUntil(off, T0), T0 + HOUR);
  assert.equal(isHealthy(off, T0), false);
  assert.equal(blockedUntil(on, T0), undefined);
  assert.equal(isHealthy(on, T0), true);
  assert.equal(inOverage(on, T0), true);
  assert.equal(inOverage(off, T0), false, 'not allowed: not in overage');
  assert.equal(inOverage(on, T0 + 2 * HOUR), false, 'the window reset: back inside the plan');
  assert.deepEqual(ids(selectCandidates([off, on], 'claude', T0)), [on.id], 'only the allowed one stays a candidate');
});

test('extra usage: cooling still holds – a turn the provider refused (extra usage not switched on there, its cap reached) waits for the reset', () => {
  const refused = full(true, 'claude', { state: 'cooling', coolingUntil: T0 + 2 * HOUR });
  assert.equal(blockedUntil(refused, T0), T0 + 2 * HOUR);
  assert.deepEqual(ids(selectCandidates([refused], 'claude', T0)), []);
  assert.deepEqual(ids(selectCandidates([refused], 'claude', T0 + 2 * HOUR)), [refused.id], 'free again at the reset');
});

test('extra usage: a plan running on it comes behind every plan with quota left, ahead of nothing it was not ahead of before', () => {
  const fresh = plan('acc_fresh', 'claude', { priority: 5, limits: { windows: [win('5h', 10, T0 + HOUR), win('weekly', 20, T0 + 6 * DAY)], readAt: T0 } });
  const over = full(true, 'claude', { priority: 0, limits: { windows: [win('5h', 10, T0 + HOUR), win('weekly', 100, T0 + DAY)], readAt: T0 } });
  assert.deepEqual(ids(selectCandidates([over, fresh], 'claude', T0)), ['acc_fresh', over.id], 'quota left first, whatever the priority and the reset');
  const sameWeek = plan('acc_inside', 'claude', { priority: 9, limits: { windows: [win('weekly', 50, T0 + 2 * DAY)], readAt: T0 } });
  assert.deepEqual(ids(selectCandidates([over, sameWeek], 'claude', T0)), ['acc_inside', over.id]);
  const inside = full(true, 'claude', { limits: { windows: [win('5h', 10, T0 + HOUR), win('weekly', 30, T0 + 2 * DAY)], readAt: T0 } });
  assert.equal(inOverage(inside, T0), false);
  assert.deepEqual(ids(selectCandidates([inside, fresh], 'claude', T0)), [inside.id, 'acc_fresh'], 'switched on but not used up: ranked like any plan (reset first)');
});

test('extra usage: only a plan login of a provider that has it – a key, a Console-key login and other plan CLIs say why not', () => {
  assert.deepEqual(extraUsageOf(plan('a', 'claude', { plan: 'max' })), { ok: true });
  assert.deepEqual(extraUsageOf(plan('a', 'codex', { plan: 'pro' })), { ok: true });
  assert.deepEqual(extraUsageOf(plan('a', 'claude')), { ok: true }, 'a plan whose tier is not read yet');
  for (const account of [plan('a', 'codex', { plan: 'api' }), plan('a', 'openai', { auth: 'api_key' }), plan('a', 'anthropic', { auth: 'env' }), plan('a', 'ollama', { auth: 'local' }), plan('a', 'gemini-cli'), plan('a', 'copilot'), plan('a', 'kimi-cli')]) {
    const can = extraUsageOf(account);
    assert.equal(can.ok, false, `${account.provider} ${account.auth} ${account.plan ?? ''}`);
    if (!can.ok) assert.match(can.why, /.{30,}/, 'the switch shows a reason');
  }
  // routing never lets a key ride on the flag, even one that got it some other way
  const key = plan('acc_key', 'anthropic', { auth: 'api_key', extraUsage: true, limits: { windows: [win('weekly', 100, T0 + DAY)], readAt: T0 } });
  assert.equal(inOverage(key, T0), false);
  assert.equal(blockedUntil(key, T0), T0 + DAY, 'a key\'s used-up window is not a plan\'s');
});

test('extra usage: off by default, set and cleared through the service, stored in its own column, refused where there is none', async () => {
  const h = harness();
  h.repo.save(row('acc_claude', { provider: 'claude', auth: 'cli', plan: 'max' }));
  h.repo.save(row('acc_key', { provider: 'anthropic', auth: 'api_key' }));
  h.repo.save(row('acc_gem', { provider: 'gemini-cli', auth: 'cli' }));
  assert.equal(h.service.get('acc_claude')?.extraUsage, undefined, 'a new account has it off');

  assert.equal(h.service.update('acc_claude', { extraUsage: true }).extraUsage, true);
  assert.equal(new (h.repo.constructor as new (db: unknown) => typeof h.repo)(h.db).get('acc_claude')?.extraUsage, true, 'the column holds it');
  const restarted = harness({ db: h.db });
  assert.equal(restarted.service.get('acc_claude')?.extraUsage, true, 'also after a restart');
  assert.equal(h.service.update('acc_claude', { label: 'Claude privat' }).extraUsage, true, 'another change keeps it');
  assert.equal(h.service.update('acc_claude', { extraUsage: false }).extraUsage, undefined);

  for (const id of ['acc_key', 'acc_gem']) {
    assert.throws(() => h.service.update(id, { extraUsage: true }), (error: unknown) => error instanceof WorkforceError && error.code === 'bad_request' && error.message.length > 30);
    assert.equal(h.service.get(id)?.extraUsage, undefined, 'nothing stored');
  }
  assert.equal(h.service.update('acc_key', { extraUsage: false }).extraUsage, undefined, 'switching it off is always fine');
});

test('Trust AI mode: an agent of this company does the account steps itself; Secure mode keeps them the person\'s (order 14.12.2026)', async () => {
  const trust = handlers('trust');
  assert.deepEqual(await trust.call('accounts.update', { id: 'acc_x', extraUsage: true }, AGENT_WF), { id: 'acc_x' });
  await forbidden(handlers('secure').call('accounts.update', { id: 'acc_x', extraUsage: true }, AGENT_WF));
});

test('Trust AI mode: a session that names no agent – another company\'s agent\'s `wf --data` here – just does them; Secure mode refuses it in its own words (CEO 20.12.2026)', async () => {
  const trust = handlers('trust');
  for (const scope of [OWNER, MAIN]) {
    assert.deepEqual(await trust.call('accounts.useFound', { key: 'claude:acc_9hkjanxa' }, scope), { id: 'acc_x' });
    assert.deepEqual(await trust.call('accounts.declineFound', { key: 'codex:default' }, scope), { ok: true });
    assert.deepEqual(await trust.call('accounts.add', { provider: 'codex', detected: true }, scope), { id: 'acc_x' });
    assert.deepEqual(await trust.call('accounts.update', { id: 'acc_x', extraUsage: true, thisPcOnly: false }, scope), { id: 'acc_x' });
  }
  assert.equal(trust.log.filter((line) => line.startsWith('use ')).length, 2, 'both reached the service');
  const secure = handlers('secure');
  await assert.rejects(secure.call('accounts.useFound', { key: 'claude:acc_9hkjanxa' }, OWNER), (error: unknown) => error instanceof WorkforceError && error.code === 'forbidden' && /in Secure mode/.test(error.message));
  await forbidden(secure.call('accounts.useFound', { key: 'claude:acc_9hkjanxa' }, { kind: 'owner', agentId: 'agt_felix000001', guest: true })); // a guest gets nothing in Secure mode
  await forbidden(handlers().call('accounts.useFound', { key: 'codex:default' }, OWNER)); // no settings to read a mode from: nothing is opened
  assert.equal(inTrustMode({ services: { settings: { get: () => { throw new Error('settings.json unreadable'); } } } as unknown as RuntimeServices }), false, 'settings that cannot be read open nothing');
  assert.deepEqual(secure.log, []);
});

test('2.1.101: on a phone a program of 160 MB is fetched by the person, in Trust mode also by their agent; on a PC as before', async () => {
  const phone = { host: { noScreen: true } }, pc = { host: {} };
  for (const [mode, host, scope, runs] of [
    ['secure', phone, PHONE, true], ['secure', phone, WINDOW, true], ['secure', phone, OWNER, false], ['secure', phone, AGENT_WF, false],
    ['trust', phone, AGENT_WF, true], ['secure', pc, OWNER, true],
  ] as const) {
    const { call, log } = handlers(mode, host);
    if (runs) await call('accounts.install', { provider: 'claude' }, scope);
    else await forbidden(call('accounts.install', { provider: 'claude' }, scope));
    assert.deepEqual(log, runs ? ['install claude'] : [], `${mode} ${JSON.stringify(scope)}`);
  }
});

test('"It is mine" about another PC opens this PC\'s plans to it: only the person says it, in the window or on the phone, and no agent in any mode (22.12.2026)', async () => {
  for (const mode of ['trust', 'secure'] as const) {
    const { call, log } = handlers(mode);
    assert.deepEqual(await call('accounts.planPc', { device: 'dev_desk00000001', mine: true }, WINDOW), { ok: true });
    assert.deepEqual(await call('accounts.planPc', { device: 'dev_desk00000001', mine: false }, PHONE), { ok: true });
    for (const scope of [OWNER, MAIN, AGENT_WF, MCP, PHONE_PLAIN, PHONE_ASIDE]) await forbidden(call('accounts.planPc', { device: 'dev_desk00000001', mine: true }, scope));
    await tapsAgain(call('accounts.planPc', { device: 'dev_desk00000001', mine: true }, PHONE_AFTER));
    assert.deepEqual(log, ['planPc dev_desk00000001 true', 'planPc dev_desk00000001 false'], mode);
    await assert.rejects(call('accounts.planPc', { device: 'dev_desk00000001' }, WINDOW), (error: unknown) => error instanceof WorkforceError && error.code === 'bad_request');
  }
});
