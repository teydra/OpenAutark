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
import { newestOnly } from '../../../src/runtime/routing/pool.ts';
import { modelsFactsLine } from '../../../src/runtime/context/setup-facts.ts';
import { modelList } from '../../../src/runtime/routing/model-list.ts';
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
  return h;
}

test('newestOnly compares versions inside a family only, dates and providers aside', () => {
  const m = (id: string) => ({ model: { id, model: id.slice(id.indexOf(':') + 1) } as ModelInfo });
  const kept = newestOnly([m('claude:claude-fable-5'), m('claude:claude-fable-5-1'), m('gw:anthropic/claude-fable-5.2'), m('claude:claude-sonnet-4-5-20250929'), m('codex:gpt-6.1-sol'), m('codex:gpt-6-luna')]);
  assert.deepEqual(kept.map((entry) => entry.model.id), ['gw:anthropic/claude-fable-5.2', 'claude:claude-sonnet-4-5-20250929', 'codex:gpt-6.1-sol', 'codex:gpt-6-luna']);
});

test('my session on Fable 5.1 stays there while nothing names another; a fresh one takes the newest', async () => {
  const w = await world();
  const lead = agent('ag_1', { template: 'manager' });
  const live = await w.router.route({ agent: lead, mode: mode('writing'), on: F51 });
  assert.deepEqual([live.modelId, live.by], [F51, 'previous'], live.reason);
  assert.match(live.reason, /^continues on my model/);
  const fresh = await w.router.route({ agent: lead, mode: mode('writing') });
  assert.equal(fresh.modelId, F52, fresh.reason);
});

test('Fable 5.1 named for a turn or by the agent runs 5.1; 5.2 replaces it only while 5.1 cannot run', async () => {
  const w = await world();
  const route = (patch: object) => w.router.route({ agent: agent('ag_1'), mode: mode('writing'), conversationId: 'ch_1', ...patch });
  assert.equal((await route({ model: F51 })).modelId, F51);
  assert.equal((await route({ model: 'Claude Fable 5.1' })).modelId, F51);
  assert.equal((await route({ agent: agent('ag_1', { modelPolicy: { pin: F51 } }) })).modelId, F51);
  const failed = await route({ model: F51, exclude: [F51] });
  assert.equal(failed.modelId, F52, failed.reason);
  assert.match(failed.reason, /replaces Claude Fable 5\.1/);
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
  assert.match(modelsFactsLine(h.services), /route\): claude-fable-5-2 · AA: no data yet · low–max · plan or API key/);
  assert.doesNotMatch(modelsFactsLine(h.services), /Fable API|Fable 5\.1/);
  const list = modelList({ services: h.services, agent: agent('ag_1') });
  assert.match(list, /^- claude:claude-fable-5-2 · frontier · plan · low–max/m);
  assert.match(list, /^- anthropic:claude-fable-5-2 \(Fable API\) · frontier · API key · low, high/m);
  // Vera 08.12.2026: an older version that runs is listed too – a model named runs as named – tagged, after the newest, never hidden.
  const lines = list.split('\n').filter((line) => line.startsWith('- '));
  const older = lines.findIndex((line) => line.startsWith(`- ${F51} `));
  assert.ok(older > lines.findIndex((line) => line.startsWith(`- ${F52} `)), 'the older Fable stands after the newest');
  assert.match(lines[older] ?? '', /· older version, runs when named$/);
  assert.equal(lines.filter((line) => line.includes('older version')).length, 1, 'only the older Fable is tagged');
  assert.doesNotMatch(list, /more cannot run right now/, 'nothing that runs is counted as hidden');
});
