import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MOONWALK_MODELS } from '../../../src/shared/model/moonwalk.ts';
import type { Account } from '../../../src/shared/model/providers.ts';
import { creditRequest, moonwalkFaster, moonwalkHour, moonwalkModelOptions } from '../../../src/ui/settings/moonwalk-models.ts';

const account = (provider: string, more: Partial<Account> = {}) => ({ id: provider, provider, label: provider, state: 'ok', auth: provider === 'openai' ? 'key' : 'cli', ...more }) as Account;

test('the hint about API credit shows for paid Pro and Business plans only, and never beside a decision model', () => {
  const kind = (...list: Account[]) => moonwalkFaster(list).kind;
  for (const plan of ['prolite', 'pro', 'promax', 'team', 'business', 'self_serve_business_prolite']) assert.equal(kind(account('codex', { plan })), 'credit', plan);
  for (const plan of ['free', 'go', 'plus', 'enterprise', 'edu', 'self_serve_business_usage_based', undefined]) assert.equal(kind(account('codex', { plan })), 'none', String(plan));
  const pro = account('codex', { plan: 'pro' });
  assert.equal(kind(pro, account('openai')), 'key');
  assert.equal(kind(pro, account('openai', { state: 'key_refused' })), 'credit', 'a refused key picks nothing');
  assert.equal(kind(pro, account('openai', { baseUrl: 'https://llm.example.com/v1' })), 'credit', 'another server has no decision model');
  assert.equal(kind(pro, account('openai'), account('copilot')), 'copilot');
  assert.equal(kind(account('codex', { plan: 'pro', state: 'needs_login' })), 'none');
});

test('every model has a name, and a price that follows OpenAI\'s end of promotion', () => {
  const before = Date.UTC(2027, 1, 28), after = Date.UTC(2027, 2, 1);
  assert.deepEqual(moonwalkModelOptions(before).map((one) => one.value), [...MOONWALK_MODELS]);
  assert.deepEqual([moonwalkHour('sol', before), moonwalkHour('sol', after)], ['$4', '$8']);
  assert.match(creditRequest({ email: 'person@example.com' }), /plan \(person@example\.com\).*Don't add a payment method/);
});