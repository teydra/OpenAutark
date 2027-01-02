// B-078 (D14, D16): the agent's temperature (EngineTurnInput.temperature, model.set) on the HTTP API engines – the OpenAI
// Responses API sends it to models without reasoning (0..2) and drops it for the reasoning families; the Anthropic API sends
// it to models without thinking (clamped to its 0..1) and drops it for the adaptive models; without one nothing is sent;
// engines/http/temperature.ts answers model.set's "does it reach" from the same rules. B-083: effort none goes on the wire
// and a reasoning model that takes none gets the temperature there; Gemini 3+ on a compatible server keeps its default;
// takesTemperature reads the step's effort, so model.set's answer matches what the engine sends. B-083 (live 09.11.2026):
// Claude samples only without thinking (4.6 and older, claudeSamples); Opus 4.7+, every 5.x, Fable and Mythos never. Owner
// 09.11.: thinking is never turned off for it – a 4.6 model keeps adaptive thinking and its own setting, Claude Code sends
// none, a gateway's Claude ids get one only at effort none; the older models the API runs without thinking anyway take it.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AnthropicEngine, anthropicTemperature } from '../../../src/runtime/engines/http/anthropic.ts';
import { compatibleTemperature } from '../../../src/runtime/engines/http/compatible.ts';
import { OpenAiEngine, openAiTemperature } from '../../../src/runtime/engines/http/openai.ts';
import { takesTemperature } from '../../../src/runtime/engines/http/temperature.ts';
import { account, turnInput } from './fakes.ts';
import { sendSse, serve } from './http-fixture.ts';

const KEY = 'sk-test-0123456789abcdef';

