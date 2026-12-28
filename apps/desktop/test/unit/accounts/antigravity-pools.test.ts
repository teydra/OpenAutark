// 1.9.5: Google Antigravity counts two weekly pools apart (Claude and GPT; Gemini). An empty one holds only its own
// models: by the stored reading, by a failed turn the reading does not show yet, after a restart, and where an older
// version held the whole account for it. A failure of the whole account still holds it.
// Owns: these assertions only. Never: a real account, engine or network – every reading here is made up.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { blockedUntil, isHealthy, modelOnlyLimit, selectCandidates } from '../../../src/runtime/accounts/candidates.ts';
import { recordAccountFailure, turnAccountFreeAt, turnAccountUsable } from '../../../src/runtime/accounts/failure.ts';
import { CheckReadings } from '../../../src/runtime/accounts/check-result.ts';
import { normalizeAntigravityUsage } from '../../../src/runtime/accounts/limits.ts';
import { includedAgainAt, withinPlan } from '../../../src/runtime/accounts/paid-lock.ts';
import { AccountRepo } from '../../../src/runtime/accounts/repo.ts';
import { limitMessage } from '../../../src/runtime/accounts/try-turn.ts';
import { AccountServiceImpl, type AccountServiceDeps } from '../../../src/runtime/accounts/service.ts';
import { Bus } from '../../../src/runtime/bus.ts';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate } from '../../../src/runtime/db/migrate.ts';
import type { EngineTurnResult } from '../../../src/runtime/engines/types.ts';
import { modelList } from '../../../src/runtime/routing/model-list.ts';
import { orderText } from '../../../src/runtime/tools/builtin/account-steer.ts';
import type { Account, ModelInfo } from '../../../src/shared/model/providers.ts';
import { ManualClock } from '../fakes.ts';
import { agent, standardSetup } from '../models/harness.ts';

const T0 = Date.UTC(2026, 9, 20, 9, 0, 0);
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const GEMINI = 'gemini-4-neon', CLAUDE = 'claude-opus-5-5', GPT = 'gpt-oss-120b';

/** The two groups of `agy usage`: the share used of each week and when it resets. */
function reading(gemini: number, others: number, geminiReset = T0 + 2 * DAY, othersReset = T0 + 5 * DAY) {
  const week = (used: number, reset: number) => [{ window: 'weekly', remaining_fraction: 1 - used / 100, reset_time: new Date(reset).toISOString() }];
  return normalizeAntigravityUsage({ command: { name: 'usage', data: { groups: [
    { name: 'Gemini Models', buckets: week(gemini, geminiReset) }, { name: 'Claude and GPT models', buckets: week(others, othersReset) },
  ] } } }, T0)!;
}

const plan = (patch: Partial<Account> = {}): Account => ({
  id: 'acc_agy', provider: 'antigravity', label: 'Antigravity', auth: 'cli', state: 'ok', priority: 0, enabled: true, detected: false, createdAt: T0, ...patch,
});

/** Which of the three models the account takes now. */
const runs = (account: Account, now = T0) => [GEMINI, CLAUDE, GPT].filter((model) => isHealthy(account, now, model));

function store() {
  const db = new Db(':memory:');
  migrate(db);
  const clock = new ManualClock(T0);
  const unused = () => { throw new Error('not used in this test'); };
  const service = new AccountServiceImpl({
    db, bus: new Bus((error) => { throw error; }), clock, paths: { accounts: 'accounts' }, engines: unused,
    finder: {} as AccountServiceDeps['finder'], supervisor: {} as AccountServiceDeps['supervisor'], secrets: {} as AccountServiceDeps['secrets'],
  });
  /** As after a restart: read from the database again. */
  const stored = () => new AccountRepo(db).get('acc_agy')!;
  const save = (patch: Partial<Account> = {}) => new AccountRepo(db).save(plan(patch));
  const fail = (model: string, result: object) => recordAccountFailure({ accounts: service, clock }, stored(), model, result as EngineTurnResult);
  // Seed the previous version's row directly: a new save already knows cooling is account-wide.
  const legacy = (patch: Partial<Account>) => {
    save({ state: 'cooling', ...patch });
    db.run('UPDATE accounts SET limits = ? WHERE id = ?', [patch.limits ? JSON.stringify(patch.limits) : null, 'acc_agy']);
  };
  return { stored, save, fail, legacy };
}

