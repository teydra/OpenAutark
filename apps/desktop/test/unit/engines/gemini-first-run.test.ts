// 11.12.2026 (3.4.24 proof on 0.3.52: a new user with only a Google Gemini key could not talk to the Manager):
//  1. Google answers 404 "no longer available to new users" for the model Auto picked – that is a gone model (details.modelGone),
//     not "check the selected model", and the provider's own words go into details.providerSaid for the log;
//  2. the real cause of the failing Manager turn on a working Gemini 3 model: its tool call comes with a thought signature
//     (extra_content.google.thought_signature) that must go back with the call, else HTTP 400 at the turn's second request.
// Owns: these assertions only. Never: a real provider or key (a loopback server; the wire shapes were checked live with models/gemini-3.5-flash).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CompatibleEngine, SKIP_SIGNATURE, googleSignatures } from '../../../src/runtime/engines/http/compatible.ts';
import { goneError, refusal } from '../../../src/runtime/engines/http/common.ts';
import { account, turnInput } from './fakes.ts';
import { sendJson, sendSse, serve } from './http-fixture.ts';

const KEY = 'AIzaSy-test-0123456789abcdef';
const chunk = (delta: Record<string, unknown>, finish: string | null = null) => ({ id: 'cc_1', object: 'chat.completion.chunk', created: 1, model: 'm', choices: [{ index: 0, delta, finish_reason: finish }] });

/** Google's own 404 body (an array with one error, as the OpenAI-compatible endpoint answers it). */
const GOOGLE_GONE = JSON.stringify([{ error: { code: 404, message: 'This model models/gemini-4-argon is no longer available to new users. Please update your code to use models/gemini-4-carbon for the latest features and improvements.', status: 'NOT_FOUND' } }]);

const refuse = (status: number, body: string, key?: string) => refusal(new Response(body, { status }), undefined, key);

test('Google 404 "no longer available to new users" is a gone model, with the provider\'s words for the log', async () => {
  const data = await refuse(404, GOOGLE_GONE);
  assert.equal(data.code, 'unavailable');
  assert.equal(data.details?.modelGone, true);
  assert.equal(data.details?.refused, 404);
  assert.match(String(data.details?.providerSaid), /models\/gemini-4-argon is no longer available to new users/);
  assert.doesNotMatch(data.message, /Check the selected model/);
  assert.deepEqual({ ...goneError(), details: undefined }, { ...data, details: undefined }, 'the same user-facing line');
});

test('other providers\' words for a model that does not exist count the same: OpenAI model_not_found, Ollama "model not found", Anthropic 404', async () => {
  assert.equal((await refuse(404, '{"error":{"message":"The model `gpt-9` does not exist","type":"invalid_request_error","code":"model_not_found"}}')).details?.modelGone, true);
  assert.equal((await refuse(404, '{"error":{"message":"model \\"llama9\\" not found, try pulling it first"}}')).details?.modelGone, true);
  assert.equal((await refuse(404, '{"type":"error","error":{"type":"not_found_error","message":"model: claude-9"}}')).details?.modelGone, true, 'a 404 that names a model');
  assert.equal((await refuse(400, '{"error":{"code":"model_not_found","message":"no such model"}}')).details?.modelGone, true, 'by the code, whatever the status');
});

test('a 404 that is not about a model, and any other refusal, stay "the model did not accept this request" – with the provider\'s message and no key', async () => {
  for (const wrong of ['{"error":"page not found"}', '404 page not found', '{"error":{"message":"Invalid URL (POST /v1/chat/completionss)","type":"invalid_request_error"}}', '{"type":"error","error":{"type":"not_found_error","message":"Not Found"}}', '[{"error":{"code":404,"message":"Requested entity was not found.","status":"NOT_FOUND"}}]']) {
    const page = await refuse(404, wrong); // a wrong address or path: the model was never the problem
    assert.equal(page.code, 'bad_request', wrong);
    assert.equal(page.details?.modelGone, undefined, wrong);
  }
  const bad = await refuse(400, `{"error":{"code":400,"message":"Function call is missing a thought_signature in functionCall parts. key=${KEY}","status":"INVALID_ARGUMENT"}}`, KEY);
  assert.equal(bad.code, 'bad_request');
  assert.equal(bad.details?.refused, 400);
  assert.match(String(bad.details?.providerSaid), /missing a thought_signature/);
  assert.doesNotMatch(JSON.stringify(bad), new RegExp(KEY), 'the key never reaches an error');
  assert.ok(String(bad.details?.providerSaid).length <= 200);
  assert.equal((await refuse(429, '{"error":{"message":"quota"}}')).details?.providerSaid, 'quota', 'a limit carries what the provider said too (#620: its card must not hide a 429 behind a fixed line)');
});

