// RT4 – models.list through the models harness (real catalog, priors, accounts and router): what runs now best first, the
// accounts in the order a turn takes them, my own model; agents.update checks a pin against the catalog; decisions and
// embeddings answer with what runs them now and only the models made for them (B-072).
// Owns: these assertions only. Never: real engines, accounts, timers or network.

import { test } from 'node:test';
import { standardFile } from '../context/standard-file.ts'; // KI-Texte 02.12.2026: the one standard, read for a kind
import assert from 'node:assert/strict';
import path from 'node:path';
import { readdirSync, readFileSync } from 'node:fs';
import { T0, TEST_PRIORS, account, agent, mode, setup, standardSetup } from '../models/harness.ts';
import { Priors } from '../../../src/runtime/models/priors.ts';
import { modelTools } from '../../../src/runtime/tools/builtin/models.ts';
import { agentTools } from '../../../src/runtime/tools/builtin/agents.ts';
import { agentOrgTools } from '../../../src/runtime/tools/builtin/agents-org.ts';
import { MODEL_PROPERTY } from '../../../src/runtime/tools/types.ts';
import { Registry } from '../../../src/runtime/tools/registry.ts';
import { MAX_MODELS, modelList } from '../../../src/runtime/routing/model-list.ts';
import { effortRange, sourceOf, specialistKinds } from '../../../src/runtime/routing/model-facts.ts';
import { parseMode } from '../../../src/runtime/modes/service.ts';
import { fixture, route, RESOURCES, VIDEO_MODE } from '../context/fixture.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { ToolContext, ToolOutput } from '../../../src/runtime/tools/types.ts';
import type { Agent } from '../../../src/shared/model/org.ts';
import type { ModeInfo } from '../../../src/shared/model/knowledge.ts';
import type { Effort, ModelInfo } from '../../../src/shared/model/providers.ts';

const OPUS = 'claude:claude-opus-5-5';
const SOL = 'codex:gpt-6.1-sol';
const MODES: Record<string, ModeInfo> = {
  general: mode('chat', { key: 'general' }),
  video: mode('video-animation', { key: 'video', minTier: 'strong' }),
  manager: mode('manager-planner', { key: 'manager' }),
};
const listTool = modelTools.find((tool) => tool.name === 'models.list')!;
const updateTool = agentTools.find((tool) => tool.name === 'agents.update')!;

const textOf = (out: ToolOutput) => out.content.map((part) => ('text' in part ? part.text : '')).join('\n');
const lineOf = (text: string, id: string) => text.split('\n').find((line) => line.startsWith(`- ${id} `)) ?? '';

function withModes(services: RuntimeServices): RuntimeServices {
  Object.assign(services, { modes: { get: (key: string) => { if (!MODES[key]) throw new Error(`unknown mode ${key}`); return MODES[key]; }, list: () => Object.values(MODES) } });
  return services;
}

function ctxFor(services: RuntimeServices, who: Agent, modeKey: string): ToolContext {
  return { agent: who, runId: 'run_rt4', mode: modeKey, services, signal: new AbortController().signal, status: () => {} };
}

async function list(services: RuntimeServices, who: Agent, modeKey: string, args: Record<string, unknown> = {}): Promise<string> {
  const out = await listTool.run(args, ctxFor(withModes(services), who, modeKey));
  assert.equal(out.isError, undefined);
  return textOf(out);
}

test('models.list: what runs now, best first, facts per line, the AA index and our note; no fit per kind of work', async () => {
  const raw = TEST_PRIORS.data;
  const priors = Priors.parse({
    ...raw,
    models: raw.models.map((entry) => entry.match === 'claude-opus-5-5*' ? { ...entry, smarts: 94, note: 'Good for: leading.' } : entry),
    aaIndex: { claudeopus55: 59.04, 'Not A Base': 3, gpt6luna: 'x' },
  });
  const h = await standardSetup({ priors });
  const text = await list(h.services, agent('ag_ada'), 'general');
  assert.match(text, /^Models that run now, best first:/);
  assert.match(lineOf(text, OPUS), /\(Claude Opus 5\.5\) · frontier · plan · low–max · smarts 94 · AA 59 · ours: Good for: leading\.$/);
  assert.ok(text.indexOf(`- ${OPUS} `) < text.indexOf('- codex:gpt-6-luna '), text);
  assert.doesNotMatch(text, /fit [+-]|ceiling/);
  assert.match(text, /Accounts, in the order a turn takes them:\n- acc_/);
  assert.match(text, /I have no model of my own: .* model\.set names another model, effort or account for me/);
});