/** What a turn says at a used-up pool ("Resets in 139h14m29s."). */
const limitFor = (retryAfterMs: number) => ({ stop: 'limit', error: { code: 'rate_limited', message: 'Individual quota reached.', retryAfterMs } });

test('an empty pool holds only its own models, in both directions, until its reset', () => {
  const others = plan({ limits: reading(23, 100) });
  assert.deepEqual(runs(others), [GEMINI]);
  assert.equal(blockedUntil(others, T0, CLAUDE), T0 + 5 * DAY);
  assert.equal(blockedUntil(others, T0), undefined, 'the account as a whole is not held');
  assert.deepEqual(runs(others, T0 + 5 * DAY + 1), [GEMINI, CLAUDE, GPT]);

  const gemini = plan({ limits: reading(100, 23) });
  assert.deepEqual(runs(gemini), [CLAUDE, GPT]);
  assert.equal(blockedUntil(gemini, T0, GEMINI), T0 + 2 * DAY);
  assert.equal(blockedUntil(gemini, T0), undefined);
  assert.deepEqual(runs(gemini, T0 + 2 * DAY + 1), [GEMINI, CLAUDE, GPT]);
  assert.equal(selectCandidates([gemini], 'acp', T0, CLAUDE).length, 1);
  assert.equal(selectCandidates([gemini], 'acp', T0, GEMINI).length, 0);
});

test('both pools empty: nothing runs, and each is back at its own reset', () => {
  const account = plan({ limits: reading(100, 100) });
  assert.deepEqual(runs(account), []);
  assert.equal(blockedUntil(account, T0), T0 + 2 * DAY, 'the account is free again with the first pool');
  assert.deepEqual(runs(account, T0 + 2 * DAY + 1), [GEMINI]);
  assert.deepEqual(runs(account, T0 + 5 * DAY + 1), [GEMINI, CLAUDE, GPT]);
  const models = [GEMINI, CLAUDE].map((model) => ({ id: `antigravity:${model}`, provider: 'antigravity', model, available: true, accounts: [] }) as unknown as ModelInfo);
  assert.equal(turnAccountUsable([account], T0, models), false);
  assert.equal(turnAccountFreeAt([account], T0, models), T0 + 2 * DAY);
});

test('with paid use off, an empty pool locks only its own models', () => {
  const off = { get: () => ({ routing: { allowPaidFallback: false } }) };
  const allowed = (limits: Account['limits'], model?: string) => withinPlan(off, [plan({ limits })], T0, model).length === 1;
  assert.deepEqual([GEMINI, CLAUDE, undefined].map((model) => allowed(reading(100, 23), model)), [false, true, true]);
  assert.deepEqual([GEMINI, CLAUDE, undefined].map((model) => allowed(reading(23, 100), model)), [true, false, true]);
  assert.deepEqual([GEMINI, CLAUDE, undefined].map((model) => allowed(reading(100, 100), model)), [false, false, false]);
  assert.equal(includedAgainAt(plan({ limits: reading(100, 23) }), T0, CLAUDE), undefined);
  assert.equal(includedAgainAt(plan({ limits: reading(23, 100) }), T0, CLAUDE), T0 + 5 * DAY);
  assert.equal(includedAgainAt(plan({ limits: reading(100, 100, T0 + 5 * DAY, T0 + 2 * DAY) }), T0), T0 + 2 * DAY, 'no model named: back with the first pool');
  assert.equal(includedAgainAt(plan({ limits: { ...reading(23, 23), overageUntil: T0 + HOUR } }), T0, GEMINI), T0 + HOUR);
});

test('a failed try without a reset of its own names the reset of the pool its model counts against', () => {
  const said = (limits: Account['limits'], model: string) => limitMessage({ accounts: { get: () => plan({ limits }) } as never, clock: new ManualClock(T0) }, 'acc_agy', {}, model);
  const both = reading(100, 100, T0 + 2 * HOUR, T0 + 4 * HOUR);
  assert.notEqual(said(both, GEMINI), said(both, CLAUDE));
  assert.equal(said(both, GEMINI), said(reading(100, 23, T0 + 2 * HOUR), GEMINI));
  assert.equal(said(reading(100, 23), CLAUDE), 'Plan limit reached', 'the other pool\'s reset is not this one\'s');
});

