// #388: a local model server whose context is too small – the refusal shapes llama.cpp, LM Studio and vLLM really send
// (engines/http/context-error.ts header) – ends the turn with one line: the server's own numbers and the step that fixes it.
// The turn runs the real CompatibleEngine against a local test server: the HTTP refusal (postJson) and the error inside the
// stream (SSE) both. Anything else keeps its own error, a cloud provider's refusal is never read as one, and no server text
// reaches the line.
// Owns: these assertions only. Never: a real model server.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CompatibleEngine } from '../../../src/runtime/engines/http/compatible.ts';
import { suggestedSize } from '../../../src/runtime/engines/http/context-error.ts';
import { account, turnInput } from './fakes.ts';
import { sendJson, sseEvent, sseHead, serve } from './http-fixture.ts';

type Reply = { status: number; body: unknown } | { stream: unknown[] };

/** One turn on `provider` whose server answers /chat/completions with `reply`; the engine's result. */
async function turn(provider: string, reply: Reply, baseUrl?: (url: string) => string) {
  const server = await serve((_req, res) => {
    if ('status' in reply) return sendJson(res, reply.status, reply.body);
    sseHead(res);
    for (const data of reply.stream) sseEvent(res, data);
    res.end();
  });
  try {
    const engine = new CompatibleEngine({ apiKey: async () => undefined });
    const acc = account({ provider, auth: 'local', baseUrl: baseUrl ? baseUrl(server.url) : `${server.url}/v1` });
    return await engine.run(turnInput({ account: acc, model: 'local-model', effort: 'none' }).input);
  } finally { await server.close(); }
}

const LLAMA_NUMBERS = { error: { code: 400, message: 'request (21300 tokens) exceeds the available context size (16384 tokens), try increasing it', type: 'exceed_context_size_error', n_prompt_tokens: 21300, n_ctx: 16384 } };
const LLAMA_FULL = { error: { code: 500, message: 'Context size has been exceeded.', type: 'server_error' } };
const LMSTUDIO_KEEP = { error: 'Trying to keep the first 21300 tokens when context the overflows. However, the model is loaded with context length of only 16384 tokens, which is not enough. Try to load the model with a larger context length, or provide a shorter input' };
const LMSTUDIO_NKEEP = { error: 'The number of tokens to keep from the initial prompt is greater than the context length (n_keep: 8485 >= n_ctx: 8192). Try to load the model with a larger context length, or provide a shorter input.' };
const LMSTUDIO_BARE = { error: 'The number of tokens to keep from the initial prompt is greater than the context length.' };
const VLLM_AT_LEAST = { error: { message: "This model's maximum context length is 16384 tokens. However, your prompt contains at least 16385 input tokens, which exceeds this limit even without any output tokens. Please reduce the length of the input prompt.", type: 'BadRequestError', param: 'input_tokens', code: 400 } };
const VLLM_OLD = { object: 'error', message: "This model's maximum context length is 16384 tokens. However, you requested 21300 tokens (13108 in the messages, 8192 in the completion). Please reduce the length of the messages or completion.", type: 'BadRequestError', param: null, code: 400 };

const CASES: Array<[string, string, Reply, string, number]> = [
  ['llama.cpp 400 with its numbers', 'llamacpp', { status: 400, body: LLAMA_NUMBERS },
    'Your local model has a context of 16,384 tokens; this request needs 21,300. Fix: restart llama.cpp with --ctx-size 32768 (or larger).', 29492],
  ['llama.cpp 500 without numbers (its cache filled)', 'llamacpp', { status: 500, body: LLAMA_FULL },
    "Your local model's context is too small for this request. Fix: restart llama.cpp with a larger --ctx-size.", 1],
  ['llama.cpp inside the stream', 'llamacpp', { stream: [{ choices: [{ delta: { content: 'Sure' } }] }, LLAMA_FULL] },
    "Your local model's context is too small for this request. Fix: restart llama.cpp with a larger --ctx-size.", 1],
  ['LM Studio 400, error as a plain string', 'lmstudio', { status: 400, body: LMSTUDIO_KEEP },
    'Your local model has a context of 16,384 tokens; this request needs 21,300. Fix: reload the model in LM Studio with a context length of 32768 (or larger).', 29492],
  ['LM Studio inside the stream, n_keep numbers', 'lmstudio', { stream: [LMSTUDIO_NKEEP] },
    'Your local model has a context of 8,192 tokens; this request needs 8,485. Fix: reload the model in LM Studio with a context length of 32768 (or larger).', 16677],
  ['LM Studio inside the stream, no numbers', 'lmstudio', { stream: [LMSTUDIO_BARE] },
    "Your local model's context is too small for this request. Fix: reload the model in LM Studio with a larger context length.", 1],
  ['vLLM 400, "at least" stays a lower bound', 'vllm', { status: 400, body: VLLM_AT_LEAST },
    'Your local model has a context of 16,384 tokens; this request needs at least 16,385. Fix: restart vLLM with --max-model-len 32768 (or larger).', 24577],
  ['vLLM 400, older top-level shape', 'vllm', { status: 400, body: VLLM_OLD },
    'Your local model has a context of 16,384 tokens; this request needs 21,300. Fix: restart vLLM with --max-model-len 32768 (or larger).', 29492],
  ['a custom server on this PC: the step of the server its shape names', 'compatible', { status: 400, body: LLAMA_NUMBERS },
    'Your local model has a context of 16,384 tokens; this request needs 21,300. Fix: restart llama.cpp with --ctx-size 32768 (or larger).', 29492],
  ['a custom server on this PC, a shape of no named server', 'compatible', { status: 400, body: { error: { message: 'too long', code: 'context_length_exceeded' } } },
    "Your local model's context is too small for this request. Fix: start the model server with a larger context.", 1],
];

