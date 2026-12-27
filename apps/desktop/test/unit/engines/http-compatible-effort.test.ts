// Owns: Compatible metadata -> catalog -> runtime clamp -> actual HTTP request regression.
// Never: calls an external provider or claims model acceptance from a fixture.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Effort, ProviderId } from '../../../src/shared/model/providers.ts';
import { CompatibleEngine } from '../../../src/runtime/engines/http/compatible.ts';
import { compatibleEffort, compatibleReasoning } from '../../../src/runtime/engines/http/compatible.ts';
import { buildModel } from '../../../src/runtime/models/catalog-merge.ts';
import { clampEffort } from '../../../src/runtime/models/efforts.ts';
import { takesIn } from '../../../src/runtime/models/hears.ts';
import { Priors } from '../../../src/runtime/models/priors.ts';
import { account, turnInput } from './fakes.ts';
import { sendJson, sendSse, serve } from './http-fixture.ts';

for (const provider of ['compatible', 'vllm', 'ollama', 'google', 'xai', 'lmstudio', 'llamacpp', 'groq'] as ProviderId[]) {
  test(`effort: unknown ${provider} does not invent support from foreign metadata`, () => {
    const profile = compatibleEffort(provider, { reasoning: { supported_efforts: null }, effort: { supported_levels: ['high'] } });
    assert.deepEqual(profile, { efforts: ['none'] });
    assert.deepEqual(compatibleReasoning(profile, 'high'), {});
  });
}

for (const reasoning of [undefined, {}, { supported_efforts: [] }, { supported_efforts: 'high' }, { supported_efforts: ['ultra', 'minimal', 'default', 7] }, { supported_efforts: ['none'], mandatory: true }]) {
  test(`effort: missing/malformed/unsupported router metadata ${JSON.stringify(reasoning)}`, () => {
    assert.deepEqual(compatibleEffort('openrouter', { reasoning }), { efforts: ['none'] });
  });
}

test('effort: OpenRouter null means all app levels; mandatory excludes none; defaults stay separate', () => {
  assert.deepEqual(compatibleEffort('openrouter', { reasoning: { supported_efforts: null, default_enabled: false, default_effort: 'high' } }), {
    efforts: ['none', 'low', 'medium', 'high', 'xhigh', 'max'], defaultEffort: 'none', wire: 'openrouter',
  });
  const mandatory = compatibleEffort('openrouter', { reasoning: { supported_efforts: null, mandatory: true, default_effort: 'none' } });
  assert.deepEqual(mandatory.efforts, ['low', 'medium', 'high', 'xhigh', 'max']);
  assert.deepEqual(compatibleReasoning(mandatory, 'none'), { reasoning: { effort: 'low' } });
});

for (const [provider, metadata, wanted, expected, wire] of [
  ['openrouter', { reasoning: { supported_efforts: null, default_effort: 'high' } }, 'low', 'low', { reasoning: { effort: 'low' } }],
  ['openrouter', { reasoning: { supported_efforts: null } }, 'xhigh', 'xhigh', { reasoning: { effort: 'xhigh' } }],
  ['openrouter', { reasoning: { supported_efforts: null } }, 'max', 'max', { reasoning: { effort: 'max' } }],
  ['openrouter', { reasoning: { supported_efforts: ['none', 'high'] } }, 'none', 'none', { reasoning: { effort: 'none' } }],
  ['openrouter', { reasoning: { supported_efforts: ['low', 'high'], mandatory: true } }, 'none', 'low', { reasoning: { effort: 'low' } }],
  ['deepseek', { effort: { supported_levels: ['low', 'high', 'max'], default_level: 'high' } }, 'max', 'max', { reasoning_effort: 'max' }],
  ['deepseek', { effort: { supported_levels: ['low', 'high', 'max'] } }, 'medium', 'high', { reasoning_effort: 'high' }],
  ['deepseek', { effort: { supported_levels: ['low', 'high', 'max'] } }, 'none', 'none', { thinking: { type: 'disabled' } }],
  ['vllm', {}, 'low', 'none', {}],
  ['openrouter', { supported_parameters: ['reasoning'] }, 'low', 'none', {}],
] as const) {
  test(`effort: ${provider} listing -> catalog -> clamp ${wanted}/${expected} -> HTTP wire`, async (t) => {
    const server = await serve((req, res) => {
      if (req.path.endsWith('/models')) sendJson(res, 200, { data: [{ id: provider === 'deepseek' ? 'deepseek-flash' : 'qa-model', ...metadata }] });
      else sendSse(res, [{ choices: [{ delta: { content: 'ok' }, finish_reason: 'stop' }] }, '[DONE]']);
    });
    t.after(() => server.close());
    const acc = account({ provider, baseUrl: `${server.url}/v1` });
    const engine = new CompatibleEngine({ apiKey: async () => 'fixture-key' });
    const [listed] = await engine.listModels(acc);
    const model = buildModel({ provider, engine: 'compatible', listed, priors: Priors.empty() });
    const effort = clampEffort(wanted as Effort, model.efforts);
    assert.equal(effort, expected);
    const result = await engine.run(turnInput({ account: acc, model: model.model, effort }).input);
    assert.equal(result.stop, 'done', JSON.stringify(result.error));
    const body = server.hits('/v1/chat/completions')[0].body;
    assert.deepEqual(Object.fromEntries(['reasoning', 'reasoning_effort', 'thinking'].filter((key) => key in body).map((key) => [key, body[key]])), wire);
  });
}

