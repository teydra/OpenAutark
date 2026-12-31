// A wrong API key reads as a rejected key, in the form's Test (accounts.test) and in the saved connection's check, also
// where the provider does not answer 401: Google and xAI answer 400, OpenRouter lists its models without any key. The
// bodies are the providers' own answers to a made-up key (08.12.2026).
// Owns: nothing in production. Never uses the network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { testEndpoint } from '../../../src/runtime/accounts/endpoint-test.ts';
import { CompatibleEngine } from '../../../src/runtime/engines/http/compatible.ts';
import type { Account, ProviderId } from '../../../src/shared/model/providers.ts';
import type { Engine } from '../../../src/runtime/engines/types.ts';

const KEY = 'made-up-key-0123456789';
const REJECTED = 'The provider did not accept this API key. Add a working key in Settings › Models.';
const NOT_THE_REQUEST = 'The model did not accept this request. Check the selected model.';
const GOOGLE = { error: { code: 400, message: 'Please pass a valid API key', status: 'INVALID_ARGUMENT' } };
const GOOGLE_AQ = { error: { code: 400, message: 'Invalid Auth key.', status: 'INVALID_ARGUMENT' } };
const XAI = { code: 'invalid-argument', error: 'Incorrect API key provided. You can obtain an API key from https://console.x.ai.' };
const OPENROUTER = { error: { message: 'User not found.', code: 401 } };
const LIST = { data: [{ id: 'some/model' }] };

type Answer = [status: number, body: unknown];

/** The form's Test and the saved row's check against a provider that answers by path; `asked`: the paths of one listing. */
async function check(provider: ProviderId, answer: (path: string) => Answer, baseUrl?: string) {
  const asked: string[] = [];
  const keys = new Map<string, string>();
  const engine = new CompatibleEngine({
    apiKey: async (account: Account) => keys.get(account.id) ?? KEY,
    fetch: async (url) => {
      asked.push(new URL(url).pathname);
      const [status, body] = answer(new URL(url).pathname);
      return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
    },
  });
  // the listing alone is what is tested here: the message after it always answers
  const listing = { listModels: (account: Account) => engine.listModels(account), run: async () => ({ stop: 'done', text: 'OK' }) } as unknown as Engine;
  const tried = await testEndpoint({ provider, baseUrl, apiKey: KEY }, { engine: () => listing, keys, secrets: { read: async () => KEY }, now: () => 1 })
    .then((found) => found.models.join(), (error: Error) => error.message);
  const paths = asked.splice(0);
  const row = await engine.checkAccount({ id: 'acc_1', provider, baseUrl, label: 'x', auth: 'api_key', state: 'unknown', priority: 0, enabled: true, detected: false, createdAt: 1 });
  return { tried, row, asked: paths };
}

test('Google: its 400 for a wrong key is a rejected key', async () => {
  for (const body of [GOOGLE, [GOOGLE], GOOGLE_AQ]) {
    const { tried, row } = await check('google', () => [400, body]);
    assert.equal(tried, REJECTED);
    assert.deepEqual(row, { state: 'key_refused', message: REJECTED });
  }
});

test('xAI: its 400 for a wrong key is a rejected key', async () => {
  const { tried, row } = await check('xai', () => [400, XAI]);
  assert.equal(tried, REJECTED);
  assert.deepEqual(row, { state: 'key_refused', message: REJECTED });
});

test('OpenRouter: its public model list does not count – GET /key decides', async () => {
  const wrong = await check('openrouter', (path) => (path.endsWith('/key') ? [401, OPENROUTER] : [200, LIST]));
  assert.equal(wrong.tried, REJECTED);
  assert.deepEqual(wrong.row, { state: 'key_refused', message: REJECTED });
  const right = await check('openrouter', (path) => [200, path.endsWith('/key') ? { data: { label: 'k' } } : LIST]);
  assert.equal(right.tried, 'some/model');
  assert.equal(right.row.state, 'ok');
  assert.deepEqual(right.asked, ['/api/v1/key', '/api/v1/models']);
});

test('only a body that names the key does so: another 400 stays a problem of the request, another server is asked for its models only', async () => {
  const bad = { error: { code: 400, message: 'Request contains an invalid argument.', status: 'INVALID_ARGUMENT' } };
  assert.equal((await check('google', () => [400, bad])).tried, NOT_THE_REQUEST);
  assert.equal((await check('xai', () => [400, { code: 'invalid-argument', error: 'Model not found: grok-0' }])).tried, NOT_THE_REQUEST);
  const proxy = await check('openrouter', () => [200, LIST], 'https://gateway.example.com/v1');
  assert.equal(proxy.tried, 'some/model');
  assert.deepEqual(proxy.asked, ['/v1/models']);
});
