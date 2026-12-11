// 11.12.2026 (task 3.4.69 b) – a call's agent turn declares needs.work 'check' (routing/split-route.ts callRoute, set in
// routeRequest of agents/turn-prepare.ts): Auto then runs it on the small tier's best value, not on the leading
// agent's top tier – the same word and the same router rule a fresh part's 'check' uses (split-needs.test.ts). A call's first turn is a boundary (agents/boundary.ts), so a warm chat on a big model moves to it once. What came
// before Auto's step 5 still wins: the agent's own model, the person's Work model – and the person's 'Best' choice.
// Owns: these assertions only. Never: real engines, accounts or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { account, agent, mode, setup } from '../models/harness.ts';
import { Priors } from '../../../src/runtime/models/priors.ts';
import { routeRequest } from '../../../src/runtime/agents/turn-prepare.ts';
import type { Effort } from '../../../src/shared/model/providers.ts';
import type { Agent } from '../../../src/shared/model/org.ts';

const OPUS = 'claude:claude-opus-5-5';
const SONNET = 'claude:claude-sonnet-5-5';
const HAIKU = 'claude:claude-haiku-5-5';
const ALL: Effort[] = ['low', 'medium', 'high', 'xhigh', 'max'];
const caps = { vision: true, tools: true, structuredOutput: true };
const PRIORS = Priors.parse({
  version: 'test-call-needs', categories: {},
  models: [
    { match: 'claude-opus-5-5*', name: 'Claude Opus 5.5', tier: 'frontier', relCost: 0.6, smarts: 94, caps, efforts: ALL, strengths: { chat: 0.4 } },
    { match: 'claude-sonnet-5-5*', name: 'Claude Sonnet 5.5', tier: 'strong', relCost: 0.3, smarts: 88, caps, efforts: ALL, strengths: { chat: 0.4 } },
    { match: 'claude-haiku-5-5*', name: 'Claude Haiku 5.5', tier: 'small', relCost: 0.03, smarts: 74, caps, efforts: ['low', 'medium', 'high'], strengths: { chat: 0.4 } },
    { match: 'qwen3.8*', name: 'Qwen 3.8', tier: 'local', relCost: 0, smarts: 62, caps: { tools: true }, efforts: [], strengths: { chat: 0.4 } },
  ],
});

/** A signed-in Claude account with Opus, Sonnet and Haiku (`models`), and a lead agent on Auto. */
async function world(models = ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'], local = false) {
  const h = setup({ priors: PRIORS });
  h.accounts.upsert(account('acc_claude', 'claude'), false);
  h.engine('claude').lists.set('claude', models.map((model) => ({ model, name: model, efforts: model.includes('haiku') ? ['low', 'medium', 'high'] as Effort[] : ALL, vision: true })));
  if (local) {
    h.accounts.upsert(account('acc_ollama', 'ollama'), false);
    h.engine('compatible').lists.set('ollama', [{ model: 'qwen3.8:27b', name: 'qwen3.8:27b', efforts: [] }]);
  }
  await h.catalog.refresh({ force: true });
  const lead = (patch: Partial<Agent> = {}) => { const ava = agent('ag_ava', { name: 'Ava', template: 'manager', ...patch }); h.agents.set(ava.id, ava); return ava; };
  /** The route of the turn the plan makes (routeRequest reads the agent, the mode, `previous`, `boundary` and `callId`). */
  const turn = (ava: Agent, callId?: string) => h.router.route(routeRequest({ agent: ava, mode: mode('chat'), boundary: true, ...(callId ? { callId } : {}) } as never));
  return { ...h, lead, turn };
}

test("a call's turn on Auto: the small tier's best value (at the start effort – medium unweighed); outside a call the lead keeps the top tier", async () => {
  const w = await world();
  const call = await w.turn(w.lead(), 'call_1');
  assert.deepEqual([call.modelId, call.effort], [HAIKU, 'medium'], call.reason);
  assert.equal((await w.turn(w.lead())).modelId, OPUS, 'no call: unchanged');
});

test("the agent's own model and the Work model still win over a call's needs", async () => {
  const w = await world();
  assert.equal((await w.turn(w.lead({ modelPolicy: { pin: OPUS } }), 'call_1')).modelId, OPUS, 'the agent pin');
  w.settings.update({ routing: { work: SONNET } });
  assert.equal((await w.turn(w.lead(), 'call_1')).modelId, SONNET, 'the Work model');
});

test("the person's Best choice wins over a call's needs", async () => {
  const w = await world();
  w.settings.update({ routing: { costMode: 'best' } });
  const call = await w.turn(w.lead(), 'call_1');
  assert.equal(call.modelId, OPUS, call.reason);
});

test("a call's turn never lands on a local runtime: the small floor keeps it on the model that can use tools", async () => {
  const w = await world(['claude-opus-5-5'], true);
  const call = await w.turn(w.lead(), 'call_1');
  assert.equal(call.modelId, OPUS, call.reason);
});

test("a warm chat on a big model: a call's first turn is a boundary and routes small; the next call turns stay small", async () => {
  const w = await world();
  const first = await w.router.route({ ...routeRequest({ agent: w.lead(), mode: mode('chat'), boundary: true, callId: 'call_1' } as never) });
  assert.equal(first.modelId, HAIKU, first.reason);
  const next = await w.router.route({ ...routeRequest({ agent: w.lead(), mode: mode('chat'), boundary: false, callId: 'call_1', previous: { modelId: HAIKU, effort: 'medium' } } as never) });
  assert.equal(next.modelId, HAIKU, next.reason);
  const warm = await w.router.route({ ...routeRequest({ agent: w.lead(), mode: mode('chat'), boundary: false, callId: 'call_1', previous: { modelId: OPUS, effort: 'medium' } } as never) });
  assert.equal(warm.modelId, OPUS, 'off a boundary the session keeps its model – why the first call turn has to be one');
});
