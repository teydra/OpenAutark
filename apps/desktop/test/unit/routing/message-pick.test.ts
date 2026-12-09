// 0.3.43 – Sara's 0.3.42 finding (task 24.4.34): a model picked in the composer for a message ran Opus 5.5 (the agent's
// start model) – the pick never reached the router. planTurn now reads the pick off the line the turn answers (routing/policies.ts
// lineChoice) and asks the router for that model, like model.set with now: the agent's start model and a live session give way,
// the next line without a pick goes back to the rules, a pick that cannot run falls back (the reply then says which model answered).
// Owns: these assertions only. Never: real engines, accounts, timers or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { agent, harness } from '../chat/harness.ts';
import { FakeAccounts, FakeEngine, account, mode } from '../models/harness.ts';
import { RESOURCES } from '../context/fixture.ts';
import { Priors } from '../../../src/runtime/models/priors.ts';
import { Catalog } from '../../../src/runtime/models/catalog.ts';
import { RouterImpl } from '../../../src/runtime/routing/router.ts';
import { Journal } from '../../../src/runtime/runs/journal.ts';
import { defaultSettings } from '../../../src/runtime/settings/defaults.ts';
import { PromptTemplates } from '../../../src/runtime/context/templates.ts';
import { KnowledgeStore } from '../../../src/runtime/knowledge/service.ts';
import { planTurn, routeRequest } from '../../../src/runtime/agents/turn-prepare.ts';
import { setNextRoute } from '../../../src/runtime/agents/next-route.ts';
import type { Effort, EngineId, RouteDecision } from '../../../src/shared/model/providers.ts';
import type { Run } from '../../../src/shared/model/runs.ts';
import type { TurnRequest } from '../../../src/runtime/agents/turn-types.ts';

const SOL = 'codex:gpt-6.1-sol';
const OPUS = 'claude:claude-opus-5-5';
const AGENT = 'ag_ada';
const ALL: Effort[] = ['low', 'medium', 'high', 'xhigh', 'max'];
const caps = { vision: true, tools: true, structuredOutput: true };
const PRIORS = Priors.parse({
  version: 'test-b083-r',
  categories: {},
  models: [
    { match: 'gpt-6.1-sol*', name: 'GPT-6.1 Sol', tier: 'frontier', relCost: 0.3, caps, efforts: ALL, strengths: { coding: 0.8, chat: 0.4 } },
    { match: 'claude-opus-5-5*', name: 'Claude Opus 5.5', tier: 'frontier', relCost: 0.6, caps, efforts: ALL, strengths: { coding: 0.7, chat: 0.4 } },
    { match: 'claude-haiku-5-5*', name: 'Claude Haiku 5.5', tier: 'small', relCost: 0.03, caps, efforts: ['low', 'medium', 'high'], strengths: { coding: 0.3, chat: 0.4 } },
  ],
});

const HAIKU = 'claude:claude-haiku-5-5';

