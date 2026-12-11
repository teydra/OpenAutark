// 11.12.2026 (3.4.24 proof on 0.3.52): Auto chose "models/gemini-4-argon", Google answered 404 "no longer available to new users", the
// chat said "check the selected model" and a retry asked the same model again. Now a model the provider says is gone is marked for that
// account (a model-only window, like weekly-opus), Auto takes the next fitting model in the same turn, and the helper calls do the same.
// Owns: these assertions only. Never: a real provider, key or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { accountFailure, GONE_MODEL_MS, goneWindow, recordAccountFailure } from '../../../src/runtime/accounts/failure.ts';
import { goneError, HttpEngineError, turnError } from '../../../src/runtime/engines/http/common.ts';
import { isHealthy } from '../../../src/shared/model/account-order.ts';
import { harness } from './harness.ts';

/** What the HTTP engines end a turn with when the provider says the model is gone. */
const gone = () => ({ text: '', ...turnError(new HttpEngineError(goneError()), new AbortController().signal) });

async function google() {
  const h = harness();
  const added = await h.service.add({ provider: 'google', apiKey: 'AIzaSy-test-0123456789' });
  await h.settle();
  const get = () => h.service.get(added.id)!;
  return { ...h, id: added.id, get };
}

test('a gone model is an account failure of its own kind – not a limit, not a bad key', () => {
  assert.equal(accountFailure(gone()), 'gone');
  assert.equal(accountFailure({ text: '', stop: 'error', error: { code: 'bad_request', message: 'The model did not accept this request. Check the selected model.' } }), undefined, 'a request the model refused is still the turn\'s own');
});

test('the gone model is out for that account for a day – its other models and the account stay', async () => {
  const h = await google();
  const failure = recordAccountFailure({ accounts: h.service, clock: h.clock }, h.get(), 'models/gemini-4-argon', gone());
  assert.equal(failure, 'gone');
  assert.equal(h.get().state, 'ok', 'the account is fine');
  assert.equal(h.get().coolingUntil, undefined, 'no pause for the whole account');
  const now = h.clock.now();
  assert.equal(isHealthy(h.get(), now, 'models/gemini-4-argon'), false, 'never asked again');
  assert.equal(isHealthy(h.get(), now, 'gemini-4-argon'), false, 'every spelling of that id');
  assert.equal(isHealthy(h.get(), now, 'models/gemini-4-carbon'), true, 'the next model is free to take');
  assert.equal(isHealthy(h.get(), now, 'models/gemini-3.5-flash'), true);
  h.clock.advance(GONE_MODEL_MS + 1000);
  assert.equal(isHealthy(h.get(), h.clock.now(), 'models/gemini-4-argon'), true, 'tried again after a day');
});

test('the window names the model without its prefix, so every spelling of the id matches', () => {
  const window = goneWindow('models/Gemini-4-Argon', 1000)!.windows[0];
  assert.equal(window.name, '1d-gemini-4-argon');
  assert.equal(window.usedPercent, 100);
  assert.equal(window.resetsAt, 1000 + GONE_MODEL_MS);
  assert.equal(goneWindow('', 1000), undefined);
});