const anthropicText = [
  { type: 'message_start', message: { id: 'm', type: 'message', role: 'assistant', content: [], stop_reason: null, usage: { input_tokens: 1, output_tokens: 1 } } },
  { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
  { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Ok.' } },
  { type: 'content_block_stop', index: 0 },
  { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 1 } },
  { type: 'message_stop' },
];
const openAiText = [{ type: 'response.output_text.delta', delta: 'Ok.' }, { type: 'response.completed', response: { id: 'r', status: 'completed', output: [{ type: 'message', id: 'm', status: 'completed', role: 'assistant', content: [{ type: 'output_text', text: 'Ok.', annotations: [] }] }], usage: { input_tokens: 1, output_tokens: 1 } } }];

async function body(kind: 'anthropic' | 'openai', model: string, temperature: number | undefined, effort?: string) {
  const server = await serve((_req, res) => sendSse(res, kind === 'anthropic' ? anthropicText : openAiText));
  const engine = kind === 'anthropic' ? new AnthropicEngine({ apiKey: async () => KEY }) : new OpenAiEngine({ apiKey: async () => KEY });
  const acc = account({ provider: kind, auth: 'api', baseUrl: `${server.url}/v1` });
  const result = await engine.run(turnInput({ account: acc, model, ...(effort ? { effort } : {}), ...(temperature !== undefined ? { temperature } : {}) }).input);
  await server.close();
  assert.equal(result.stop, 'done');
  return server.requests[0].body;
}

test('openai (B-083): effort none goes on the wire; a reasoning model takes the temperature only there and only when it takes none', async () => {
  const none = await body('openai', 'gpt-6-sol', 0.3, 'none');
  assert.deepEqual(none.reasoning, { effort: 'none' }, 'left out, the model would reason at its default medium');
  assert.equal(none.temperature, 0.3);
  const low = await body('openai', 'gpt-6-sol', 0.3, 'low');
  assert.deepEqual(low.reasoning, { effort: 'low', summary: 'auto' });
  assert.equal(low.temperature, undefined, 'above none the field is refused');
  for (const model of ['gpt-6-astra', 'gpt-6.1-sol']) {
    const refused = await body('openai', model, 0.3, 'none');
    assert.deepEqual(refused.reasoning, { effort: 'low', summary: 'auto' }, `${model} refuses none, so it runs at low`);
    assert.equal(refused.temperature, undefined);
  }
  assert.equal((await body('openai', 'gpt-4.1', 0.3, 'none')).reasoning, undefined, 'a model without reasoning gets no reasoning field');
  assert.equal(openAiTemperature('gpt-6-luna', 0.5, 'none'), 0.5);
  assert.equal(openAiTemperature('gpt-6.1-terra', 0.5, 'none'), 0.5);
  assert.equal(openAiTemperature('gpt-6-sol', 0.5), undefined, 'without an effort a reasoning model counts as reasoning');
  assert.equal(openAiTemperature('o4-mini', 0.5, 'none'), undefined);
});

test('compatible (B-083): Gemini 3 and later keep their default temperature; Gemini 2.5 and other models get it', () => {
  for (const model of ['gemini-3-pro-preview', 'google/gemini-3.8-flash', 'models/gemini-3-flash', 'Gemini-4-Argon']) assert.equal(compatibleTemperature(model, 0.2), undefined, model);
  assert.equal(compatibleTemperature('gemini-2.5-flash', 0.2), 0.2);
  assert.equal(compatibleTemperature('google/gemini-2.5-pro', 0.2), 0.2);
  assert.equal(compatibleTemperature('llama3.3', 3), 2, 'clamped to 0..2');
  assert.equal(compatibleTemperature('llama3.3', undefined), undefined);
});

test('compatible (B-083 review): a gateway\'s Claude ids follow the Claude rule (0..1), its GPT-5+/6 and o-series ids the OpenAI rule', () => {
  for (const model of ['anthropic/claude-opus-5.5', 'anthropic/claude-sonnet-5.5', 'anthropic/claude-opus-4.7', 'claude-haiku-5-5', 'anthropic/claude-sonnet-4.6', 'openai/gpt-6.1-sol', 'openai/gpt-6-sol', 'gpt-5.2', 'openai/o4-mini']) {
    assert.equal(compatibleTemperature(model, 0.2, 'none'), undefined, model);
    assert.equal(takesTemperature('compatible', model, 'none'), false, model);
  }
  assert.equal(compatibleTemperature('anthropic/claude-3.7-sonnet', 1.5, 'none'), 1, 'the Claude range ends at 1');
  assert.equal(compatibleTemperature('us.anthropic.claude-haiku-4-5-20251001-v1:0', 0.2, 'none'), 0.2);
  for (const effort of ['low', 'high', undefined] as const) {
    assert.equal(compatibleTemperature('us.anthropic.claude-haiku-4-5-20251001-v1:0', 0.2, effort), undefined, `owner 09.11.: above none the gateway thinks (${effort})`);
    assert.equal(takesTemperature('compatible', 'anthropic/claude-3.7-sonnet', effort), false, String(effort));
  }
  for (const model of ['openai/gpt-4.1', 'gpt-4o', 'openai/gpt-oss-120b', 'gpt-oss:20b']) assert.equal(compatibleTemperature(model, 1.5), 1.5, model);
});

test('anthropic: a model that still samples gets the temperature clamped to 0..1; a newer model sends none', async () => {
  assert.equal((await body('anthropic', 'claude-haiku-4-5', 0.4)).temperature, 0.4);
  assert.equal((await body('anthropic', 'claude-haiku-4-5', 1.6)).temperature, 1, 'the API\'s range ends at 1');
  const newer = await body('anthropic', 'claude-opus-5-5', 0.4, 'medium');
  assert.equal(newer.temperature, undefined, '"temperature is deprecated for this model"');
  assert.deepEqual(newer.thinking, { type: 'adaptive', display: 'summarized' });
  assert.equal((await body('anthropic', 'claude-haiku-4-5', undefined)).temperature, undefined);
  assert.equal(anthropicTemperature('claude-opus-4-5', -1), 0);
});
