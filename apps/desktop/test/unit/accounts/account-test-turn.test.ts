// 24.4.67 (10.12.2026): a promo API key passed Test and was refused on the first chat message – Test only listed the models.
// accounts.test now sends one tiny chat turn through the real engine, on the model a chat would take, with the account's
// own auth: a key that lists and refuses turns red with the provider's words. Real HTTP engines, a made-up provider.
// Owns: nothing in production. Never uses the network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { testEndpoint, type EndpointTestDeps } from '../../../src/runtime/accounts/endpoint-test.ts';
import { AnthropicEngine } from '../../../src/runtime/engines/http/anthropic.ts';
import { CompatibleEngine } from '../../../src/runtime/engines/http/compatible.ts';
import type { Account } from '../../../src/shared/model/providers.ts';

const KEY = 'made-up-promo-key-0123456789';
const PROMO = { type: 'error', error: { type: 'permission_error', message: `Promotional credits of key ${KEY} cannot be used with this model.` } };

type Reply = (path: string) => Response;
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const sse = (events: unknown[]) => new Response(events.map((data) => `data: ${JSON.stringify(data)}\n\n`).join(''), { headers: { 'Content-Type': 'text/event-stream' } });
const ANSWER = () => sse([
  { type: 'message_start', message: { usage: { input_tokens: 20 } } },
  { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
  { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'OK' } },
  { type: 'content_block_stop', index: 0 },
  { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 1 } },
]);
const MODELS = { data: [{ id: 'claude-haiku-5-5' }, { id: 'claude-opus-5-5' }] };

/** The form's Test with the real engine of `kind` against a provider that answers its turn with `turn`. */
function form(kind: 'anthropic' | 'compatible', turn: Reply, over: Partial<EndpointTestDeps> = {}) {
  const sent: Array<{ path: string; headers: Record<string, string>; body: Record<string, unknown> }> = [];
  const keys = new Map<string, string>();
  const deps = {
    apiKey: async (one: Account) => keys.get(one.id),
    fetch: async (url: string, init: RequestInit) => {
      const path = new URL(url).pathname;
      if (init.method !== 'POST') return json(200, path.endsWith('/key') ? { data: {} } : MODELS);
      sent.push({ path, headers: init.headers as Record<string, string>, body: JSON.parse(String(init.body)) });
      return turn(path);
    },
  };
  const engine = kind === 'anthropic' ? new AnthropicEngine(deps) : new CompatibleEngine(deps);
  const full: EndpointTestDeps = {
    engine: () => engine, keys, secrets: { read: async () => KEY }, now: () => 1, settings: { get: () => ({ routing: { allowPaidFallback: true } }) },
    chatModel: async () => ({ id: 'anthropic:claude-opus-5-5', model: 'claude-opus-5-5', engine: kind, effort: kind === 'anthropic' ? 'medium' : 'none' }), ...over,
  };
  return { sent, keys, deps: full };
}

test('a key that lists its models but is refused a chat turn is red, with the provider\'s own words and what to do', async () => {
  const h = form('anthropic', () => json(403, PROMO));
  await assert.rejects(testEndpoint({ provider: 'anthropic', apiKey: KEY }, h.deps), (error: Error) => {
    assert.ok(error.message.startsWith(`The model list loaded, but the provider rejected a test message to claude-opus-5-5. Check that your API key has access to this model and your API account has enough credit, or try another key. The provider said: “Promotional credits of key `), error.message);
    assert.ok(!error.message.includes(KEY), 'the key a provider echoes is removed');
    return true;
  });
  assert.equal(h.keys.size, 0, 'the key is gone after the test');
});

test('a rate limit does not claim that the key is out of credit', async () => {
  const h = form('compatible', () => json(429, { error: { code: 429, message: 'Too many requests.' } }));
  await assert.rejects(testEndpoint({ provider: 'openrouter', apiKey: KEY }, h.deps), (error: Error) => {
    assert.ok(error.message.includes('Wait a moment and try again') && error.message.includes('“Too many requests.”'), error.message);
    assert.ok(!error.message.includes('out of credit'), error.message);
    assert.equal(h.sent.length, 1);
    return true;
  });
});

test('one click sends one inference request even when the model asks to call a tool', async () => {
  const tool = () => sse([
    { type: 'message_start', message: { usage: { input_tokens: 20 } } },
    { type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: 'toolu_test', name: 'clock_now', input: {} } },
    { type: 'content_block_stop', index: 0 },
    { type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 1 } },
  ]);
  const h = form('anthropic', tool);
  await assert.rejects(testEndpoint({ provider: 'anthropic', apiKey: KEY }, h.deps), /stops after one request/);
  assert.equal(h.sent.length, 1);
  assert.equal(h.keys.size, 0);
});

test('green: the engine\'s own chat request – the chat\'s model, its auth, a system prompt and a tool', async () => {
  const h = form('anthropic', ANSWER);
  assert.deepEqual(await testEndpoint({ provider: 'anthropic', apiKey: KEY }, h.deps), { models: ['claude-haiku-5-5', 'claude-opus-5-5'], answered: 'claude-opus-5-5' });
  const [turn] = h.sent;
  assert.equal(h.sent.length, 1);
  assert.deepEqual([turn.path, turn.headers['x-api-key'], turn.body.model, turn.body.stream], ['/v1/messages', KEY, 'claude-opus-5-5', true]);
  assert.equal((turn.body.tools as unknown[]).length, 1);
  assert.ok(turn.body.system && turn.body.thinking && turn.body.max_tokens, 'as the chat sends it, its output limit included');
});

test('a key billed per use while paid use is off: a message only for the person\'s own click, else none is sent', async () => {
  const off = { settings: { get: () => ({ routing: { allowPaidFallback: false } }) } };
  const agentCall = form('anthropic', ANSWER, off);
  assert.deepEqual(await testEndpoint({ provider: 'anthropic', apiKey: KEY }, agentCall.deps), { models: ['claude-haiku-5-5', 'claude-opus-5-5'], untried: 'paid' });
  assert.equal(agentCall.sent.length, 0);
  const click = form('anthropic', ANSWER, off);
  assert.equal((await testEndpoint({ provider: 'anthropic', apiKey: KEY, allowPaid: true }, click.deps)).answered, 'claude-opus-5-5');
  assert.equal(click.sent.length, 1);
});
