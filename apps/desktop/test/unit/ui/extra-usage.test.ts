// 17.11.2026 (Konrad task_bgykyzcx): the words of the account row's extra-usage switch and of the offer for a found plan login
// (settings/extra-usage.ts). The cost line says where to enable it at the provider and that it costs money; where a provider has none the switch says why;
// a key or a local server has no such switch at all. The offer says what stays true until "Use": not used, not shared with the company's other PCs.
// Owns: nothing in production.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Account } from '../../../src/shared/model/providers.ts';
import { extraUsageView } from '../../../src/ui/settings/extra-usage.ts';
const plan = (provider: Account['provider'], patch: Partial<Account> = {}): Pick<Account, 'auth' | 'provider' | 'plan' | 'extraUsage'> => ({ auth: 'cli', provider, ...patch });

test('extra usage view: Claude Code and Codex plans carry the switch with their provider\'s own words and where to enable it', () => {
  const claude = extraUsageView(plan('claude', { plan: 'max' }))!;
  assert.deepEqual([claude.label, claude.possible], ['When the plan runs out: continue with paid extra usage', true]);
  assert.match(claude.hint, /^Billed by Claude at API rates.*claude\.ai › Settings › Usage/);
  const claudeOn = extraUsageView(plan('claude', { plan: 'max', extraUsage: true }))!;
  assert.match(claudeOn.hint, /^On: costs money .*billed by Claude at API rates/);

  const codex = extraUsageView(plan('codex', { plan: 'pro' }))!;
  assert.deepEqual([codex.label, codex.possible], ['When the plan runs out: continue with ChatGPT credits', true]);
  assert.match(codex.hint, /Codex Settings › Usage › Credits/);
  assert.match(extraUsageView(plan('codex', { extraUsage: true }))!.hint, /^On: costs money .*billed by OpenAI/);
});
