// 09.12.2026 (task 3.4.47, Konrad; Stanislaus wants his Claude plans' API credits to carry the work once the plans run out):
// a key with plan credits whose organisation has no payment method (Account.prepaidOnly) serves under the hard cost lock
// (routing.allowPaidFallback false) only once every plan is out of included quota – never ahead of a plan, never for a job
// marked no-paid, and a used-up balance stops it; a plain pay-per-use key and a credits key without the mark stay locked;
// with paid use on nothing changes. One rule (accounts/paid-lock.ts paidCause + plansLeft), asked by the pool, the dispatcher's
// gate, the check before every call and the helper lane; the mark is stored and set through accounts.update's service path.
// Owns: these assertions only. Never: real engines, keys or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { assertChargeAllowed, isPaidLock, paidCause, plansLeft, plansLeftOf, withinPlan } from '../../../src/runtime/accounts/paid-lock.ts';
import { buildPool } from '../../../src/runtime/routing/pool.ts';
import { selectCandidates } from '../../../src/runtime/accounts/candidates.ts';
import { recordAccountFailure } from '../../../src/runtime/accounts/failure.ts';
import { creditError } from '../../../src/runtime/engines/http/common.ts';
import { runOnce } from '../../../src/runtime/decision/engine-runner.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { EngineTurnResult } from '../../../src/runtime/engines/types.ts';
import type { Account, EngineId, ModelInfo, ProviderId } from '../../../src/shared/model/providers.ts';
import { harness, row } from './harness.ts';

const NOW = Date.UTC(2026, 11, 9, 16, 0, 0);
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

function account(id: string, provider: ProviderId, patch: Partial<Account> = {}): Account {
  return {
    id, provider, label: id, auth: provider === 'codex' || provider === 'claude' ? 'cli' : 'api_key',
    state: 'ok', priority: 0, enabled: true, detected: false, createdAt: NOW, ...patch,
  };
}
const reading = (used: number) => ({ readAt: NOW, windows: [{ name: '5h', windowMinutes: 300, usedPercent: used, resetsAt: NOW + 3 * HOUR }, { name: 'weekly', windowMinutes: 10_080, usedPercent: used, resetsAt: NOW + 3 * DAY }] });
const withQuota = (id: string, provider: ProviderId) => account(id, provider, { plan: 'max', limits: reading(20) });
const usedUp = (id: string, provider: ProviderId) => account(id, provider, { plan: 'max', limits: reading(100) });
const cooling = (id: string, provider: ProviderId) => account(id, provider, { plan: 'max', state: 'cooling', coolingUntil: NOW + HOUR, limits: reading(40) });

const prepaid = account('acc_prepaid', 'anthropic', { credits: true, prepaidOnly: true, priority: 5 });
const credits = account('acc_credits', 'anthropic', { credits: true });
const plain = account('acc_plain', 'anthropic', { priority: -1 });
const off = { get: () => ({ routing: { allowPaidFallback: false } }) };
const on = { get: () => ({ routing: { allowPaidFallback: true } }) };

function model(provider: ProviderId, id: string, engine: EngineId): ModelInfo {
  return { id: `${provider}:${id}`, provider, model: id, name: id, engine, efforts: ['medium'], caps: {}, tier: 'frontier', relCost: 0.6, strengths: { coding: 0.5 }, available: true, accounts: [] };
}
const MODELS = [model('anthropic', 'claude-opus-5-5', 'anthropic'), model('claude', 'claude-opus-5-5', 'claude'), model('codex', 'gpt-6.1-sol', 'codex')];

/** The pool's entries and the accounts it holds back, as `model@accounts` and `account:cause`. */
function pool(accounts: Account[], settings = off) {
  const s = {
    settings, clock: { now: () => NOW },
    accounts: { candidates: (engine: EngineId, name?: string) => selectCandidates(accounts, engine, NOW, name), list: () => accounts },
    engines: { get: () => ({ caps: { structured: true } }) },
  } as unknown as RuntimeServices;
  const built = buildPool({ s, models: MODELS, category: 'coding', policy: { avoid: [] } });
  return {
    entries: built.entries.map((entry) => `${entry.model.id}@${entry.accounts.map((item) => item.id).join('+')}`),
    locked: built.lockedFor(MODELS[0]).map(({ account: item, cause }) => `${item.id}:${cause}`),
  };
}