for (const [name, provider, reply, line, required] of CASES) {
  test(`#388 ${name}: one line with the server's numbers and the fix`, async () => {
    const result = await turn(provider, reply);
    assert.equal(result.stop, 'error');
    assert.equal(result.error?.message, line);
    assert.equal(result.error?.code, 'bad_request', 'the model\'s size, not an outage: no cooling, no other model (accounts/failure.ts)');
    assert.equal(result.error?.details?.setup, true);
    // 3.4.60: the field Ollama's refusal carries, so the chat shows the same "too small" card (pick a bigger model, Retry)
    assert.equal(result.error?.details?.modelContextRequired, required, 'needed + 8,192 for the answer; no numbers: 1 (any other model)');
    assert.doesNotMatch(line, /Try to load|try increasing|Please reduce|exceeds the available/, 'no server text');
  });
}

test('#388 the suggested size: the next of 16k–128k that holds the request and 8,192 for the answer, larger than the server has; none past 128k', () => {
  assert.equal(suggestedSize({ held: 4096, needed: 6000 }), 16_384);
  assert.equal(suggestedSize({ held: 16_384, needed: 21_300 }), 32_768);
  assert.equal(suggestedSize({ held: 32_768, needed: 33_000 }), 65_536);
  assert.equal(suggestedSize({ held: 65_536, needed: 70_000 }), 131_072);
  assert.equal(suggestedSize({ held: 131_072, needed: 130_000 }), undefined);
  assert.equal(suggestedSize({ held: 16_384 }), undefined, 'no number from the server: no size');
});

test('#388 past 128k: the numbers, the step without a size', async () => {
  const result = await turn('llamacpp', { status: 400, body: { error: { ...LLAMA_NUMBERS.error, n_prompt_tokens: 140_000, n_ctx: 131_072 } } });
  assert.equal(result.error?.message, 'Your local model has a context of 131,072 tokens; this request needs 140,000. Fix: restart llama.cpp with a larger --ctx-size.');
});

test('#388 everything else keeps its own error', async () => {
  const generic400 = 'The model did not accept this request. Check the selected model.';
  const cases: Array<[string, string, Reply, string, ((url: string) => string)?]> = [
    ['an unrelated local 400', 'llamacpp', { status: 400, body: { error: { code: 400, message: 'tools are not supported', type: 'invalid_request_error' } } }, generic400],
    ['an unrelated local 500', 'llamacpp', { status: 500, body: { error: { code: 500, message: 'Compute error.', type: 'server_error' } } }, 'The model request failed (HTTP 500).'],
    ['a body that is no JSON', 'vllm', { status: 400, body: 'context length exceeded' }, generic400],
    ['a user text that only quotes the words', 'lmstudio', { status: 400, body: { error: { message: 'bad tool', echo: 'Context size has been exceeded.' } } }, generic400],
    ['Ollama: its own window sizing speaks (ollama-context.ts)', 'ollama', { status: 400, body: LLAMA_NUMBERS }, generic400],
    ['an unrelated error inside a local stream', 'lmstudio', { stream: [{ error: 'Model unloaded.' }] }, 'The model could not complete this turn.'],
  ];
  for (const [name, provider, reply, message, base] of cases) {
    const result = await turn(provider, reply, base);
    assert.equal(result.error?.message, message, name);
    assert.notEqual(result.error?.details?.setup, true, name);
  }
});

test('#388 a cloud provider\'s refusal is never read as a local overflow', async () => {
  for (const provider of ['openai', 'groq', 'xai']) {
    const server = await serve((_req, res) => sendJson(res, 400, LLAMA_NUMBERS));
    try {
      // a cloud provider's account on a loopback test server: endpointFor allows https or loopback http
      const engine = new CompatibleEngine({ apiKey: async () => 'sk-test' });
      const result = await engine.run(turnInput({ account: account({ provider, auth: 'api_key', baseUrl: `${server.url}/v1` }), model: 'm', effort: 'none' }).input);
      assert.equal(result.error?.message, 'The model did not accept this request. Check the selected model.', provider);
    } finally { await server.close(); }
  }
});
