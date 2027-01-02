// 11.12.2026 (3.4.24 proof on 0.3.52: a new user with only a Google Gemini key could not talk to the Manager):
//  1. Google answers 404 "no longer available to new users" for the model Auto picked – that is a gone model (details.modelGone),
//     not "check the selected model", and the provider's own words go into details.providerSaid for the log;
//  2. the real cause of the failing Manager turn on a working Gemini 3 model: its tool call comes with a thought signature
//     (extra_content.google.thought_signature) that must go back with the call, else HTTP 400 at the turn's second request.
// Owns: these assertions only. Never: a real provider or key (a loopback server; the wire shapes were checked live with models/gemini-3.5-flash).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CompatibleEngine, SKIP_SIGNATURE } from '../../../src/runtime/engines/http/compatible.ts';
import { account, turnInput } from './fakes.ts';
import { sendJson, sendSse, serve } from './http-fixture.ts';

const KEY = 'AIzaSy-test-0123456789abcdef';
const chunk = (delta: Record<string, unknown>, finish: string | null = null) => ({ id: 'cc_1', object: 'chat.completion.chunk', created: 1, model: 'm', choices: [{ index: 0, delta, finish_reason: finish }] });

/** Google's own 404 body (an array with one error, as the OpenAI-compatible endpoint answers it). */
const GOOGLE_GONE = JSON.stringify([{ error: { code: 404, message: 'This model models/gemini-4-argon is no longer available to new users. Please update your code to use models/gemini-4-carbon for the latest features and improvements.', status: 'NOT_FOUND' } }]);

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
