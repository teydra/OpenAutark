// 17.11.2026 (Konrad task_bgykyzcx): the words of the account row's extra-usage switch and of the offer for a found plan login
// (settings/extra-usage.ts). The cost line says where to enable it at the provider and that it costs money; where a provider has none the switch says why;
// a key or a local server has no such switch at all. The offer says what stays true until "Use": not used, not shared with the company's other PCs.
// Owns: nothing in production.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Account, FoundLogin } from '../../../src/shared/model/providers.ts';
import { extraUsageView, foundText } from '../../../src/ui/settings/extra-usage.ts';
import { planLabel } from '../../../src/ui/settings/providers.ts';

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

test('extra usage view: where the provider has none the switch is impossible and says why; keys and servers have no such switch', () => {
  for (const provider of ['gemini-cli', 'copilot', 'kimi-cli'] as const) {
    const view = extraUsageView(plan(provider))!;
    assert.equal(view.possible, false, provider);
    assert.equal(view.hint, 'No paid extra usage for this plan – it waits for its reset.', provider);
  }
  const consoleLogin = extraUsageView(plan('claude', { plan: 'api' }))!;
  assert.equal(consoleLogin.possible, false);
  assert.match(consoleLogin.hint, /^Signed in with an API key: billed per use already/);
  for (const account of [{ auth: 'api_key', provider: 'anthropic' }, { auth: 'env', provider: 'openai' }, { auth: 'local', provider: 'ollama' }] as const) {
    assert.equal(extraUsageView({ ...account }), undefined, `${account.provider} ${account.auth}`);
  }
});

test('plan label: the tier as the person knows it; an unknown tier stays as the provider wrote it', () => {
  assert.deepEqual(['max', 'Pro', 'plus', 'free', 'api', 'Ultra', 'Copilot Business', '', undefined].map((plan) => planLabel(plan)), ['Max plan', 'Pro plan', 'Plus plan', 'Free plan', 'API key', 'Ultra plan', 'Copilot Business', undefined, undefined]);
});

test('found rows name the account and source separately, also after Not here', () => {
  const here: FoundLogin = { key: 'codex:default', provider: 'codex', where: 'this-pc' };
  assert.deepEqual(foundText(here, { method: 'ChatGPT' }), { label: 'Codex · ChatGPT', hint: 'CLI on this PC' });
  assert.equal(foundText(here).label, 'Codex', 'no method known');
  const other: FoundLogin = { key: 'claude:acc_lena', provider: 'claude', where: 'other-company', email: 'lena@example.com' };
  assert.deepEqual(foundText(other), { label: 'Claude Code · lena@example.com', hint: 'Autark on this PC' });
  assert.equal(foundText({ ...here, email: other.email }, { method: 'ChatGPT' }).label, 'Codex · lena@example.com');
  assert.deepEqual(foundText({ ...other, company: 'Studio', declined: true }), {
    label: 'Claude Code · lena@example.com', hint: 'Studio · Not used here',
  });
});

test('a plan of the person''s other PC names that PC, and says what to do while it is off', () => {
  const found: FoundLogin = { key: 'device:laptop:claude:acc_lena', provider: 'claude', where: 'other-device', device: 'Laptop', company: 'Studio', email: 'lena@example.com' };
  assert.deepEqual(foundText(found), { label: 'Claude Code · lena@example.com', hint: 'Studio on Laptop' });
  assert.equal(foundText({ ...found, company: undefined }).hint, 'Autark on Laptop', 'no company there runs it now');
  assert.equal(foundText({ ...found, company: undefined, cli: true }).hint, 'CLI on Laptop');
  assert.equal(foundText({ ...found, off: true }).hint, 'Studio on Laptop · Off: turn Laptop on to use it');
});