test('a limit the stored reading does not show yet holds the pool of the model that ran, not the account, also after a restart', () => {
  for (const [model, left] of [[CLAUDE, [GEMINI]], [GEMINI, [CLAUDE, GPT]]] as const) {
    const s = store();
    s.save({ limits: reading(90, 90) });
    assert.equal(s.fail(model, limitFor(139 * HOUR)), 'limit');
    const account = s.stored();
    assert.deepEqual([account.state, account.coolingUntil], ['ok', undefined]);
    assert.deepEqual(runs(account), left, model);
    assert.equal(blockedUntil(account, T0, model), T0 + 139 * HOUR);
  }
  const short = store();
  short.save({ limits: reading(23, 23) });
  short.fail(CLAUDE, limitFor(2 * HOUR));
  assert.equal(short.stored().limits!.windows.find((window) => window.name === '5h-claude-and-gpt')?.resetsAt, T0 + 2 * HOUR);
  assert.deepEqual(runs(short.stored()), [GEMINI]);
});

const daily = (perModel: boolean) => ({ stop: 'limit', error: { code: 'rate_limited', message: 'Daily quota.', retryAfterMs: 8 * HOUR, details: { quota: { daily: true, perModel, resetsAt: T0 + 8 * HOUR } } } });

test('an explicit account daily quota overrides the pool inference without replacing either week', () => {
  for (const others of [23, 100]) {
    const s = store();
    const limits = reading(23, others);
    s.save({ limits });
    s.fail(CLAUDE, daily(false));
    const account = s.stored();
    assert.deepEqual(runs(account), []);
    assert.deepEqual(account.limits!.windows, [...limits.windows, { name: '1d', windowMinutes: 1440, usedPercent: 100, resetsAt: T0 + 8 * HOUR }]);
    assert.deepEqual(runs(account, T0 + 8 * HOUR), others === 100 ? [GEMINI] : [GEMINI, CLAUDE, GPT]);
  }
  const s = store();
  s.save({ limits: reading(23, 23) });
  s.fail(CLAUDE, daily(true));
  assert.deepEqual(runs(s.stored()), [GEMINI, GPT]);
});

test('a stored plain 1d window alone applies to every pool, including in the paid lock', () => {
  const limits = reading(23, 23);
  limits.windows.push({ name: '1d', windowMinutes: 1440, usedPercent: 100, resetsAt: T0 + HOUR });
  const account = plan({ limits });
  assert.deepEqual(runs(account), []);
  assert.equal(modelOnlyLimit(account, T0, GEMINI), false);
  assert.equal(blockedUntil(account, T0), T0 + HOUR);
  assert.equal(withinPlan(undefined, [account], T0, GPT).length, 0);
  assert.deepEqual(runs(account, T0 + HOUR), [GEMINI, CLAUDE, GPT]);
});

test('a new overload remains global across restart even beside an exhausted pool resetting in 3–7 minutes', () => {
  for (const minutes of [3, 5, 7]) {
    const s = store();
    s.save({ limits: reading(23, 100, T0 + DAY, T0 + minutes * 60_000) });
    s.fail(GEMINI, { stop: 'error', error: { code: 'unavailable', message: 'The model is overloaded.' } });
    const account = s.stored();
    assert.equal(account.coolingUntil, T0 + 5 * 60_000);
    assert.deepEqual(runs(account), []);
    assert.deepEqual(runs(account, T0 + 5 * 60_000), minutes > 5 ? [GEMINI] : [GEMINI, CLAUDE, GPT]);
  }
});

test('a fresh All models reading replaces the previous two pools, even after the scoped window expires', () => {
  const all = normalizeAntigravityUsage({ command: { name: 'usage', data: { groups: [
    { name: 'All models', buckets: [{ window: 'weekly', remaining_fraction: 0, reset_time: new Date(T0 + DAY).toISOString() }] },
  ] } } }, T0 + 1)!;
  const checks = new CheckReadings();
  for (const reset of [T0, T0 + DAY]) {
    const previous = plan({ limits: reading(23, 23, T0 + DAY, reset) });
    const account = checks.after(previous, { state: 'ok', limits: all }, true, T0 + 1)!;
    assert.deepEqual(runs(account, T0 + 1), []);
    assert.equal(withinPlan(undefined, [account], T0 + 1, CLAUDE).length, 0);
    assert.deepEqual(account.limits!.windows, all.windows);
    const cached = checks.after(account, { state: 'ok', limits: previous.limits }, true, T0 + 2)!;
    assert.deepEqual(runs(cached, T0 + 2), [], 'an older reading cannot put the pool marker back');
    assert.deepEqual(runs(account, T0 + DAY), [GEMINI, CLAUDE, GPT]);
  }
});

