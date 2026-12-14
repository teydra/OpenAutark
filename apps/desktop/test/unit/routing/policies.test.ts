// Model policies: set and read back for the global, agent and chat+agent scopes, validation (B-083: pinBy),
// the chat suggestion (B-083: modelHints, temperature) and the PolicyApi factory.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agent, setup } from '../models/harness.ts';
import { chatChoice, cleanPolicy, createPolicyApi, defaultPolicy, effectivePolicy, setPolicy } from '../../../src/runtime/routing/policies.ts';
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

test('B-083: the chat suggestion – modelHints over an older models entry, effort and temperature; auto = none', () => {
  const h = setup();
  h.addChat('ch_1', ['ag_1'], { modelHints: { ag_1: 'x:hint' }, models: { ag_1: 'x:old' }, efforts: { ag_1: 'high' }, temperatures: { ag_1: 0.3 } });
  assert.deepEqual(chatChoice(h.services, 'ch_1', 'ag_1'), { pin: 'x:hint', effort: 'high', temperature: 0.3 });
  h.addChat('ch_2', ['ag_1'], { models: { ag_1: 'x:old' }, efforts: { ag_1: 'auto' }, temperatures: { ag_1: 0 } });
  assert.deepEqual(chatChoice(h.services, 'ch_2', 'ag_1'), { pin: 'x:old', effort: undefined, temperature: 0 }, "a stored 'auto' effort is none, not medium");
  h.addChat('ch_3', ['ag_1'], { modelHints: { ag_1: 'auto' }, temperatures: { ag_1: -1 } });
  assert.deepEqual(chatChoice(h.services, 'ch_3', 'ag_1'), { pin: undefined, effort: undefined });
  // 13.11.2026: information for the AI, never a route – the router's policy holds only my own start model
  assert.deepEqual(effectivePolicy(h.services, agent('ag_1', { modelPolicy: { pin: 'x:own' } })).pin, 'x:own');
});

test('chat + agent scope stores only the composer choice and keeps other agents', () => {
  const h = setup();
  h.agents.set('ag_1', agent('ag_1'));
  h.agents.set('ag_2', agent('ag_2'));
  h.addChat('ch_1', ['ag_1', 'ag_2'], { models: { ag_2: 'codex:gpt-6.1-sol' }, efforts: { ag_2: 'high' }, mode: 'video' });
  setPolicy(h.services, { agentId: 'ag_1', conversationId: 'ch_1' }, { pin: 'claude:claude-opus-5-5', effort: 'max', ceilingTier: 'small' });
  const settings = h.conversations.get('ch_1')!.settings;
  assert.deepEqual(settings.models, { ag_2: 'codex:gpt-6.1-sol', ag_1: 'claude:claude-opus-5-5' });
  assert.deepEqual(settings.efforts, { ag_2: 'high', ag_1: 'max' });
  assert.equal(settings.mode, 'video');
  assert.deepEqual(chatChoice(h.services, 'ch_1', 'ag_1'), { pin: 'claude:claude-opus-5-5', effort: 'max' });

  setPolicy(h.services, { agentId: 'ag_1', conversationId: 'ch_1' }, { pin: 'auto' });
  assert.deepEqual(h.conversations.get('ch_1')!.settings.models, { ag_2: 'codex:gpt-6.1-sol' });
  assert.deepEqual(h.conversations.get('ch_1')!.settings.efforts, { ag_2: 'high' });
  assert.deepEqual(chatChoice(h.services, 'ch_1', 'ag_1'), { pin: undefined, effort: undefined });

  // A group needs the agent named; a 1:1 chat resolves its only agent.
  assert.throws(() => setPolicy(h.services, { conversationId: 'ch_1' }, { effort: 'low' }), isBadRequest);
  h.addChat('ch_2', ['ag_1']);
  const api = createPolicyApi(() => h.services);
  api.set({ conversationId: 'ch_2' }, { effort: 'low' });
  assert.deepEqual(chatChoice(h.services, 'ch_2', 'ag_1'), { pin: undefined, effort: 'low' });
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
