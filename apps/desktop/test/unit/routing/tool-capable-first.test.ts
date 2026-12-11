// 3.1.223 (Sara's first setup on 0.3.52: "Your Manager answers with gemma3:1b" – a 1B model that cannot do tool work):
// Ollama says per model whether it can call tools (/api/show `capabilities`; gemma3 lists none), the catalog keeps that as
// caps.tools, and the router prefers a model that can – a preference like the tier, never a refusal – so the first setup's
// "answers with" line names the one that can. When none can, the About card says so (first-run-model.ts cannotUseTools).
// Owns: these assertions only. Never: a real Ollama.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { account as fakeAccount, agent, mode, setup } from '../models/harness.ts';
import { selectCandidates } from '../../../src/runtime/accounts/candidates.ts';
import { CompatibleEngine } from '../../../src/runtime/engines/http/compatible.ts';
import { account as engineAccount } from '../engines/fakes.ts';
import { sendJson, serve } from '../engines/http-fixture.ts';
import { cannotUseTools } from '../../../src/ui/onboarding/first-run-model.ts';
import type { EngineModel } from '../../../src/runtime/engines/types.ts';
import type { EngineId } from '../../../src/shared/model/providers.ts';

const model = (id: string, tools?: boolean): EngineModel => ({ model: id, name: id, efforts: ['none'], ...(tools === undefined ? {} : { tools }) });

async function manager(listed: EngineModel[]) {
  const h = setup();
  h.accounts.upsert(fakeAccount('acc_ollama', 'ollama', { baseUrl: 'http://127.0.0.1:11434' }), false);
  h.accounts.candidates = (engine: EngineId, name?: string) => selectCandidates(h.accounts.accounts, engine, h.clock.now(), name);
  h.engine('compatible').lists.set('ollama', listed);
  await h.catalog.refresh({ force: true });
  h.addChat('ch_1', ['ag_1']);
  return { h, route: () => h.router.route({ agent: agent('ag_1'), mode: mode('chat') }) };
}

test('gemma3:1b (no tools) beside gemma4:12b (tools): the Manager answers with gemma4:12b', async () => {
  const { route } = await manager([model('gemma3:1b', false), model('gemma4:12b', true)]);
  assert.equal((await route()).modelId, 'ollama:gemma4:12b');
});

test('only gemma3:1b: it is still picked (never a refusal), and the card can say it cannot use tools', async () => {
  const { h, route } = await manager([model('gemma3:1b', false)]);
  assert.equal((await route()).modelId, 'ollama:gemma3:1b');
  assert.equal(cannotUseTools(h.catalog.list(), 'ollama:gemma3:1b'), true);
  assert.equal(cannotUseTools(h.catalog.list(), undefined), false);
});

test('only the tool-capable model is limited: the no-tools gemma3:1b still answers (never a refusal)', async () => {
  const h = setup();
  h.accounts.upsert(fakeAccount('acc_ollama', 'ollama', { baseUrl: 'http://127.0.0.1:11434' }), false);
  h.accounts.upsert(fakeAccount('acc_or', 'openrouter', { baseUrl: 'https://openrouter.ai/api/v1' }), false);
  h.accounts.candidates = (engine: EngineId, name?: string) => selectCandidates(h.accounts.accounts, engine, h.clock.now(), name);
  h.engine('compatible').lists.set('ollama', [model('gemma3:1b', false)]);
  h.engine('compatible').lists.set('openrouter', [model('google/gemini-3.8-flash', true)]);
  await h.catalog.refresh({ force: true });
  h.addChat('ch_1', ['ag_1']);
  h.accounts.markLimited('acc_or', h.clock.now() + 3600_000); // the only tool-capable model has no usable account now
  assert.equal((await h.router.route({ agent: agent('ag_1'), mode: mode('chat') })).modelId, 'ollama:gemma3:1b');
});

test('a server that does not say (no capabilities) counts as able', async () => {
  const { h, route } = await manager([model('gemma3:1b', false), model('mystery:7b')]);
  assert.equal((await route()).modelId, 'ollama:mystery:7b');
  assert.equal(cannotUseTools(h.catalog.list(), 'ollama:mystery:7b'), false);
});

test('Ollama\'s /api/show capabilities become the model list\'s tools flag; a server without them says nothing', async (t) => {
  const caps: Record<string, string[] | undefined> = { 'gemma3:1b': ['completion', 'vision'], 'gemma4:12b': ['completion', 'tools', 'vision'], old: undefined };
  const server = await serve((req, res) => {
    if (req.path === '/v1/models') sendJson(res, 200, { data: Object.keys(caps).map((id) => ({ id })) });
    else sendJson(res, 200, { model_info: {}, ...(caps[req.body?.model] ? { capabilities: caps[req.body.model] } : {}) });
  });
  t.after(() => server.close());
  const listed = await new CompatibleEngine({ apiKey: async () => undefined }).listModels(engineAccount({ provider: 'ollama', baseUrl: `${server.url}/v1` }));
  assert.deepEqual(listed.map((m) => [m.model, m.tools]), [['gemma3:1b', false], ['gemma4:12b', true], ['old', undefined]]);
});
