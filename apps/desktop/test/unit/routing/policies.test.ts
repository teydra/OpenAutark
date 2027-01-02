// Model policies: set and read back for the global and agent scopes (no chat scope since 15.12.2026), validation (B-083: pinBy)
// and the PolicyApi factory.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agent, setup } from '../models/harness.ts';
import { createPolicyApi, effectivePolicy, setPolicy } from '../../../src/runtime/routing/policies.ts';

test('the PolicyApi sets an agent\'s policy and refuses a chat scope; a chat carries no model choice', () => {
  const h = setup();
  h.agents.set('ag_1', agent('ag_1'));
  h.addChat('ch_1', ['ag_1']);
  const api = createPolicyApi(() => h.services);
  api.set({ agentId: 'ag_1' }, { pin: 'claude:claude-opus-5-5' });
  assert.equal(h.agents.get('ag_1')!.modelPolicy?.pin, 'claude:claude-opus-5-5');
  assert.deepEqual(Object.keys(h.conversations.get('ch_1')!.settings).filter((key) => /model|effort|temperature/i.test(key)), []);
  // a chat never changes what runs: the agent's own model does
  assert.equal(effectivePolicy(h.services, h.agents.get('ag_1')!).pin, 'claude:claude-opus-5-5');
});

test('effective policy: the agent pin (the default model is the Work use); exclusions add up', () => {
  const h = setup();
  setPolicy(h.services, {}, { pin: 'x:default', floorTier: 'strong', costMode: 'best', avoid: ['x:bad'], effort: 'low' });
  const a = agent('ag_1', { modelPolicy: { pin: 'x:own', ceilingTier: 'small', effort: 'high', avoid: ['x:worse'] } });
  const inChat = effectivePolicy(h.services, a);
  assert.equal(inChat.pin, 'x:own');
  assert.equal(inChat.agentEffort, 'high');
  assert.equal(inChat.defaultEffort, 'low');
  assert.equal(h.settings.get().routing.costMode, 'best');
  assert.deepEqual(inChat.avoid.sort(), ['x:bad', 'x:worse']);
  assert.equal(effectivePolicy(h.services, agent('ag_2')).pin, undefined);
  assert.equal(h.settings.get().routing.work, 'x:default');
});
