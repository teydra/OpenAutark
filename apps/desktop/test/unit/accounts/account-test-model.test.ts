// 24.4.67 (10.12.2026): the connection test's turn runs on the model a chat would take (routing/test-model.ts) – a key can be
// allowed small models and refused the one the router picks for the first message.
// Owns: nothing in production. Never uses the network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chatModelFor, listedModels } from '../../../src/runtime/routing/test-model.ts';
import { Priors } from '../../../src/runtime/models/priors.ts';
import { account, agent, setup } from '../models/harness.ts';
import type { Account } from '../../../src/shared/model/providers.ts';

test('the chat\'s model for a lone key: the router\'s pick for the manager, not the cheapest or first listed', async () => {
  const caps = { tools: true };
  const priors = Priors.parse({
    version: 'test-account-test', categories: {},
    models: [
      { match: 'claude-opus-5-5*', name: 'Claude Opus 5.5', tier: 'frontier', relCost: 0.6, smarts: 94, caps },
      { match: 'claude-haiku-5-5*', name: 'Claude Haiku 5.5', tier: 'small', relCost: 0.03, smarts: 74, caps },
    ],
  });
  const h = setup({ priors });
  const konrad = agent('ag_konrad', { name: 'Konrad' });
  const felix = agent('ag_felix', { name: 'Felix', managerId: 'ag_konrad' });
  Object.assign(h.services.org, { list: () => [konrad, felix] });
  const lone: Account = { ...account('test_1', 'anthropic'), auth: 'api_key' };
  const listed = ['claude-haiku-5-5', 'claude-opus-5-5'].map((model) => ({ model, name: model, efforts: ['low' as const, 'medium' as const] }));
  const picked = await chatModelFor(h.services, lone, listedModels(priors, lone, 'anthropic', listed));
  assert.equal(picked?.model, 'claude-opus-5-5');
});