test('2.1.100: a listing that names its models\' inputs (OpenRouter\'s, 22.12.2026) says who sees and hears; one that does not leaves it open', async (t) => {
  const server = await serve((_req, res) => sendJson(res, 200, { data: [
    { id: 'anthropic/claude-opus-5.6', architecture: { input_modalities: ['text', 'image', 'file'] } },
    { id: 'openai/gpt-6.3-astra', architecture: { input_modalities: ['file', 'image', 'text', 'audio'] } },
    { id: 'z-ai/glm-5.3', architecture: { input_modalities: ['text'] } },
    { id: 'google/gemini-3.8-flash' },
    { id: 'odd/list', architecture: { input_modalities: 'text' } },
  ] }));
  t.after(() => server.close());
  const listed = await new CompatibleEngine({ apiKey: async () => 'fixture-key' }).listModels(account({ provider: 'openrouter', baseUrl: `${server.url}/v1` }));
  const tags = Object.fromEntries(listed.map((row) => {
    const { caps, model } = buildModel({ provider: 'openrouter', engine: 'compatible', listed: row, priors: Priors.empty() });
    return [model, [caps.vision, caps.audioIn, takesIn({ engine: 'compatible', model, caps })]];
  }));
  assert.deepEqual(tags, {
    'anthropic/claude-opus-5.6': [true, false, 'pictures'],
    'openai/gpt-6.3-astra': [true, true, 'pictures, sound'],
    'z-ai/glm-5.3': [false, false, 'text only'],
    'google/gemini-3.8-flash': [undefined, undefined, 'sound'],
    'odd/list': [undefined, undefined, undefined],
  });
});

test('effort: cache is account/endpoint specific and a new engine reacquires provider metadata', async (t) => {
  let enabled = true;
  const server = await serve((req, res) => {
    if (req.path.endsWith('/models')) sendJson(res, 200, { data: [{ id: 'same', ...(enabled ? { reasoning: { supported_efforts: ['low', 'high'] } } : {}) }] });
    else sendSse(res, [{ choices: [{ delta: { content: 'ok' }, finish_reason: 'stop' }] }, '[DONE]']);
  });
  t.after(() => server.close());
  const acc = account({ provider: 'openrouter', baseUrl: `${server.url}/a` });
  const engine = new CompatibleEngine({ apiKey: async () => 'fixture-key' });
  assert.deepEqual((await engine.listModels(acc))[0].efforts, ['low', 'high']);
  enabled = false;
  assert.deepEqual((await engine.listModels({ ...acc, baseUrl: `${server.url}/b` }))[0].efforts, ['none']);
  assert.deepEqual((await engine.listModels({ ...acc, id: 'other' }))[0].efforts, ['none']);
  enabled = true;
  const restarted = new CompatibleEngine({ apiKey: async () => 'fixture-key' });
  await restarted.run(turnInput({ account: acc, model: 'same', effort: 'high' }).input);
  assert.deepEqual(server.hits('/a/chat/completions')[0].body.reasoning, { effort: 'high' });
  enabled = false;
  assert.deepEqual((await engine.listModels(acc))[0].efforts, ['none']);
  const stale = await engine.run(turnInput({ account: acc, model: 'same', effort: 'high' }).input);
  assert.equal(stale.stop, 'error');
  assert.match(stale.error?.message ?? '', /capabilities changed/);
  assert.equal(server.hits('/a/chat/completions').length, 1, 'stale catalog effort is not silently omitted');
});

