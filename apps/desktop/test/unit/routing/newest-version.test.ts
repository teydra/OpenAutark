// Owner 14.11.2026 ("Warum Fabel Fünf. Eins ist richtig schlecht / 5.2"): the newest version of a model family stands for the
// older ones that can run now (routing/pool.ts newestOnly, entryFor). The router's own picks see only the newest. A model
// named wins (08.12.2026: a split's `model` ran as another version): a request or a part naming an older version runs it,
// like a start model pinned to it; only while it cannot run does the newest stand in, and the reason says why.
// 17.11.2026 (the model settles): my live session stays on the older version it is on, and where my context starts anew
// without a name or pin its family's newest replaces it.
// Owns: these assertions only. Never: real engines, accounts or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { account, agent, mode, setup } from '../models/harness.ts';
import { Priors } from '../../../src/runtime/models/priors.ts';
import { selectCandidates } from '../../../src/runtime/accounts/candidates.ts';
import { buildPool, newestOnly } from '../../../src/runtime/routing/pool.ts';
import { modelsFactsLine } from '../../../src/runtime/context/setup-facts.ts';
import { modelList, OLDER_TEXT } from '../../../src/runtime/routing/model-list.ts';
import { effectivePolicy } from '../../../src/runtime/routing/policies.ts';
import type { Effort, EngineId, ModelInfo } from '../../../src/shared/model/providers.ts';

const F51 = 'claude:claude-fable-5-1';
const F52 = 'claude:claude-fable-5-2';
const HAIKU = 'claude:claude-haiku-5-5';
const OPUS = 'claude:claude-opus-5-5';
const ALL: Effort[] = ['low', 'medium', 'high', 'xhigh', 'max'];
const caps = { vision: true, tools: true, structuredOutput: true };
const PRIORS = Priors.parse({
  version: 'test-newest', categories: {},
  models: [
    { match: 'claude-opus-5-5*', name: 'Claude Opus 5.5', tier: 'frontier', relCost: 0.6, caps, efforts: ALL, strengths: { chat: 0.4, writing: 0.5 } },
    { match: 'claude-fable-5-1*', name: 'Claude Fable 5.1', tier: 'frontier', relCost: 0.5, caps, efforts: ALL, strengths: { chat: 0.5, writing: 0.9 } },
    { match: 'claude-haiku-5-5*', name: 'Claude Haiku 5.5', tier: 'small', relCost: 0.03, caps, efforts: ['low', 'medium', 'high'], strengths: { chat: 0.4 } },
  ],
});

async function world(claude = ['claude-opus-5-5', 'claude-fable-5-1', 'claude-fable-5-2', 'claude-haiku-5-5']) {
  const h = setup({ priors: PRIORS });
  h.accounts.upsert(account('acc_claude', 'claude'), false);
  h.accounts.candidates = (engine: EngineId, model?: string) => selectCandidates(h.accounts.accounts, engine, h.clock.now(), model);
  h.engine('claude').lists.set('claude', claude.map((model) => ({ model, name: model, efforts: ALL })));
  await h.catalog.refresh({ force: true });
  h.addChat('ch_1', ['ag_1']);
  const pool = (exclude: string[] = []) => buildPool({
    s: h.services, models: h.catalog.list(), category: 'writing', policy: effectivePolicy(h.services, agent('ag_1')), exclude: new Set(exclude),
  });
  return { ...h, pool };
}

const ids = (entries: Array<{ model: ModelInfo }>) => entries.map((entry) => entry.model.id).sort();

test('the pool keeps only the newest Fable while it can run; with 5.2 out 5.1 stays; other families are untouched', async () => {
  const w = await world();
  const pool = w.pool();
  assert.deepEqual(ids(pool.entries), [F52, HAIKU, OPUS].sort(), 'Fable 5.1 leaves, Haiku is no older Opus');
  assert.equal(pool.entryFor(w.catalog.get(F51)!)?.model.id, F52, 'a named 5.1 runs as 5.2');
  assert.equal(pool.unusable(w.catalog.get(F51)!), undefined, 'a pin of 5.1 still runs (unusable is unchanged)');
  const without = w.pool([F52]);
  assert.deepEqual(ids(without.entries), [F51, HAIKU, OPUS].sort(), 'the newest cannot run now: the older one stays');
  assert.equal(without.entryFor(w.catalog.get(F51)!)?.model.id, F51);
});