test('the rule: a prepaid-only credits key waits while any plan has quota left, serves once none has, and the mark means nothing without credits', () => {
  assert.equal(paidCause(prepaid, NOW), 'plan_first', 'unknown whether a plan has quota: locked');
  assert.equal(paidCause(prepaid, NOW, undefined, true), 'plan_first');
  assert.equal(paidCause(prepaid, NOW, undefined, false), undefined);
  assert.equal(paidCause(credits, NOW, undefined, false), 'extra_usage_unverified', 'credits without the mark: as before');
  assert.equal(paidCause(plain, NOW, undefined, false), 'pay_per_use');
  assert.equal(paidCause({ ...plain, prepaidOnly: true }, NOW, undefined, false), 'pay_per_use', 'the mark without credits: still a paying key');

  assert.equal(plansLeft([withQuota('acc_cc', 'claude'), prepaid], NOW), true);
  assert.equal(plansLeft([usedUp('acc_cc', 'claude'), cooling('acc_codex', 'codex'), prepaid, credits, plain], NOW), false);
  assert.equal(plansLeft([withQuota('acc_codex', 'codex'), usedUp('acc_cc', 'claude')], NOW), true, 'every plan, any provider: a Codex plan with quota holds a Claude key back');
  assert.equal(plansLeft([{ ...withQuota('acc_cc', 'claude'), enabled: false }], NOW), false, 'a switched-off plan (also one on hold) is no plan left');
  assert.equal(plansLeft([{ ...withQuota('acc_cc', 'claude'), state: 'needs_login' }], NOW), false, 'a signed-out plan neither');
  assert.equal(plansLeft([account('acc_cc', 'claude', { plan: 'max' })], NOW), false, 'a plan without a reading cannot run under the lock either');
  assert.equal(plansLeft([credits, prepaid], NOW), false, 'credits keys are no plan of their own');
  assert.equal(plansLeftOf(undefined, NOW), true, 'no list: locked');
  assert.equal(plansLeftOf({ list: () => { throw new Error('db closed'); } }, NOW), true, 'a list that fails: locked');
});

test('(a) paid use off and a plan with quota: the plan serves, the prepaid key is held back – in the pool and in the check before the call', () => {
  const plan = withQuota('acc_cc', 'claude');
  const all = [plan, prepaid, credits, plain];
  const seen = pool(all);
  assert.deepEqual(seen.entries, ['claude:claude-opus-5-5@acc_cc']);
  assert.deepEqual(seen.locked.sort(), ['acc_credits:extra_usage_unverified', 'acc_plain:pay_per_use', 'acc_prepaid:plan_first']);
  assert.throws(() => assertChargeAllowed(off, prepaid, 'turn', { now: NOW, plansLeft: plansLeft(all, NOW) }),
    (error: Error & { details?: Record<string, unknown> }) => isPaidLock(error) && error.details?.cause === 'plan_first' && /only once every plan is out of quota/.test(error.message));
  assert.deepEqual(withinPlan(off, all, NOW, undefined, plansLeft(all, NOW)).map((item) => item.id), ['acc_cc']);
});

test('(b) every plan used up or cooling: the prepaid key serves; a pay-per-use key and a credits key without the mark stay locked', () => {
  const all = [usedUp('acc_cc', 'claude'), cooling('acc_codex', 'codex'), prepaid, credits, plain];
  const seen = pool(all);
  assert.deepEqual(seen.entries, ['anthropic:claude-opus-5-5@acc_prepaid']);
  assert.deepEqual(seen.locked.sort(), ['acc_credits:extra_usage_unverified', 'acc_plain:pay_per_use']);
  assert.doesNotThrow(() => assertChargeAllowed(off, prepaid, 'turn', { now: NOW, plansLeft: plansLeft(all, NOW) }));
  assert.throws(() => assertChargeAllowed(off, prepaid, 'turn', { now: NOW }), isPaidLock, 'a caller that cannot see the plans keeps it locked');
  for (const other of [credits, plain]) assert.throws(() => assertChargeAllowed(off, other, 'turn', { now: NOW, plansLeft: false }), isPaidLock, other.id);
  assert.deepEqual(withinPlan(off, [prepaid, credits, plain], NOW, undefined, false).map((item) => item.id), ['acc_prepaid'], 'the pickers (media, speech …) by the same rule');
  // paid use on: nothing changes – every key competes as before, the plan-credits keys before the paying one
  assert.deepEqual(pool([withQuota('acc_cc', 'claude'), prepaid, credits, plain], on).entries.sort(),
    ['anthropic:claude-opus-5-5@acc_credits+acc_prepaid+acc_plain', 'claude:claude-opus-5-5@acc_cc']);
});

