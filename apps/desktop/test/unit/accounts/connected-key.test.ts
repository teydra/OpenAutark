// 2.1.381 (31.12.2026): an API key is connected to be used. Whoever connects it, wherever, it works at once while paid use is
// off, for agents' work, pictures, speech and hearing alike; "not this one" is its switch in Settings › Models. Until then a key
// waited for a second click of the person, so a connected credit lay unused without a word.
// Owns: these assertions only. Never: a real key, provider or account.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assertChargeAllowed, costCause, paidCause, withinPlan } from '../../../src/runtime/accounts/paid-lock.ts';
import { AccountRepo } from '../../../src/runtime/accounts/repo.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate } from '../../../src/runtime/db/migrate.ts';
import type { RpcExtras } from '../../../src/runtime/rpc/extras.ts';
import { register as registerProviders } from '../../../src/runtime/rpc/handlers/providers.ts';
import { HandlerTable, secureScope, type HandlerContext } from '../../../src/runtime/rpc/table.ts';
import type { ClientScope } from '../../../src/shared/api/protocol.ts';
import type { Account } from '../../../src/shared/model/providers.ts';
import { harness, row } from './harness.ts';

const WINDOW: ClientScope = { kind: 'owner', person: true };
const PHONE: ClientScope = { kind: 'device', deviceId: 'dev_full00000001', secure: true };
const AGENT_WF: ClientScope = { kind: 'owner', person: true, agentId: 'agt_felix000001' };
const KEY = 'sk-ant-test-0123456789abcdef';
const OTHER = 'sk-ant-test-fedcba9876543210';
const OFF = { get: () => ({ routing: { allowPaidFallback: false } }) };

/** The real account service behind the real handlers, called as `scope`. */
function world(env: NodeJS.ProcessEnv = {}) {
  const h = harness({ env });
  const table = new HandlerTable();
  registerProviders(table);
  const services = { accounts: h.service, settings: { get: () => ({ security: { mode: 'trust' }, routing: { allowPaidFallback: false } }) } } as unknown as RuntimeServices;
  const call = async (scope: ClientScope, method: string, params: object): Promise<Account> => {
    const ctx: HandlerContext = { scope, services, extras: { openPage: () => {} } as unknown as RpcExtras, topics: new Set(), signal: new AbortController().signal, secure: secureScope(scope) };
    const answer = await table.get(method)!.handler(params as never, ctx) as Account;
    await h.settle();
    return h.repo.get(answer.id)!;
  };
  return { ...h, call, works: (account: Account) => paidCause(h.repo.get(account.id), h.clock.now()) === undefined };
}

test('a key works from the moment it is connected, by the person, on the phone and by an agent, also after another key took its place', async () => {
  for (const scope of [WINDOW, PHONE, AGENT_WF]) {
    const w = world();
    const added = await w.call(scope, 'accounts.add', { provider: 'anthropic', apiKey: KEY });
    assert.deepEqual([added.enabled, w.works(added)], [true, true]);
    assert.equal(w.works(await w.call(scope, 'accounts.update', { id: added.id, apiKey: OTHER })), true);
  }
  const w = world({ ANTHROPIC_API_KEY: KEY });
  const env = await w.call(WINDOW, 'accounts.add', { provider: 'anthropic', envVar: 'ANTHROPIC_API_KEY' });
  assert.deepEqual([env.auth, w.works(env)], ['env', true], 'a key variable of this PC the same');
});

test('switched off at the key stays off until somebody switches it on', async () => {
  const w = world();
  const { id } = await w.call(WINDOW, 'accounts.add', { provider: 'anthropic', apiKey: KEY });
  assert.equal((await w.call(WINDOW, 'accounts.update', { id, enabled: false })).enabled, false);
  assert.equal((await w.call(WINDOW, 'accounts.update', { id, label: 'Research' })).enabled, false);
  assert.equal((await w.call(PHONE, 'accounts.update', { id, enabled: true })).enabled, true);
});

test('a key saved before this version, that waited for the click, works after the update; one switched off stays off', () => {
  const db = new Db(':memory:');
  migrate(db, { until: 152 });
  for (const [id, enabled] of [['acc_old', 1], ['acc_off', 0]] as const) {
    db.run(`INSERT INTO accounts (id, provider, label, auth, secret_id, state, priority, enabled, detected, created_at) VALUES ('${id}', 'anthropic', 'Anthropic', 'api_key', 'sec_${id}', 'ok', 0, ${enabled}, 0, 1)`);
  }
  migrate(db);
  const repo = new AccountRepo(db);
  assert.deepEqual([repo.get('acc_old')!.enabled, paidCause(repo.get('acc_old'), 2)], [true, undefined]);
  assert.equal(repo.get('acc_off')!.enabled, false);
});

test('what the lock still holds back: a CLI signed in with an API key, a plan past its quota, an unknown sign-in – and a call that may never pay stays off keys', () => {
  const key = row('acc_key', { provider: 'openai', auth: 'api_key', secretId: 'sec_1' });
  const cli = row('acc_cli', { provider: 'codex', auth: 'cli', plan: 'api' });
  const plan = row('acc_plan', { provider: 'codex', auth: 'cli', plan: 'pro', limits: { readAt: 1, windows: [{ name: 'week', windowMinutes: 10080, usedPercent: 100, resetsAt: 9_000 }] } });
  assert.deepEqual([key, cli, plan].map((account) => paidCause(account, 2)), [undefined, 'pay_per_use', 'extra_usage']);
  assert.deepEqual([key, cli, plan].map((account) => costCause(account, 2)), ['pay_per_use', 'pay_per_use', 'extra_usage'], 'what it costs is known all the same: plans go first');
  assert.equal(paidCause({ ...key, auth: 'magic' as never }, 2), 'unclassified');
  assert.deepEqual(withinPlan(OFF, [key, cli, plan], 2).map((account) => account.id), ['acc_key']);
  assert.doesNotThrow(() => assertChargeAllowed(OFF, key, 'turn', { now: 2 }));
  assert.throws(() => assertChargeAllowed(OFF, cli, 'turn', { now: 2 }), /paid_fallback_off/);
  assert.throws(() => assertChargeAllowed(OFF, key, 'glance', { now: 2, free: true }), /paid_fallback_off/);
});