test('effort: DeepSeek disable is limited to documented models, no aliases in capability lists', () => {
  const metadata = { effort: { supported_levels: ['low', 'high', 'max', 'off', 'default', 'minimal'], default_level: 'default' } };
  assert.deepEqual(compatibleEffort('deepseek', { id: 'old-or-unknown', ...metadata }), { efforts: ['low', 'high', 'max'], wire: 'deepseek' });
  assert.deepEqual(compatibleEffort('deepseek', { id: 'deepseek-v4-pro', ...metadata }), { efforts: ['none', 'low', 'high', 'max'], wire: 'deepseek' });
});

for (const mode of ['video', 'refused', 'pictures'] as const) {
  test('video tool result over HTTP: ' + mode, async (t) => {
    const id = 'future/reader';
    let turn = 0;
    const listedVideo = mode !== 'pictures';
    const server = await serve((req, res) => {
      if (req.path.endsWith('/models')) {
        sendJson(res, 200, { data: [{ id, architecture: { input_modalities: ['text', 'image', ...(listedVideo ? ['video'] : [])] } }] });
        return;
      }
      turn++;
      if (turn === 2 && mode === 'refused') {
        sendJson(res, 400, { error: { message: 'Video data URL not supported' } });
        return;
      }
      if (turn === 1 || (turn === 2 && mode === 'video')) {
        const tool_calls = [{ index: 0, id: 'tool' + turn, type: 'function', function: { name: 'media__view', arguments: '{}' } }];
        sendSse(res, [{ choices: [{ delta: { tool_calls }, finish_reason: 'tool_calls' }] }, '[DONE]']);
        return;
      }
      sendSse(res, [{ choices: [{ delta: { content: 'ok' }, finish_reason: 'stop' }] }, '[DONE]']);
    });
    t.after(() => server.close());
    const acc = account({ provider: 'openrouter', baseUrl: server.url + '/v1' });
    const engine = new CompatibleEngine({ apiKey: async () => 'fixture-key' });
    const [listed] = await engine.listModels(acc);
    const model = buildModel({ provider: 'openrouter', engine: 'compatible', listed, priors: Priors.empty() });
    assert.equal(takesIn(model), listedVideo ? 'pictures, video' : 'pictures');
    assert.equal(takesIn(buildModel({ provider: 'compatible', engine: 'compatible', listed, priors: Priors.empty() })), 'pictures');
    const tools = [{ name: 'media.view', description: 'Look', inputSchema: { type: 'object', properties: {} } }];
    let calls = 0;
    const callTool = async () => ({ content: ++calls === 1
      ? [{ type: 'video', mime: 'video/mp4', dataBase64: 'YWJj' }]
      : [{ type: 'text', text: 'next' }] });
    const result = await engine.run(turnInput({ account: acc, model: id, effort: 'none', tools, callTool }).input);
    assert.equal(result.stop, 'done', JSON.stringify(result.error));
    const hits = server.hits('/v1/chat/completions');
    assert.equal(hits.length, listedVideo ? 3 : 2);
    const has = hits.map((h) => JSON.stringify(h.body).includes('data:video/mp4;base64,YWJj'));
    assert.deepEqual(has, listedVideo ? [false, true, false] : [false, false]);
    if (listedVideo) assert.deepEqual(hits[1].body.messages.at(-1).content.at(-1), { type: 'video_url', video_url: { url: 'data:video/mp4;base64,YWJj' } });
    if (mode === 'refused') assert.match(JSON.stringify(hits[2].body), /Video input refused/);
  });
}