test('a limit the reading already shows cools nothing', () => {
  const s = store();
  s.save({ limits: reading(23, 100) });
  s.fail(CLAUDE, limitFor(5 * DAY));
  assert.deepEqual([s.stored().state, s.stored().coolingUntil], ['ok', undefined]);
  assert.deepEqual(runs(s.stored()), [GEMINI]);
});

test('a hold an older version stored for the whole account because of one pool is narrowed to that pool', () => {
  for (const [limits, until, left] of [[reading(23, 100), T0 + 5 * DAY, [GEMINI]], [reading(100, 23), T0 + 2 * DAY, [CLAUDE, GPT]], [reading(100, 100), T0 + 5 * DAY, []]] as const) {
    const s = store();
    s.legacy({ coolingUntil: until + 20_000, limits }); // "resets in …" never lands on the reading's second
    assert.deepEqual([s.stored().state, s.stored().coolingUntil], ['ok', undefined]);
    assert.deepEqual(runs(s.stored()), left);
  }
});

test('a hold that cannot be traced to one pool stays', () => {
  const kept: Array<[string, Partial<Account>]> = [
    ['it ends at no pool\'s reset', { limits: reading(23, 100), coolingUntil: T0 + HOUR }],
    ['both pools reset then', { limits: reading(100, 100, T0 + DAY, T0 + DAY), coolingUntil: T0 + DAY }],
    ['the pool is not used up', { limits: reading(23, 99), coolingUntil: T0 + 5 * DAY }],
    ['no reading', { coolingUntil: T0 + DAY }],
    ['a turn\'s daily window names no pool', { limits: { readAt: T0, windows: [...reading(23, 23).windows, { name: '1d', windowMinutes: 1440, usedPercent: 100, resetsAt: T0 + HOUR }] }, coolingUntil: T0 + HOUR }],
    ['one group only: the whole plan\'s', { limits: { readAt: T0, windows: [{ name: 'weekly', windowMinutes: 10080, usedPercent: 100, resetsAt: T0 + DAY }] }, coolingUntil: T0 + DAY }],
  ];
  for (const [why, patch] of kept) {
    const s = store();
    s.legacy(patch);
    assert.equal(s.stored().coolingUntil, patch.coolingUntil, why);
    assert.deepEqual(runs(s.stored()), [], why);
  }
});

test('a failure of the whole account still holds every model', () => {
  const overload = store();
  overload.save({ limits: reading(23, 100) });
  overload.fail(GEMINI, { stop: 'error', error: { code: 'unavailable', message: 'The model is overloaded.' } });
  assert.equal(overload.stored().state, 'cooling');
  assert.deepEqual(runs(overload.stored()), []);

  const refused = store();
  refused.save({ limits: reading(23, 23) });
  refused.fail(GEMINI, { stop: 'error', error: { code: 'unavailable', message: 'Refused.', details: { billing: true } } });
  assert.ok(refused.stored().hold);

  const signedOut = plan({ state: 'needs_login', limits: reading(23, 23) });
  for (const model of [GEMINI, CLAUDE]) {
    assert.equal(selectCandidates([refused.stored()], 'acp', T0, model).length, 0);
    assert.equal(selectCandidates([signedOut], 'acp', T0, model).length, 0);
  }
});

test('models.list and the account order show the two pools apart', async () => {
  const h = await standardSetup();
  h.accounts.upsert(plan({ limits: reading(23, 100) }), false);
  const line = modelList({ services: h.services, agent: agent('ag_ada') }).split('\n').find((row) => row.startsWith('- acc_agy ')) ?? '';
  assert.match(line, / · Gemini: 77% left · week resets [^·]+ · Claude and GPT: 0% left · week resets [^·]+ · held until /);
  assert.equal(line.match(/held until/g)?.length, 1);
  assert.match(orderText([plan({ limits: reading(23, 100) })], {}, T0), /Gemini 77 % left, Claude and GPT 0 % left/);
});
