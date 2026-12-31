// 3.4.47: a key with plan credits whose organisation has no payment method (Account.prepaidOnly) cannot spend beyond what it
// holds: it costs nothing beyond the plan (costCause). Since 31.12.2026 the paid lock holds no connected key (paidCause);
// routing takes them after the plans (shared/model/account-order.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { costCause, paidCause, withinPlan, assertChargeAllowed } from '../../../src/runtime/accounts/paid-lock.ts';
import { compareAccounts } from '../../../src/shared/model/account-order.ts';
import { recordAccountFailure } from '../../../src/runtime/accounts/failure.ts';
import { creditError } from '../../../src/runtime/engines/http/common.ts';
import type { EngineTurnResult } from '../../../src/runtime/engines/types.ts';
import type { Account, ProviderId } from '../../../src/shared/model/providers.ts';
const NOW = Date.UTC(2026, 11, 9, 16, 0, 0);
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

function account(id: string, provider: ProviderId, patch: Partial<Account> = {}): Account {
  return {
    id, provider, label: id, auth: provider === 'codex' || provider === 'claude' ? 'cli' : 'api_key',
    state: 'ok', priority: 0, enabled: true, detected: false, createdAt: NOW, ...patch,
  };
}
const reading = (used: number) => ({ readAt: NOW, accountWideReadAt: { '5h': NOW, weekly: NOW }, windows: [{ name: '5h', windowMinutes: 300, usedPercent: used, resetsAt: NOW + 3 * HOUR }, { name: 'weekly', windowMinutes: 10_080, usedPercent: used, resetsAt: NOW + 3 * DAY }] });
const withQuota = (id: string, provider: ProviderId) => account(id, provider, { plan: 'max', limits: reading(20) });
const usedUp = (id: string, provider: ProviderId) => account(id, provider, { plan: 'max', limits: reading(100) });

const prepaid = account('acc_prepaid', 'anthropic', { credits: true, prepaidOnly: true, priority: 5 });
const credits = account('acc_credits', 'anthropic', { credits: true });
const plain = account('acc_plain', 'anthropic', { priority: -1 });
const off = { get: () => ({ routing: { allowPaidFallback: false } }) };

test('only a prepaid-only credits key costs nothing beyond the plan; the lock holds none of the keys', () => {
  assert.equal(costCause(prepaid, NOW), undefined);
  assert.equal(costCause(credits, NOW), 'extra_usage_unverified');
  assert.equal(costCause(plain, NOW), 'pay_per_use');
  assert.equal(costCause({ ...plain, prepaidOnly: true }, NOW), 'pay_per_use', 'the mark means nothing without credits');
  for (const key of [prepaid, credits, plain]) {
    assert.equal(paidCause(key, NOW), undefined, key.id);
    assert.doesNotThrow(() => assertChargeAllowed(off, key, 'turn', { now: NOW }), key.id);
  }
});

test('paid use off: the plan first, then the keys; the used-up plan stays out', () => {
  const all = [plain, prepaid, credits, usedUp('acc_used', 'claude'), withQuota('acc_cc', 'claude')];
  const allowed = withinPlan(off, all, NOW).sort((a, b) => compareAccounts(a, b, NOW)).map((item) => item.id);
  assert.equal(allowed[0], 'acc_cc');
  assert.deepEqual(allowed.slice(1).sort(), ['acc_credits', 'acc_plain', 'acc_prepaid']);
  assert.equal(allowed.at(-1), 'acc_plain', 'credits before a key billed per use');
});
test('the balance is used up: "credit balance is too low" cools the key for a day, and the other key can take over', () => {
  let all = [usedUp('acc_cc', 'claude'), prepaid, plain];
  const accounts = {
    get: (id: string) => all.find((item) => item.id === id),
    markLimited: (id: string, until: number) => { all = all.map((item) => (item.id === id ? { ...item, state: 'cooling' as const, coolingUntil: until } : item)); },
    markUnavailable: () => false,
  };
  const result = { stop: 'limit', error: creditError() } as unknown as EngineTurnResult;
  assert.equal(recordAccountFailure({ accounts, clock: { now: () => NOW } } as never, prepaid, 'claude-opus-5-5', result), 'limit');
  assert.equal(all.find((item) => item.id === 'acc_prepaid')?.coolingUntil, NOW + DAY);
  assert.match(creditError().message, /credit of this key is used up/, 'its words say what happened – no payment problem');
  assert.deepEqual(withinPlan(off, all, NOW, 'claude-opus-5-5').map((item) => item.id).filter((id) => id !== 'acc_cc'), ['acc_prepaid', 'acc_plain']);
});