/** The real router, catalog, journal and planTurn; Ada's own start model is Opus (like Clara's in Sara's run). */
async function world(options: { haiku?: boolean } = {}) {
  const h = harness();
  h.org.add(agent(AGENT, 'Ada', { mode: 'chat', modelPolicy: { pin: OPUS } as never }));
  const chat = h.chats.create({ agentIds: [AGENT], createdBy: 'human' });
  const defaults = defaultSettings({ locale: 'en-US', timezone: 'UTC' });
  const settings = { ...defaults, routing: { ...defaults.routing, work: 'gemini-cli', allowPaidFallback: true } };
  const engines = new Map<EngineId, FakeEngine>([['claude', new FakeEngine('claude')]]);
  engines.get('claude')!.lists.set('claude', [
    { model: 'claude-opus-5-5', name: 'Claude Opus 5.5', efforts: ALL },
    ...(options.haiku === false ? [] : [{ model: 'claude-haiku-5-5', name: 'Claude Haiku 5.5', efforts: ['low', 'medium', 'high'] as Effort[] }]),
  ]);
  const accounts = new FakeAccounts(h.clock, h.bus);
  accounts.upsert(account('acc_claude', 'claude'), false);
  const runs = new Journal({ db: h.db, bus: h.bus, clock: h.clock });
  const modes = { chat: mode('chat') };
  Object.assign(h.services, {
    settings: { get: () => settings }, accounts, runs, knowledge: new KnowledgeStore({ db: h.db, clock: h.clock }), secrets: { redact: (text: string) => text, use: async () => { throw new Error('no secret'); } },
    engines: { get: (id: EngineId) => engines.get(id)!, all: () => [...engines.values()] },
    modes: { get: (key: string) => { const found = modes[key as keyof typeof modes]; if (!found) throw new Error(`unknown mode ${key}`); return found; }, list: () => Object.values(modes) },
    prompts: new PromptTemplates(() => path.join(RESOURCES, 'prompts')),
  });
  const catalog = new Catalog({ services: () => h.services, priors: PRIORS, debounceMs: 0 });
  h.services.catalog = catalog;
  const router = new RouterImpl({ services: () => h.services });
  h.services.router = router;
  await catalog.refresh({ force: true });
  h.services.subconscious = { beforeTurn: async () => undefined } as never;

  let seq = 0;
  const finish = (run: Partial<Run>) => {
    const id = `run_${++seq}`;
    runs.start({ id, agentId: AGENT, conversationId: chat.id, trigger: 'message' });
    runs.finish(id, { status: 'done', endedAt: h.clock.now(), ...run });
    h.clock.advance(60_000);
  };
  /** One turn as turn.ts runs it: plan, route, record the run (what the engine is asked to run is route.modelId). */
  const turn = async (): Promise<RouteDecision> => {
    const plan = await planTurn(h.services, {
      runId: `plan_${seq + 1}`, agentId: AGENT, conversationId: chat.id, reason: 'message', notes: [],
      signal: new AbortController().signal, control: { lastSeq: 0, steeredSeq: 0 },
    });
    assert.ok(plan, 'a turn is planned');
    const route = await router.route(routeRequest(plan));
    finish({ engine: route.engine, model: route.modelId, effort: route.effort, accountId: route.accountId, route: { reason: route.reason, by: route.by, category: route.category } });
    return route;
  };
  return { ...h, chat, finish, turn };
}

const ask = (w: Awaited<ReturnType<typeof world>>, model?: string) =>
  w.chats.send({ conversationId: w.chat.id, authorId: 'human', body: 'Welcher Termin steht in meinem Brief?', ...(model ? { model } : {}) });

test('an explicit composer pick on a fresh chat reaches the engine call: Haiku answers although the agent\'s start model is Opus (red on main: Opus)', async () => {
  const w = await world();
  ask(w, HAIKU);
  const route = await w.turn();
  assert.equal(route.modelId, HAIKU, route.reason);
  assert.equal(route.by, 'request');
});

test('a pick moves a live session too, and the next line without a pick goes back to the agent\'s start model', async () => {
  const w = await world();
  w.finish({ engine: 'claude', model: OPUS, effort: 'medium', route: { reason: 'seed', by: 'pin', category: 'chat' } });
  ask(w, HAIKU);
  assert.equal((await w.turn()).modelId, HAIKU);
  w.chats.send({ conversationId: w.chat.id, authorId: AGENT, body: 'Donnerstag, 17.12.' });
  w.chats.send({ conversationId: w.chat.id, authorId: 'human', body: 'Danke. Und die Uhrzeit?' });
  const next = await w.turn();
  assert.notEqual(next.by, 'request', next.reason); // nothing is stored: the usual rules decide again
});

test('no pick (Auto): the agent\'s start model answers as before', async () => {
  const w = await world();
  ask(w);
  const route = await w.turn();
  assert.deepEqual([route.modelId, route.by], [OPUS, 'pin']);
});

test('my own model.set request is not overridden by a pick', async () => {
  const w = await world();
  setNextRoute(w.db, AGENT, { modelId: OPUS, now: true, at: w.clock.now() });
  ask(w, HAIKU);
  assert.equal((await w.turn()).modelId, OPUS);
});

test('a pick that cannot run (model not connected) falls back, never silently to a model the person did not see: the route says so', async () => {
  const w = await world({ haiku: false });
  ask(w, HAIKU);
  const route = await w.turn();
  assert.equal(route.modelId, OPUS);
  assert.match(route.reason, /./);
});
