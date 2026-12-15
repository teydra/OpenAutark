// Model policies: set and read back for the global and agent scopes (no chat scope since 15.12.2026), validation (B-083: pinBy)
// and the PolicyApi factory.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agent, setup } from '../models/harness.ts';
import { cleanPolicy, createPolicyApi, defaultPolicy, effectivePolicy, setPolicy } from '../../../src/runtime/routing/policies.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';

const isBadRequest = (error: unknown) => error instanceof WorkforceError && error.code === 'bad_request';

test('global default policy: set, read, clear', () => {
  const h = setup();
  assert.equal(defaultPolicy(h.services), undefined);
  setPolicy(h.services, {}, { costMode: 'economy', ceilingTier: 'strong', effort: 'low' });
  // 23.10.2026: one global cost mode – the default policy's goes to Settings.routing.costMode.
  assert.deepEqual(defaultPolicy(h.services), { ceilingTier: 'strong', effort: 'low' });
  assert.equal(h.settings.get().routing.costMode, 'economy');
  setPolicy(h.services, {}, {});
  assert.equal(defaultPolicy(h.services), undefined);
  // 01.11.2026: one default model – a global pin is the Work use (settings.json routing.work).
  setPolicy(h.services, {}, { pin: 'claude:claude-opus-5-5' });
  assert.equal(h.settings.get().routing.work, 'claude:claude-opus-5-5');
  assert.equal(defaultPolicy(h.services), undefined);
});

test('an older stored global pin is no part of the global policy: reading it writes nothing, the Work use decides', () => {
  const h = setup();
  h.settings.update({ routing: { work: 'auto' } });
  h.db.run('INSERT INTO kv (ns, key, value, updated_at) VALUES (?, ?, ?, ?)', ['routing', 'default_policy', JSON.stringify({ pin: 'codex:gpt-6.1-sol', effort: 'low' }), 1]);
  assert.deepEqual(defaultPolicy(h.services), { effort: 'low' });
  assert.equal(h.settings.get().routing.work, 'auto');
});

test('agent policy goes through org.update and comes back normalized', () => {
  const h = setup();
  h.agents.set('ag_1', agent('ag_1'));
  setPolicy(h.services, { agentId: 'ag_1' }, { pin: 'claude:claude-opus-5-5', effort: 'X-High' as never, floorTier: 'strong', prefer: ['a', 'a', 'b'] });
  assert.deepEqual(h.agents.get('ag_1')!.modelPolicy, { pin: 'claude:claude-opus-5-5', effort: 'xhigh', floorTier: 'strong', prefer: ['a', 'b'] });
  setPolicy(h.services, { agentId: 'ag_1' }, { pin: 'auto' });
  assert.deepEqual(h.agents.get('ag_1')!.modelPolicy, {});
  assert.throws(() => setPolicy(h.services, { agentId: 'ag_missing' }, {}), (error: unknown) => error instanceof WorkforceError && error.code === 'not_found');
});

test('validation rejects impossible bands and unknown values', () => {
  assert.throws(() => cleanPolicy({ floorTier: 'frontier', ceilingTier: 'small' }), isBadRequest);
  assert.throws(() => cleanPolicy({ costMode: 'cheap' }), isBadRequest);
  assert.throws(() => cleanPolicy({ effort: 'turbo' }), isBadRequest);
  assert.throws(() => cleanPolicy({ floorTier: 'huge' }), isBadRequest);
  assert.throws(() => cleanPolicy({ avoid: 'x' }), isBadRequest);
  assert.throws(() => cleanPolicy([]), isBadRequest);
  assert.deepEqual(cleanPolicy({ pin: '', effort: 'auto', unknown: 1 }), {});
});

test('B-083: cleanPolicy keeps who set the start model (pinBy), clipped; a malformed one is dropped', () => {
  assert.deepEqual(cleanPolicy({ pin: 'x:a', pinBy: { name: ' Alex ', at: 5, extra: 1 } }), { pin: 'x:a', pinBy: { name: 'Alex', at: 5 } });
  assert.deepEqual(cleanPolicy({ pinBy: { name: 'Konrad', at: 7, self: true } }).pinBy, { name: 'Konrad', at: 7, self: true });
  assert.equal(cleanPolicy({ pinBy: { name: 'x'.repeat(200), at: 1 } }).pinBy?.name.length, 80);
  for (const pinBy of [{ name: '', at: 1 }, { name: 'A' }, { name: 'A', at: Number.NaN }, 'A', ['A', 1]]) assert.equal(cleanPolicy({ pinBy }).pinBy, undefined);
  const h = setup();
  setPolicy(h.services, {}, { effort: 'low', pinBy: { name: 'A', at: 1 } });
  assert.deepEqual(defaultPolicy(h.services), { effort: 'low' }, 'no pinBy at the global scope');
});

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