test('models.list: my own model and account are named; a model without a usable account only with includeUnavailable', async () => {
  const h = await standardSetup();
  const pinned = agent('ag_pin', { modelPolicy: { pin: SOL, account: 'acc_codex' } });
  const text = modelList({ services: h.services, agent: pinned });
  assert.match(text, new RegExp(`My model is ${SOL}\\.`));
  assert.match(text, /- acc_codex · .* · the one I chose/);
  h.accounts.upsert(account('acc_claude', 'claude', { state: 'needs_login' }), false);
  await h.catalog.refresh({ force: true });
  const hidden = await list(h.services, agent('ag_vic'), 'general');
  assert.ok(!hidden.includes(`- ${OPUS} `));
  assert.match(hidden, /more cannot run now \(includeUnavailable: true lists them\)/);
  assert.match(lineOf(await list(h.services, agent('ag_vic'), 'general', { includeUnavailable: true }), OPUS), / · cannot run now$/);
});

test('a big catalog stays within the model cap', async () => {
  const h = setup();
  h.accounts.upsert(account('acc_codex', 'codex'), false);
  h.engine('codex').lists.set('codex', Array.from({ length: 45 }, (_, i) => ({ model: `gpt-test-${String.fromCharCode(97 + Math.floor(i / 26), 97 + i % 26)}-preview`, name: `Test ${i}`, efforts: ['low', 'high'] as Effort[] })));
  await h.catalog.refresh({ force: true });
  const text = modelList({ services: h.services, agent: agent('ag_ada') });
  assert.equal(text.split('\n').filter((line) => line.startsWith('- codex:gpt-test-')).length, MAX_MODELS);
  assert.match(text, /… 15 more not shown\./);
});
test('decisions and embeddings: what answers them now, then only the models made for them – no chat model by fit', async () => {
  const h = await standardSetup();
  const ada = agent('ag_ada');
  const embeddings = await list(h.services, ada, 'general', { category: 'embeddings' });
  assert.match(embeddings, /^Now: Decisions: GPT-6 Luna on acc_codex \(a chat model; no decision model connected\) · Search by meaning: /);
  assert.match(embeddings, /\nEmbedding models connected: none/);
  const decision = await list(h.services, ada, 'general', { category: 'decision' });
  assert.match(decision, /\nDecision models connected: none/);
  for (const text of [embeddings, decision]) {
    for (const id of [SOL, OPUS, 'codex:gpt-6-luna', 'claude:claude-haiku-5-5']) assert.ok(!text.includes(`- ${id}`), `${id} is a chat model:\n${text}`);
    assert.doesNotMatch(text, /fit [+-]/);
  }

  h.engine('compatible').lists.set('ollama', [{ model: 'nimble:latest', name: 'nimble:latest', efforts: [] }, { model: 'bge-m3', name: 'bge-m3', efforts: [] }]);
  h.accounts.upsert(account('acc_ollama', 'ollama', { baseUrl: 'http://127.0.0.1:11434' }), false);
  await h.catalog.refresh({ force: true });
  const local = await list(h.services, ada, 'general', { category: 'embeddings' });
  assert.ok(!/bge-m3 on acc_ollama/.test(local), 'a connected model is not chosen: this PC\'s own model (or words alone where it cannot run) serves until routing.embeddings names it');
  assert.match(local, /Search by meaning: (off|(Auto: )?((Standard|Small) \(bekko|Large \(IBM granite-))/);
  assert.match(local, /\n- ollama:bge-m3 · local$/m);
  h.settings.update({ routing: { embeddings: 'ollama:bge-m3' } });
  assert.match(await list(h.services, ada, 'general', { category: 'embeddings' }), /Search by meaning: bge-m3 on acc_ollama/);
  assert.ok(!local.includes('nimble'), 'a decision model is no embedding model');
  const typed = await list(h.services, ada, 'general', { category: 'decision' });
  assert.match(typed, /\n- ollama:nimble:latest[ (].*· local$/m);
  assert.ok(!typed.includes('- ollama:bge-m3'));
  assert.match(typed, /^Now: Decisions: GPT-6 Luna on acc_codex \(a chat model; no decision model chosen\)/, 'one is connected, the chat model still answers');
  h.settings.update({ routing: { decision: 'ollama:nimble:latest' } });
  assert.match(await list(h.services, ada, 'general', { category: 'decision' }), /^Now: Decisions: nimble \(decision\) on acc_ollama \(a decision model\)/);
});

test('agents.update checks the pin against the catalog and stores its catalog id', async () => {
  const h = await standardSetup();
  const boss = agent('ag_boss', { mode: 'manager' });
  const report = agent('ag_rep', { managerId: 'ag_boss' });
  h.agents.set(boss.id, boss);
  h.agents.set(report.id, report);
  Object.assign(h.services.org, { canManage: () => true, spaces: () => [] });
  const update = async (args: Record<string, unknown>, who = boss) => updateTool.run(args, ctxFor(withModes(h.services), who, who.mode));

  const bad = await update({ agentId: report.id, model: 'claude-opus-9' });
  assert.equal(bad.isError, true);
  assert.match(textOf(bad), /Unknown model "claude-opus-9"\. models\.list shows the models I can pin/);
  assert.equal(h.agents.get(report.id)!.modelPolicy.pin, undefined, 'nothing stored');
  assert.equal((await update({ agentId: report.id, model: 'openai:claude-opus-5-5' })).isError, true, 'a provider-qualified id never moves provider');

  const bare = await update({ agentId: report.id, model: 'claude-opus-5-5', effort: 'high' });
  assert.equal(bare.isError, undefined, textOf(bare));
  assert.deepEqual(h.agents.get(report.id)!.modelPolicy, { pin: OPUS, effort: 'high', pinBy: { name: 'ag_boss', at: T0 } }, 'B-083: who set it');
  assert.equal((bare.structured as { model?: string }).model, OPUS);
  assert.equal((await update({ agentId: report.id, model: 'GPT-6.1 Sol' })).isError, undefined);
  assert.equal(h.agents.get(report.id)!.modelPolicy.pin, SOL, 'a display name resolves');
  assert.equal((await update({ agentId: report.id, model: '' })).isError, undefined);
  assert.equal(h.agents.get(report.id)!.modelPolicy.pin, undefined, "'' = automatic routing");
  assert.equal((await update({ model: OPUS }, report)).isError, undefined, 'an agent may pin its own model');

  // A model without a usable account is pinned with a note; a specialist cannot run an agent.
  h.accounts.upsert(account('acc_claude', 'claude', { state: 'needs_login' }), false);
  await h.catalog.refresh({ force: true });
  const later = await update({ agentId: report.id, model: OPUS });
  assert.match((later.structured as { note?: string }).note ?? '', /no usable account right now/);
  const tts: ModelInfo = { id: 'openai:gpt-6-luna-tts', provider: 'openai', model: 'gpt-6-luna-tts', name: 'Luna TTS', engine: 'openai', efforts: [], caps: {}, tier: 'small', strengths: { chat: -1, tts: 0 }, available: true, accounts: ['acc_oa'], functions: ['tts'] };
  assert.deepEqual(specialistKinds(tts), ['tts']);
  assert.equal(specialistKinds(h.catalog.get(SOL)!), undefined);
  const real = h.services.catalog;
  h.services.catalog = { ...real, list: () => [...real.list(), tts], get: (id: string) => (id === tts.id ? tts : real.get(id)), refresh: async () => {} } as typeof real;
  const special = await update({ agentId: report.id, model: tts.id });
  assert.match(textOf(special), /Luna TTS is a specialist model \(tts\) and cannot run an agent\. models\.list/);
});

test('agents.update pins the plan copy of a model several providers list, not the API key', async () => {
  const h = setup();
  h.accounts.upsert(account('acc_claude', 'claude'), false);
  h.accounts.upsert(account('acc_anth', 'anthropic'), false);
  h.accounts.upsert(account('acc_oa', 'openai'), false);
  const opus = [{ model: 'claude-opus-5-5', name: 'Claude Opus 5.5', efforts: ['low', 'medium', 'high'] as Effort[], vision: true }];
  for (const engine of ['claude', 'anthropic', 'openai'] as const) h.engine(engine).lists.set(engine, opus);
  await h.catalog.refresh({ force: true });
  assert.deepEqual(h.catalog.list().filter((model) => model.model === 'claude-opus-5-5').map((model) => model.id), ['anthropic:claude-opus-5-5', OPUS, 'openai:claude-opus-5-5'], 'the API-key copy comes first in catalog order');
  const boss = agent('ag_boss', { mode: 'manager' });
  const report = agent('ag_rep', { managerId: 'ag_boss' });
  h.agents.set(boss.id, boss);
  h.agents.set(report.id, report);
  Object.assign(h.services.org, { canManage: () => true, spaces: () => [] });
  const update = async (args: Record<string, unknown>) => updateTool.run(args, ctxFor(withModes(h.services), boss, boss.mode));
  const pinned = () => h.agents.get(report.id)!.modelPolicy.pin;

  for (const pin of ['claude-opus-5-5', 'Claude Opus 5.5']) {
    const out = await update({ agentId: report.id, model: pin });
    assert.equal(out.isError, undefined, textOf(out));
    assert.equal(pinned(), OPUS, `${pin} pins the plan copy`);
    assert.equal((out.structured as { note?: string }).note,
      `Several models match "${pin}": pinned ${OPUS} (plan); also anthropic:claude-opus-5-5 (API key), openai:claude-opus-5-5 (API key). Pass one of those ids to pin it instead.`);
  }
  const decision = await h.router.route({ agent: h.agents.get(report.id)!, mode: MODES.general });
  assert.equal(decision.modelId, OPUS);
  assert.equal(decision.accountId, 'acc_claude', 'the pinned report runs on the plan');

  const explicit = await update({ agentId: report.id, model: 'anthropic:claude-opus-5-5' });
  assert.equal(pinned(), 'anthropic:claude-opus-5-5', 'an exact id pins that copy');
  assert.equal((explicit.structured as { note?: string }).note, undefined);

  // Without a usable plan account the available API-key copy wins over the unavailable plan copy.
  h.accounts.upsert(account('acc_claude', 'claude', { state: 'needs_login' }), false);
  await h.catalog.refresh({ force: true });
  const fallback = await update({ agentId: report.id, model: 'Claude Opus 5.5' });
  assert.equal(pinned(), 'anthropic:claude-opus-5-5');
  const note = (fallback.structured as { note?: string }).note ?? '';
  assert.match(note, /pinned anthropic:claude-opus-5-5 \(API key\); also openai:claude-opus-5-5 \(API key\), claude:claude-opus-5-5 \(plan\)\./);
  assert.doesNotMatch(note, /no usable account/);
});

test('B-083 agents.update: a changed pin names who set it (self on my own), an unchanged one keeps its origin, a cleared one has none', async () => {
  const h = await standardSetup();
  const person = { name: 'Alex', at: T0 - 1 };
  const boss = agent('ag_boss', { name: 'Konrad', mode: 'manager' });
  h.agents.set(boss.id, boss);
  h.agents.set('ag_rep', agent('ag_rep', { name: 'Lena', modelPolicy: { pin: SOL, pinBy: person } }));
  Object.assign(h.services.org, { canManage: () => true, spaces: () => [] });
  const update = async (args: Record<string, unknown>, who = boss) => updateTool.run(args, ctxFor(withModes(h.services), who, who.mode));
  const policy = () => h.agents.get('ag_rep')!.modelPolicy;
  await update({ agentId: 'ag_rep', model: SOL, effort: 'high' });
  assert.deepEqual(policy().pinBy, person, 'the same pin again keeps the person\'s origin');
  await update({ agentId: 'ag_rep', effort: 'auto' });
  assert.deepEqual(policy().pinBy, person, 'no pin argument keeps it');
  await update({ model: OPUS }, h.agents.get('ag_rep')!);
  assert.deepEqual(policy().pinBy, { name: 'Lena', at: T0, self: true }, 'my own pin');
  assert.match(modelList({ services: h.services, agent: h.agents.get('ag_rep')! }), /My model is claude:claude-opus-5-5\./);
  await update({ agentId: 'ag_rep', model: SOL });
  assert.deepEqual(policy().pinBy, { name: 'Konrad', at: T0 }, 'a manager\'s pin names the manager');
  await update({ agentId: 'ag_rep', model: 'auto' });
  assert.equal(policy().pin, undefined);
  assert.equal(policy().pinBy, undefined, 'a cleared pin has no origin');
});

test('models.list is a core read tool, offered in the video mode; small text helpers', () => {
  assert.equal(listTool.category, 'read');
  const registry = new Registry({ services: () => ({}) as RuntimeServices });
  const dir = path.join(RESOURCES, 'modes');
  const modes = readdirSync(dir).filter((name) => name.endsWith('.md') && !name.startsWith('_'))
    .map((name) => parseMode(name.replace(/\.md$/, ''), readFileSync(path.join(dir, name), 'utf8')));
  const worker = agent('ag_worker', { createdAt: T0 });
  for (const key of ['video']) {
    const found = modes.find((entry) => entry.key === key);
    assert.ok(found, `mode ${key} exists`);
    assert.ok(registry.allowed(listTool, worker, found), `offered in ${key}`);
  }
  assert.equal(effortRange(['low', 'medium', 'high', 'xhigh', 'max']), 'low–max');
  assert.equal(effortRange(['none', 'high']), 'none, high');
  assert.equal(effortRange([]), undefined);
  // Where a model runs: a key from the environment (PR5) and a CLI signed in with an API key are pay-per-use.
  const gpt = { id: 'openai:gpt-6.1', provider: 'openai', model: 'gpt-6.1' } as ModelInfo;
  const where = (patch: Record<string, unknown>) => sourceOf(gpt, { ...account('acc_where', 'openai'), ...patch } as never);
  assert.deepEqual([where({ auth: 'env', envVar: 'OPENAI_API_KEY' }), where({ auth: 'api_key' }), where({ auth: 'cli', plan: 'api' }), where({ auth: 'cli', plan: 'plus' }), where({ auth: 'local' }), where({ auth: 'none' })],
    ['API key', 'API key', 'API key', 'plan', 'local', 'endpoint']);
});

test('B-047 D6 / B-048 E8: How I work names another model as another way in every mode; no Models how-to section', () => {
  // The compact rules replaced the old "## Models" procedure; models.list / model.set explain themselves in their tool descriptions.
  const f = fixture();
  const { stable } = f.context.prompt({ agent: f.vid, mode: VIDEO_MODE, route: route() });
  assert.doesNotMatch(stable, /## Models\n|stronger model/);
  Object.assign(f.services, { tools: { get: () => undefined, specsFor: () => [{ name: 'model.set', description: '', inputSchema: {} }] } });
  const offered = f.context.prompt({ agent: f.vid, mode: VIDEO_MODE, route: route() }).stable;
  // 14.11.: How I work stands in each agent's SYSTEM.md, starting from the standard – the same text for every mode.
  const standard = standardFile('agent');
  assert.ok(standard.includes('I take another – tool, source, mode, colleague or model – and fix the broken path'), 'a model is another way; how to pick one is the Routing CORE');
  // 17.11.2026 (contract 3): the model settles where a context starts, the subconscious sets only the effort; How I work keeps one line.
  assert.ok(standard.includes('\n- My model is settled for my kind of work'), 'the model line says the model is settled');
  assert.doesNotMatch(offered, /## Models\n/);
});

test('the texts that name a model say one thing: it stays until somebody names another', () => {
  const set = modelTools.find((tool) => tool.name === 'model.set')!;
  assert.match(set.description, /model/);
  const create = agentOrgTools.find((tool) => tool.name === 'agents.create')!;
  assert.equal(String((create.inputSchema.properties as Record<string, { description?: string }>).model?.description), MODEL_PROPERTY.description);
});