test('(c) a job marked no-paid never uses it: the helper lane without settings refuses it although every plan is out', async () => {
  const all = [usedUp('acc_cc', 'claude'), prepaid];
  const ran: string[] = [];
  const deps = (settings: typeof off | undefined) => ({
    ...(settings ? { settings } : {}), clock: { now: () => NOW }, paths: { temp: mkdtempSync(path.join(tmpdir(), 'prepaid-')) },
    accounts: { get: (id: string) => all.find((item) => item.id === id), list: () => all },
    engines: { get: () => ({ run: async (input: { account: Account }) => { ran.push(input.account.id); return { text: 'ok', stop: 'done' } as EngineTurnResult; } }) },
  }) as unknown as Parameters<typeof runOnce>[0];
  const turn = { system: 'Answer.', input: [{ type: 'text' as const, text: 'Is one plus one two?' }], signal: new AbortController().signal };
  const target = { account: prepaid, model: 'claude-opus-5-5', effort: 'low' as const };
  // createEngineRunner runs a job with allowPaid false without settings (decision/engine-runner.ts)
  await assert.rejects(runOnce(deps(undefined), 'anthropic', target, turn), isPaidLock);
  assert.deepEqual(ran, []);
  assert.equal(paidCause(prepaid, NOW) !== undefined, true, 'and the route is told to leave it out (its list of paid accounts asks without plansLeft)');
  // the same call under the person's setting (paid use off), every plan out: it runs
  assert.equal((await runOnce(deps(off), 'anthropic', target, turn)).stop, 'done');
  assert.deepEqual(ran, ['acc_prepaid']);
});

test('(d) the balance is used up: "credit balance is too low" cools the key for a day, and nothing paid takes over', () => {
  let all = [usedUp('acc_cc', 'claude'), prepaid, plain];
  assert.deepEqual(pool(all).entries, ['anthropic:claude-opus-5-5@acc_prepaid'], 'it serves while it holds credits');
  const accounts = {
    get: (id: string) => all.find((item) => item.id === id),
    markLimited: (id: string, until: number) => { all = all.map((item) => (item.id === id ? { ...item, state: 'cooling' as const, coolingUntil: until } : item)); },
    markUnavailable: () => false,
  };
  const result = { stop: 'limit', error: creditError() } as unknown as EngineTurnResult;
  assert.equal(recordAccountFailure({ accounts, clock: { now: () => NOW } } as never, prepaid, 'claude-opus-5-5', result), 'limit');
  assert.equal(all.find((item) => item.id === 'acc_prepaid')?.coolingUntil, NOW + DAY);
  assert.match(creditError().message, /credit of this key is used up/, 'its words say what happened – no payment problem');
  assert.deepEqual(pool(all), { entries: [], locked: ['acc_plain:pay_per_use'] }, 'the work waits for a plan; the paying key stays out');
});

test('store: the mark goes only with plan credits, is stored in its column and goes when the credits are switched off', () => {
  const h = harness();
  h.repo.save(row('acc_key', { provider: 'anthropic', auth: 'api_key' }));
  assert.throws(() => h.service.update('acc_key', { prepaidOnly: true }), (error: { code?: string }) => error.code === 'bad_request');
  assert.equal(h.service.update('acc_key', { credits: true, prepaidOnly: true }).prepaidOnly, true, 'both at once');
  assert.equal(h.repo.get('acc_key')?.prepaidOnly, true, 'stored in the table (migration 136)');
  assert.equal(h.service.update('acc_key', { label: 'Console' }).prepaidOnly, true, 'another change keeps it');
  assert.equal('prepaidOnly' in h.service.update('acc_key', { prepaidOnly: false }), false);
  h.service.update('acc_key', { prepaidOnly: true });
  assert.equal('prepaidOnly' in h.service.update('acc_key', { credits: false }), false, 'no credits, no mark');
  assert.equal('prepaidOnly' in h.repo.get('acc_key')!, false);
});
