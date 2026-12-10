// 10.12.2026 (task 24.4.82, Sara's 0.3.44 finding): a key the provider refused (401) was booked as a 5-minute pause, so the
// banner said "slow or busy – work starts again by itself", it never did, and the only way out was Remove and add again.
// Now: the account is 'key_refused' ("Key refused", the router's own words say it), no retry is promised, and "Replace key"
// gives the same account a new key – its place stays.
// Owns: these assertions only. Never: a real provider, key or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { recordAccountFailure } from '../../../src/runtime/accounts/failure.ts';
import { HttpEngineError, statusError, turnError } from '../../../src/runtime/engines/http/common.ts';
import { accountsReason } from '../../../src/runtime/routing/unfit.ts';
import { keyHint, stateLabel } from '../../../src/ui/settings/providers.ts';
import { aiNotice, type AiNoticeInput } from '../../../src/ui/onboarding/ai-notice.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { harness } from './harness.ts';

/** What the HTTP engines end a turn with when the provider answers `status`. */
const answered = (status: number) => ({ text: '', ...turnError(new HttpEngineError(statusError(status)), new AbortController().signal) });

async function connected() {
  const h = harness();
  const added = await h.service.add({ provider: 'anthropic', apiKey: 'sk-old-0123456789' });
  await h.settle();
  h.service.update(added.id, { priority: 7 });
  const get = () => h.service.get(added.id)!;
  const refuse = () => recordAccountFailure({ accounts: h.service, clock: h.clock }, get(), 'claude-sonnet-5', answered(401));
  return { ...h, id: added.id, get, refuse };
}

test('a refused key waits for a new one: no pause, no retry by time, and the reason says it was refused', async () => {
  const h = await connected();
  h.refuse();
  assert.equal(h.get().state, 'key_refused');
  assert.equal(h.get().coolingUntil, undefined, 'nothing to wait out');
  h.clock.advance(60 * 60_000);
  assert.deepEqual(h.service.candidates('anthropic'), [], 'not tried again by itself');
  assert.equal(stateLabel(h.get(), h.clock.now()), 'Key refused');
  assert.equal(keyHint(h.get()), 'The provider refused this key. Replace it to use this connection again.');
  const services = { accounts: h.service, settings: { get: () => ({}) } } as unknown as Pick<RuntimeServices, 'accounts' | 'settings'>;
  assert.equal(accountsReason(services, [], h.clock.now()), `${h.get().label} key refused`);
});

test('a 403 may concern one model only: it still changes nothing about the key', async () => {
  const h = await connected();
  recordAccountFailure({ accounts: h.service, clock: h.clock }, h.get(), 'claude-sonnet-5', answered(403));
  assert.equal(h.get().state, 'ok');
});

test('Replace key keeps the account and its place, stores the new key and checks it', async () => {
  const h = await connected();
  h.refuse();
  const old = h.get().secretId!;
  h.checks.length = 0;
  await h.service.replaceKey(h.id, 'sk-new-0123456789');
  await h.settle();
  assert.equal(h.get().state, 'ok');
  assert.equal(h.get().priority, 7, 'same row, same place');
  assert.equal(h.service.list().length, 1);
  assert.notEqual(h.get().secretId, old);
  assert.equal(await h.service.apiKey(h.id), 'sk-new-0123456789');
  assert.equal(h.vault.has(old), false, 'the old typed key is gone');
  assert.deepEqual(h.checks, [h.id]);
});

test('the banner says the key was refused and offers a new one – no promise of an automatic retry', () => {
  const replaced: string[] = [];
  const input: AiNoticeInput = {
    onboarding: { completed: true, step: 'done' }, tasks: true, loaded: true, readable: true, models: [], accounts: [],
    held: { why: 'Anthropic key refused', taskIds: [], keyRefused: { accountId: 'acc_1', name: 'Anthropic', auth: 'api_key' } },
  };
  const notice = aiNotice(input, () => assert.fail('not the model setup'), 0, () => undefined, (id) => replaced.push(id));
  assert.equal(notice?.text, 'The API key of Anthropic was refused – your work waits for a new one.');
  assert.doesNotMatch(notice!.text, /by itself|Next try/);
  assert.deepEqual(notice?.actions?.map((action) => action.label), ['Replace key']);
  notice?.actions?.[0].run();
  assert.deepEqual(replaced, ['acc_1']);
});


test('only the current typed 401 state is a refusal, never old check text', async () => {
  const { keyRefused } = await import('../../../src/shared/model/providers.ts');
  for (const auth of ['api_key', 'env']) {
    assert.equal(keyRefused({ auth, state: 'key_refused' }), true);
    assert.equal(keyRefused({ auth, state: 'needs_login', checkMessage: 'The provider did not accept this API key.' }), false);
    assert.equal(keyRefused({ auth, state: 'error' }), false);
  }
  assert.equal(keyRefused({ auth: 'cli', state: 'key_refused' }), false);
});

test('environment-key refusal tells where to fix it, without a replace action', () => {
  const input: AiNoticeInput = { onboarding: { completed: true, step: 'done' }, tasks: true, loaded: true, readable: true, models: [], accounts: [], held: { why: 'refused', taskIds: [], keyRefused: { accountId: 'env', name: 'Provider', auth: 'env' } } };
  const notice = aiNotice(input, () => {}, 0, () => {}, () => assert.fail('environment keys are not stored'));
  assert.match(notice!.text, /environment variable/);
  assert.equal(notice!.actions, undefined);
});

test('a banner from an older runtime without credential type offers no replacement action', () => {
  const input: AiNoticeInput = {
    onboarding: { completed: true, step: 'done' }, tasks: true, loaded: true, readable: true, models: [], accounts: [],
    held: { why: 'Provider key refused', taskIds: [], keyRefused: { accountId: 'old', name: 'Provider', auth: 'env' } },
  };
  delete (input.held!.keyRefused as { auth?: string }).auth; // older wire payload
  const notice = aiNotice(input, () => {}, 0, () => {}, () => assert.fail('unknown credential type'));
  assert.match(notice!.text, /was refused/);
  assert.equal(notice!.actions, undefined);
});
