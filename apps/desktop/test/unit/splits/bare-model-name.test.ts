// 08.12.2026 – a model named without its provider is taken the way the router would run it (routing/pins.ts routeOrder).
// Live: agents.split with model "Claude Fable 5.2" stored anthropic:claude-fable-5-2, the pay-per-use key that stands first
// in the catalog, while the Claude Code plan had quota and paid use was off – both parts ran on another model. A plan with
// quota comes first, a key only while paid use is allowed; a provider-qualified id stays as asked, and agents.split then
// says which model that part really gets and why; models.list marks the same copy a split of that name runs on.
// Owns: these assertions only. Never: a real engine, account or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { T0, account, agent, mode, setup } from '../models/harness.ts';
import { Priors } from '../../../src/runtime/models/priors.ts';
import { selectCandidates } from '../../../src/runtime/accounts/candidates.ts';
import { splitTools } from '../../../src/runtime/tools/builtin/agents-split.ts';
import { modelTools } from '../../../src/runtime/tools/builtin/models.ts';
import { pinFor } from '../../../src/runtime/tools/builtin/agent-pin.ts';
import { modelList } from '../../../src/runtime/routing/model-list.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';
import type { Account, Effort, EngineId } from '../../../src/shared/model/providers.ts';
import { PARENT, CHAT, part, world } from './fixture.ts';

const NAME = 'Claude Fable 5.2';
const KEY = 'anthropic:claude-fable-5-2';
const PLAN = 'claude:claude-fable-5-2';
const OPUS = 'claude:claude-opus-5-5';
const caps = { vision: true, tools: true, structuredOutput: true };
const PRIORS = Priors.parse({
  version: 'test-bare-name', categories: {},
  models: [
    { match: 'claude-fable-5-2*', name: NAME, tier: 'frontier', relCost: 0.9, caps, efforts: ['low', 'medium', 'high'], strengths: { chat: 0.5 } },
    { match: 'claude-opus-5-5*', name: 'Claude Opus 5.5', tier: 'frontier', relCost: 0.6, caps, efforts: ['low', 'medium', 'high'], strengths: { chat: 0.4 } },
  ],
});
const week = (usedPercent: number, resetsAt?: number) => ({ readAt: T0, windows: [{ name: 'week', windowMinutes: 10080, usedPercent, ...(resetsAt ? { resetsAt } : {}) }] });

/** An Anthropic key (first in the catalog) and a Claude Code plan, both offering Fable; the split core runs on them. */
async function live(options: { paid?: boolean; used?: number } = {}) {
  const h = setup({ priors: PRIORS });
  h.settings.update({ routing: { allowPaidFallback: options.paid === true } });
  h.accounts.upsert(account('acc_key', 'anthropic'), false);
  h.accounts.upsert(account('acc_plan', 'claude', { limits: week(options.used ?? 10, T0 + 86_400_000) }), false);
  h.accounts.candidates = (engine: EngineId, model?: string) => selectCandidates(h.accounts.accounts as Account[], engine, h.clock.now(), model);
  const efforts: Effort[] = ['low', 'medium', 'high'];
  const fable = { model: 'claude-fable-5-2', name: NAME, efforts };
  h.engine('anthropic').lists.set('anthropic', [fable]);
  h.engine('claude').lists.set('claude', [fable, { model: 'claude-opus-5-5', name: 'Claude Opus 5.5', efforts }]);
  await h.catalog.refresh({ force: true });
  const w = world();
  Object.assign(w.services, { catalog: h.catalog, accounts: h.accounts, settings: h.settings, clock: h.clock });
  const stored = (model: string) => w.splits.create(w.ctx(), { goal: 'Book', parts: [part('A', { model })] }).splits[0];
  return { h, w, stored };
}

test('a bare name in agents.split takes the plan, not the pay-per-use key that stands first in the catalog', async () => {
  const { h, stored } = await live();
  const order = h.catalog.list().map((model) => model.id);
  assert.ok(order.indexOf(KEY) >= 0 && order.indexOf(KEY) < order.indexOf(PLAN), `the key's copy is listed first: ${order.join(', ')}`);
  assert.equal(stored(NAME).model, PLAN, 'the display name');
  assert.equal(stored('claude-fable-5-2').model, PLAN, 'the model id without a provider');
});

test('agents.split_tell, model.set and agents.update name alike', async () => {
  const { h, w, stored } = await live();
  const split = stored('same');
  assert.equal(w.splits.tune(split.id, { model: NAME })?.model, PLAN);
  const me = agent('ag_ava');
  h.agents.set(me.id, me);
  const ctx = { agent: me, runId: PARENT, mode: 'general', status() {}, services: { ...h.services, runs: w.runs, modes: { get: () => mode('chat') }, tasks: { get: () => undefined } } } as unknown as ToolContext;
  const set = modelTools.find((tool) => tool.name === 'model.set')!;
  const answer = JSON.parse(((await set.run({ model: NAME }, ctx)).content[0] as { text: string }).text) as { modelId?: string };
  assert.equal(answer.modelId, PLAN, 'model.set');
  assert.equal(((await pinFor(ctx, NAME)) as { pin?: string }).pin, PLAN, 'agents.update');
});

test('models.list marks a bare start model on the copy a split of that name runs on', async () => {
  const { h, stored } = await live();
  const me = agent('ag_ava', { modelPolicy: { pin: NAME } });
  const text = modelList({ services: h.services, agent: me, mode: mode('chat'), includeUnavailable: true });
  const marked = text.split('\n').filter((line) => line.includes('my start model') && line.includes(':claude-fable-5-2'));
  assert.equal(marked.length, 1, text);
  assert.ok(marked[0].includes(stored(NAME).model!) && marked[0].includes(PLAN), marked[0]);
});

test('paid use on: the plan still first while it has quota, the key once the plan is used up', async () => {
  assert.equal((await live({ paid: true })).stored(NAME).model, PLAN);
  assert.equal((await live({ paid: true, used: 100 })).stored(NAME).model, KEY);
});

test('paid use off and the plan used up: it stays the plan, which comes back – never a key that may not pay', async () => {
  assert.equal((await live({ used: 100 })).stored(NAME).model, PLAN);
});

test('a provider-qualified id stays as asked, and agents.split says what that part really runs on and why', async () => {
  const { h, w } = await live();
  const me = agent('ag_ava');
  const ctx = {
    agent: me, runId: PARENT, conversationId: CHAT, mode: 'general', modelId: OPUS, signal: new AbortController().signal, status() {},
    services: { ...h.services, splits: w.splits, runs: w.runs, modes: { get: () => mode('chat') }, tasks: { get: () => undefined } },
  } as unknown as ToolContext;
  h.addChat(CHAT, ['ag_ava']);
  const split = splitTools[0];
  const result = await split.run({ goal: 'Book', parts: [part('Key', { model: KEY }), part('Plan', { model: NAME }), part('Needs')] }, ctx);
  const text = (result.content[0] as { text: string }).text;
  const answer = JSON.parse(text) as { parts: Array<{ idx: number; instead?: string }> };
  assert.equal(answer.parts[0].instead, `Asked for ${NAME} – only a pay-per-use key runs it while paid use is off. It will run on Claude Opus 5.5 (${OPUS}).`);
  assert.deepEqual(answer.parts.slice(1).map((item) => item.instead), [undefined, undefined], 'nothing to say where a part runs as asked or names no model');
  assert.deepEqual(w.splits.list({ agentId: 'ag_ava' })[0].splits.map((item) => item.model), [KEY, PLAN, 'chain']);
});