test('newestOnly compares versions inside a family only, dates and providers aside', () => {
  const m = (id: string) => ({ model: { id, model: id.slice(id.indexOf(':') + 1) } as ModelInfo });
  const kept = newestOnly([m('claude:claude-fable-5'), m('claude:claude-fable-5-1'), m('gw:anthropic/claude-fable-5.2'), m('claude:claude-sonnet-4-5-20250929'), m('codex:gpt-6.1-sol'), m('codex:gpt-6-luna')]);
  assert.deepEqual(kept.map((entry) => entry.model.id), ['gw:anthropic/claude-fable-5.2', 'claude:claude-sonnet-4-5-20250929', 'codex:gpt-6.1-sol', 'codex:gpt-6-luna']);
});

test('17.11.2026: my session on Fable 5.1 stays there off a boundary; where my context starts anew 5.2 replaces it and the reason says so', async () => {
  const w = await world();
  const lead = agent('ag_1', { template: 'manager' }); // leading runs on the frontier tier, so the family's newest fits
  const route = (boundary: boolean) => w.router.route({ agent: lead, mode: mode('writing'), previous: { modelId: F51, effort: 'high' }, boundary });
  const live = await route(false);
  assert.deepEqual([live.modelId, live.by], [F51, 'previous'], live.reason);
  assert.match(live.reason, /^continues on my model/);
  const fresh = await route(true);
  assert.equal(fresh.modelId, F52, fresh.reason);
  assert.match(fresh.reason, /^claude-fable-5-2 replaces Claude Fable 5\.1/);
});

test('router: Fable 5.1 named by a request, a split part or a start model runs 5.1; 5.2 stands in only while 5.1 cannot run', async () => {
  const w = await world();
  const route = (patch: object) => w.router.route({ agent: agent('ag_1'), mode: mode('writing'), conversationId: 'ch_1', ...patch });
  const named = { modelId: F51, effort: 'high', explicit: true, asked: 'model' };
  const asked = await route({ previous: named });
  assert.deepEqual([asked.modelId, asked.by], [F51, 'request'], asked.reason);
  assert.match(asked.reason, /^requested by the agent/);
  const part = await route({ split: { splitId: 'sp_1' }, previous: { ...named, modelId: 'Claude Fable 5.1', from: OPUS } });
  assert.equal(part.modelId, F51, part.reason);
  const failed = await route({ previous: { ...named, from: OPUS }, exclude: [F51] });
  assert.equal(failed.modelId, F52, failed.reason);
  assert.match(failed.reason, /^asked for Claude Fable 5\.1 – it just failed in this turn · claude-fable-5-2 stands in/);
  const pinned = await route({ agent: agent('ag_1', { modelPolicy: { pin: F51 } }) });
  assert.equal(pinned.modelId, F51, pinned.reason);
  const rules = await route({});
  assert.notEqual(rules.modelId, F51, rules.reason);
});

test('the prompt names the newest Fable once, on a plan first; models.list keeps each of its routes with its own id and efforts, and the older version tagged', async () => {
  const h = await world();
  h.accounts.upsert(account('acc_anthropic', 'anthropic'), false);
  h.engine('anthropic').lists.set('anthropic', [
    { model: 'claude-fable-5-2', name: 'Fable API', efforts: ['low', 'high'] },
  ]);
  await h.catalog.refresh({ force: true });
  assert.equal(h.catalog.get('anthropic:claude-fable-5-2')?.available, true);
  h.db.run("INSERT INTO runs (id, agent_id, trigger, model, status) VALUES ('run_fable', 'agent_test', 'manual', ?, 'done')", [F52]);
  assert.match(modelsFactsLine(h.services), /how a turn is paid\): claude-fable-5-2 · plan or API key/);
  assert.doesNotMatch(modelsFactsLine(h.services), /Fable API|Fable 5\.1/);
  const list = modelList({ services: h.services, agent: agent('ag_1'), mode: mode('writing') });
  assert.match(list, /^- claude:claude-fable-5-2 · frontier · plan · low–max · /m);
  assert.match(list, /^- anthropic:claude-fable-5-2 \(Fable API\) · frontier · API key · low, high · /m);
  // Vera 08.12.2026: an older version that runs is listed too – a model named runs as named – tagged, after the newest, never hidden.
  const lines = list.split('\n').filter((line) => line.startsWith('- '));
  const older = lines.findIndex((line) => line.startsWith(`- ${F51} `));
  assert.ok(older > lines.findIndex((line) => line.startsWith(`- ${F52} `)), 'the older Fable stands after the newest');
  assert.match(lines[older] ?? '', new RegExp(`· ${OLDER_TEXT}$`));
  assert.equal(lines.filter((line) => line.includes(OLDER_TEXT)).length, 1, 'only the older Fable is tagged');
  assert.doesNotMatch(list, /more cannot run right now/, 'nothing that runs is counted as hidden');
  assert.deepEqual(ids(h.pool().entries).filter((id) => id.includes('fable')), ['anthropic:claude-fable-5-2', F52], 'the same routes the router picks from');
});
