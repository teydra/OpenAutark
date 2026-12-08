// 08.12.2026: with paid use off (the default), an ACP plan login (Antigravity, Gemini CLI, Grok Build, Kimi Code) that reports
// no quota windows must still run – its provider bills no extra usage, it stops at its limit. Claude Code and Codex without a
// reading stay locked: their plans can go on on paid extra usage.
import test from 'node:test';
import assert from 'node:assert/strict';
import type { Account } from '../../../src/shared/model/providers.ts';
import { paidCause, withinPlan } from '../../../src/runtime/accounts/paid-lock.ts';

const NOW = 1_000_000;
const off = { get: () => ({ routing: { allowPaidFallback: false } }) };
const plan = (provider: string, extra: Partial<Account> = {}): Account => ({ id: `acc_${provider}`, provider, auth: 'cli', label: provider, enabled: true, priority: 0, createdAt: 0, ...extra } as Account);

test('paid lock: an ACP plan without readings runs; Claude Code and Codex without readings stay locked', () => {
  for (const provider of ['antigravity', 'gemini-cli', 'grok-cli', 'kimi-cli', 'copilot']) {
    assert.equal(paidCause(plan(provider), NOW), undefined, provider);
  }
  for (const provider of ['claude', 'codex']) {
    assert.equal(paidCause(plan(provider), NOW), 'extra_usage_unverified', provider);
  }
  const picked = withinPlan(off, [plan('grok-cli'), plan('claude'), plan('kimi-cli')], NOW).map((account) => account.provider);
  assert.deepEqual(picked, ['grok-cli', 'kimi-cli']);
});

test('paid lock: an ACP plan signed in with an API key still pays per use; a used-up window still waits', () => {
  assert.equal(paidCause(plan('gemini-cli', { plan: 'api' }), NOW), 'pay_per_use');
  const usedUp = plan('antigravity', { limits: { windows: [{ name: 'daily', usedPercent: 100, resetsAt: NOW + 60_000 }] } as Account['limits'] });
  assert.equal(paidCause(usedUp, NOW), 'extra_usage');
});
