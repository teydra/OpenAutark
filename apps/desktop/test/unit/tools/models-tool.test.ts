// RT4 – models.list through the models harness (real catalog, priors, accounts and router): what runs now best first, the
// accounts in the order a turn takes them, my own model; agents.update checks a pin against the catalog; decisions and
// embeddings answer with what runs them now and only the models made for them (B-072).
// Owns: these assertions only. Never: real engines, accounts, timers or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { T0, TEST_PRIORS, account, agent, mode, setup, standardSetup } from '../models/harness.ts';
import { Priors } from '../../../src/runtime/models/priors.ts';
import { modelTools } from '../../../src/runtime/tools/builtin/models.ts';
import { agentTools } from '../../../src/runtime/tools/builtin/agents.ts';
import { modelList } from '../../../src/runtime/routing/model-list.ts';
import { specialistKinds } from '../../../src/runtime/routing/model-facts.ts';
import { fixture, route } from '../context/fixture.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { ToolContext, ToolOutput } from '../../../src/runtime/tools/types.ts';
import type { Agent } from '../../../src/shared/model/org.ts';
import type { ModeInfo } from '../../../src/shared/model/knowledge.ts';
import type { Effort, ModelInfo } from '../../../src/shared/model/providers.ts';

const OPUS = 'claude:claude-opus-5-5';
const SOL = 'codex:gpt-6.1-sol';
const MODES: Record<string, ModeInfo> = {
  general: mode('chat', { key: 'general' }),
  video: mode('video-animation', { key: 'video' }),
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

test('models.list: what runs now, best first, facts per line and our note; an old copy\'s AA index shows nowhere; no fit per kind of work', async () => {
  const raw = TEST_PRIORS.data;
  const priors = Priors.parse({
    ...raw,
    models: raw.models.map((entry) => entry.match === 'claude-opus-5-5*' ? { ...entry, smarts: 94, note: 'Good for: leading.' } : entry),
    aaIndex: { claudeopus55: 59.04, 'Not A Base': 3, gpt6luna: 'x' },
  });
  const h = await standardSetup({ priors });
  const text = await list(h.services, agent('ag_ada'), 'general');
  assert.match(text, /^Models that run now, best first:/);
  assert.match(lineOf(text, OPUS), /\(Claude Opus 5\.5\) · frontier · plan · low–max · smarts 94 · Good for: leading\. · takes in: pictures$/);
  assert.doesNotMatch(text, /\bAA\b|59\.04/, 'no AA column, also from a copy that still carries one');
  assert.ok(text.indexOf(`- ${OPUS} `) < text.indexOf('- codex:gpt-6-luna '), text);
  assert.doesNotMatch(text, /fit [+-]|ceiling/);
  assert.match(text, /Accounts, in the order a turn takes them:\n- acc_/);
  assert.match(text, /I have no model of my own: .* models\.set names another model, effort or account for me/);
});

test('agents.update checks the pin against the catalog and stores its catalog id', async () => {
  const h = await standardSetup();
  const boss = agent('ag_boss', { mode: 'manager' });
  const report = agent('ag_rep', { managerId: 'ag_boss' });
  h.agents.set(boss.id, boss);
  h.agents.set(report.id, report);
  Object.assign(h.services.org, { canManage: () => true, spaces: () => [] });
  const update = async (args: Record<string, unknown>, who = boss) => updateTool.run(args, ctxFor(withModes(h.services), who, who.mode));

  const bad = await update({ agent: report.id, model: 'claude-opus-9' });
  assert.equal(bad.isError, true);
  assert.match(textOf(bad), /Unknown model "claude-opus-9"\. models\.list shows the models I can pin/);
  assert.equal(h.agents.get(report.id)!.modelPolicy.pin, undefined, 'nothing stored');
  assert.equal((await update({ agent: report.id, model: 'openai:claude-opus-5-5' })).isError, true, 'a provider-qualified id never moves provider');

  const bare = await update({ agent: report.id, model: 'claude-opus-5-5', effort: 'high' });
  assert.equal(bare.isError, undefined, textOf(bare));
  assert.deepEqual(h.agents.get(report.id)!.modelPolicy, { pin: OPUS, effort: 'high', pinBy: { name: 'ag_boss', at: T0 } }, 'B-083: who set it');
  assert.equal((bare.structured as { model?: string }).model, OPUS);
  assert.equal((await update({ agent: report.id, model: 'GPT-6.1 Sol' })).isError, undefined);
  assert.equal(h.agents.get(report.id)!.modelPolicy.pin, SOL, 'a display name resolves');
  assert.equal((await update({ agent: report.id, model: '' })).isError, undefined);
  assert.equal(h.agents.get(report.id)!.modelPolicy.pin, undefined, "'' = automatic routing");
  assert.equal((await update({ model: OPUS }, report)).isError, undefined, 'an agent may pin its own model');

  // A model without a usable account is pinned with a note; a specialist cannot run an agent.
  h.accounts.upsert(account('acc_claude', 'claude', { state: 'needs_login' }), false);
  await h.catalog.refresh({ force: true });
  const later = await update({ agent: report.id, model: OPUS });
  assert.match((later.structured as { note?: string }).note ?? '', /no usable account right now/);
  const tts: ModelInfo = { id: 'openai:gpt-6-luna-tts', provider: 'openai', model: 'gpt-6-luna-tts', name: 'Luna TTS', engine: 'openai', efforts: [], caps: {}, tier: 'small', strengths: { chat: -1, tts: 0 }, available: true, accounts: ['acc_oa'], functions: ['tts'] };
  assert.deepEqual(specialistKinds(tts), ['tts']);
  assert.equal(specialistKinds(h.catalog.get(SOL)!), undefined);
  const real = h.services.catalog;
  h.services.catalog = { ...real, list: () => [...real.list(), tts], get: (id: string) => (id === tts.id ? tts : real.get(id)), refresh: async () => {} } as typeof real;
  const special = await update({ agent: report.id, model: tts.id });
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
    const out = await update({ agent: report.id, model: pin });
    assert.equal(out.isError, undefined, textOf(out));
    assert.equal(pinned(), OPUS, `${pin} pins the plan copy`);
    assert.equal((out.structured as { note?: string }).note,
      `Several models match "${pin}": pinned ${OPUS} (plan); also anthropic:claude-opus-5-5 (API key), openai:claude-opus-5-5 (API key). Pass one of those ids to pin it instead.`);
  }
  const decision = await h.router.route({ agent: h.agents.get(report.id)!, mode: MODES.general });
  assert.equal(decision.modelId, OPUS);
  assert.equal(decision.accountId, 'acc_claude', 'the pinned report runs on the plan');

  const explicit = await update({ agent: report.id, model: 'anthropic:claude-opus-5-5' });
  assert.equal(pinned(), 'anthropic:claude-opus-5-5', 'an exact id pins that copy');
  assert.equal((explicit.structured as { note?: string }).note, undefined);

  // Without a usable plan account the available API-key copy wins over the unavailable plan copy.
  h.accounts.upsert(account('acc_claude', 'claude', { state: 'needs_login' }), false);
  await h.catalog.refresh({ force: true });
  const fallback = await update({ agent: report.id, model: 'Claude Opus 5.5' });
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
  await update({ agent: 'ag_rep', model: SOL, effort: 'high' });
  assert.deepEqual(policy().pinBy, person, 'the same pin again keeps the person\'s origin');
  await update({ agent: 'ag_rep', effort: 'auto' });
  assert.deepEqual(policy().pinBy, person, 'no pin argument keeps it');
  await update({ model: OPUS }, h.agents.get('ag_rep')!);
  assert.deepEqual(policy().pinBy, { name: 'Lena', at: T0, self: true }, 'my own pin');
  assert.match(modelList({ services: h.services, agent: h.agents.get('ag_rep')! }), /My model is claude:claude-opus-5-5\./);
  await update({ agent: 'ag_rep', model: SOL });
  assert.deepEqual(policy().pinBy, { name: 'Konrad', at: T0 }, 'a manager\'s pin names the manager');
  await update({ agent: 'ag_rep', model: 'auto' });
  assert.equal(policy().pin, undefined);
  assert.equal(policy().pinBy, undefined, 'a cleared pin has no origin');
});