test('the engine ends a turn on the gone model with modelGone, over the real request path', async (t) => {
  const server = await serve((_req, res) => sendJson(res, 404, JSON.parse(GOOGLE_GONE)));
  t.after(() => server.close());
  const engine = new CompatibleEngine({ apiKey: async () => KEY });
  const result = await engine.run(turnInput({ account: account({ provider: 'google', auth: 'api_key', baseUrl: `${server.url}/v1` }), model: 'models/gemini-4-argon' }).input);
  assert.equal(result.stop, 'error');
  assert.equal(result.error?.details?.modelGone, true);
  assert.equal(server.hits('/v1/chat/completions').length, 1, 'asked once – the same refused model is never retried');
});

test('Gemini 3: the thought signature of a tool call goes back with it (the Manager turn failed at its second request without it)', async (t) => {
  const signature = { google: { thought_signature: 'EsUQCsIQAVjV-sig' } };
  const server = await serve((_req, res, index) => {
    if (index === 0) {
      sendSse(res, [
        chunk({ role: 'assistant', tool_calls: [{ index: 0, id: 'call_a', type: 'function', function: { name: 'tasks__create', arguments: '{"title":"X"}' }, extra_content: signature }] }),
        chunk({ tool_calls: [{ index: 1, id: 'call_b', type: 'function', function: { name: 'tasks__create', arguments: '{"title":"Y"}' } }] }),
        chunk({}, 'tool_calls'), '[DONE]',
      ]);
    } else sendSse(res, [chunk({ content: 'Done.' }, 'stop'), '[DONE]']);
  });
  t.after(() => server.close());
  const engine = new CompatibleEngine({ apiKey: async () => KEY });
  const result = await engine.run(turnInput({ account: account({ provider: 'google', auth: 'api_key', baseUrl: `${server.url}/v1` }), model: 'models/gemini-3.5-flash' }).input);
  assert.equal(result.stop, 'done');
  const calls = server.hits('/v1/chat/completions')[1].body.messages[2].tool_calls;
  assert.deepEqual(calls[0].extra_content, signature, 'the call as the model gave it');
  assert.deepEqual(calls[1].extra_content, { google: { thought_signature: SKIP_SIGNATURE } }, 'a call without one gets Google\'s documented dummy');
});

test('another server gets back exactly what it gave: no extra_content invented', async (t) => {
  const server = await serve((_req, res, index) => {
    if (index === 0) sendSse(res, [chunk({ tool_calls: [{ index: 0, id: 'call_a', type: 'function', function: { name: 'tasks__create', arguments: '{"title":"X"}' } }] }), chunk({}, 'tool_calls'), '[DONE]']);
    else sendSse(res, [chunk({ content: 'Done.' }, 'stop'), '[DONE]']);
  });
  t.after(() => server.close());
  const engine = new CompatibleEngine({ apiKey: async () => KEY });
  await engine.run(turnInput({ account: account({ provider: 'compatible', auth: 'api_key', baseUrl: `${server.url}/v1` }), model: 'm' }).input);
  assert.equal('extra_content' in server.hits('/v1/chat/completions')[1].body.messages[2].tool_calls[0], false);
});

test('googleSignatures: Google\'s endpoint always has one per call; elsewhere only what was given', () => {
  const given = { google: { thought_signature: 'abc' } };
  assert.deepEqual(googleSignatures('google', [given, undefined]), [given, { google: { thought_signature: SKIP_SIGNATURE } }]);
  assert.deepEqual(googleSignatures('google', [undefined]), [{ google: { thought_signature: SKIP_SIGNATURE } }], 'a trace call the model never made');
  assert.deepEqual(googleSignatures('openrouter', [given, undefined]), [given, undefined]);
  assert.deepEqual(googleSignatures('openrouter', [undefined, undefined]), [undefined, undefined]);
});
