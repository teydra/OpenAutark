// Ollama's context window (engines/http/ollama-context.ts): a request goes to a derived model whose num_ctx fits the
// prompt, made once; a prompt larger than the model's maximum fails with the reason; a cloud model and an Ollama that
// cannot tell keep the model as it is; Autark's window models never show in a model list.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CompatibleEngine } from '../../../src/runtime/engines/http/compatible.ts';
import { contextModelName, contextSize, isContextModel } from '../../../src/runtime/engines/http/ollama-context.ts';
import { account, turnInput } from './fakes.ts';
import { sendJson, sendSse, serve } from './http-fixture.ts';

test('window size: a power of two from 16k that fits prompt and answer, at most the model maximum', () => {
  assert.equal(contextSize(300, 262_144), 16_384);
  assert.equal(contextSize(14_000, 262_144), 16_384, '7k tokens of prompt (2 characters a token) + 8k answer');
  assert.equal(contextSize(180_000, 262_144), 131_072);
  assert.equal(contextSize(240_000, 131_072), 131_072);
  assert.equal(contextSize(40_000, 40_000), 32_768);
  assert.equal(contextSize(60_000, 40_000), 40_000, 'capped at the maximum, not the next power of two');
  assert.equal(contextSize(600_000, 131_072), undefined, 'does not fit');
  assert.equal(contextModelName('gemma4:12b', 32_768), 'autark-ctx/gemma4-12b:32k');
  assert.equal(contextModelName('library/Qwen3:30B-a3b', 40_000), 'autark-ctx/library-qwen3-30b-a3b:40000');
  assert.ok(isContextModel(contextModelName('x', 8192)));
});

function ollama(show: Record<string, unknown>) {
  return serve((req, res) => {
    if (req.path === '/api/show') sendJson(res, 200, show);
    else if (req.path === '/api/create') sendJson(res, 200, { status: 'success' });
    else if (req.path === '/v1/models') sendJson(res, 200, { data: [{ id: 'gemma4:12b' }, { id: 'autark-ctx/gemma4-12b:8k' }] });
    else sendSse(res, [{ choices: [{ delta: { content: 'ok' }, finish_reason: 'stop' }] }, '[DONE]']);
  });
}

test('a turn runs on a window model that fits it, made once with num_ctx', async (t) => {
  const server = await ollama({ model_info: { 'general.architecture': 'gemma4', 'gemma4.context_length': 262_144 } });
  t.after(() => server.close());
  const engine = new CompatibleEngine({ apiKey: async () => undefined });
  const acc = account({ provider: 'ollama', baseUrl: `${server.url}/v1` });
  const long = 'word '.repeat(6000); // ~30k characters: past Ollama's default 4096 tokens
  for (let i = 0; i < 2; i++) {
    const result = await engine.run(turnInput({ account: acc, model: 'gemma4:12b', effort: 'none', input: [{ type: 'text', text: long }] }).input);
    assert.equal(result.stop, 'done', JSON.stringify(result.error));
  }
  const sent = server.hits('/v1/chat/completions').map((hit) => hit.body.model);
  assert.deepEqual(sent, ['autark-ctx/gemma4-12b:32k', 'autark-ctx/gemma4-12b:32k']);
  const made = server.hits('/api/create');
  assert.equal(made.length, 1, 'made once, then reused');
  assert.equal(server.hits('/v1/chat/completions')[0].body.reasoning_effort, 'none', 'a thinking model does not think on a fallback turn');
  assert.deepEqual(made[0].body, { model: 'autark-ctx/gemma4-12b:32k', from: 'gemma4:12b', parameters: { num_ctx: 32_768 }, stream: false });
  assert.deepEqual((await engine.listModels(acc)).map((m) => m.model), ['gemma4:12b'], 'the window models are not the person\'s');
});

test('a turn larger than the model can hold fails with the reason, and nothing is sent', async (t) => {
  const server = await ollama({ model_info: { 'llama.context_length': 8192 } });
  t.after(() => server.close());
  const engine = new CompatibleEngine({ apiKey: async () => undefined });
  const result = await engine.run(turnInput({ account: account({ provider: 'ollama', baseUrl: `${server.url}/v1` }), model: 'small', input: [{ type: 'text', text: 'word '.repeat(6000) }] }).input);
  assert.equal(result.stop, 'error');
  assert.match(result.error?.message ?? '', /small's maximum context is 8192.*Choose a model/);
  assert.equal(server.hits('/v1/chat/completions').length, 0);
});

test('a cloud model and an Ollama without a context length keep the model as it is', async (t) => {
  for (const show of [{ remote_host: 'https://ollama.com:443', model_info: { 'gptoss.context_length': 131_072 } }, {}]) {
    const server = await ollama(show);
    t.after(() => server.close());
    const engine = new CompatibleEngine({ apiKey: async () => undefined });
    const result = await engine.run(turnInput({ account: account({ provider: 'ollama', baseUrl: `${server.url}/v1` }), model: 'gpt-oss:120b-cloud' }).input);
    assert.equal(result.stop, 'done', JSON.stringify(result.error));
    assert.equal(server.hits('/v1/chat/completions')[0].body.model, 'gpt-oss:120b-cloud');
    assert.equal(server.hits('/api/create').length, 0);
  }
});

test('other compatible servers never hear of it', async (t) => {
  const server = await ollama({ model_info: { 'x.context_length': 8192 } });
  t.after(() => server.close());
  const engine = new CompatibleEngine({ apiKey: async () => undefined });
  await engine.run(turnInput({ account: account({ provider: 'lmstudio', baseUrl: `${server.url}/v1` }), model: 'gemma4:12b' }).input);
  assert.equal(server.hits('/api/show').length, 0);
  assert.equal(server.hits('/v1/chat/completions')[0].body.model, 'gemma4:12b');
});

 test('a failed context model creation stops before the completion instead of using an unknown default', async (t) => {
  const server = await serve((req, res) => {
    if (req.path === '/api/show') sendJson(res, 200, { model_info: { 'llama.context_length': 131072 } });
    else if (req.path === '/api/create') sendJson(res, 500, { error: 'failed' });
    else sendSse(res, [{ choices: [{ delta: { content: 'ok' }, finish_reason: 'stop' }] }, '[DONE]']);
  });
  t.after(() => server.close());
  const engine = new CompatibleEngine({ apiKey: async () => undefined });
  const result = await engine.run(turnInput({ account: account({ provider: 'ollama', baseUrl: `${server.url}/v1` }), model: 'small', input: [{ type: 'text', text: 'word '.repeat(6000) }] }).input);
  assert.equal(result.stop, 'error');
  assert.match(result.error?.message ?? '', /could not set small's context to 32768 tokens.*Check that Ollama can create models/);
  assert.equal(server.hits('/v1/chat/completions').length, 0);
});
