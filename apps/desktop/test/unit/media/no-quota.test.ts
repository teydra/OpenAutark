// 11.12.2026 (3.4.24 proof on 0.3.52): Settings said "Images: Ready – Nano Banana 2 Lite" although every Gemini image call answered 429
// quota exceeded. Now a provider's quota answer keeps that model out of the choice for that account for a while (a model-only window,
// like a plan's weekly-opus), so Settings stops saying Ready and the next image model – or the plan's login – serves; the abilities row says why.
// Owns: these assertions only. Never: a real provider, key or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { generateMedia, mediaTarget, NO_QUOTA_MS } from '../../../src/runtime/media/generate.ts';
import { isHealthy } from '../../../src/shared/model/account-order.ts';
import { abilityList } from '../../../src/runtime/abilities/status.ts';
import { abilityFacts } from '../../../src/runtime/abilities/facts.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { AccountLimits } from '../../../src/shared/model/providers.ts';
import { account, services } from './generate-fixture.ts';
import { fakeAdapter } from './generate-fixture.ts';

const quota = () => new WorkforceError('rate_limited', 'The image generation limit of the provider was reached. Try again later.', { details: { fallback: true } });

function setup() {
  const acc = account('acc_g', 'api_key', 'http://127.0.0.1:1/v1', 'google');
  const written: Array<{ id: string; limits: AccountLimits }> = [];
  const s = services([acc], {}, 'gemini-3.1-flash-image');
  (s.accounts as unknown as Record<string, unknown>).updateLimits = (id: string, limits: AccountLimits) => { written.push({ id, limits }); };
  const calls = fakeAdapter(['image'], async () => { throw quota(); });
  (s as unknown as { mediaAdapter: unknown }).mediaAdapter = () => calls.adapter;
  return { acc, s, written };
}

test('an image call answered with a quota error marks that model for its account, for at least an hour', async () => {
  const { acc, s, written } = setup();
  const target = mediaTarget(s, 'image');
  await assert.rejects(generateMedia(s, target, { prompt: 'a cat' }), (error: WorkforceError) => error.code === 'rate_limited');
  assert.equal(written.length, 1);
  assert.equal(written[0].id, acc.id);
  const window = written[0].limits.windows[0];
  assert.equal(window.name, '1d-gemini-3-1-flash-image');
  assert.equal(window.usedPercent, 100);
  assert.ok((window.resetsAt ?? 0) >= Date.now() + NO_QUOTA_MS - 5000);
  assert.equal(written[0].limits.partial, true, 'it replaces no other reading');
  const marked = { ...acc, limits: written[0].limits };
  assert.equal(isHealthy(marked, Date.now(), 'gemini-3.1-flash-image'), false, 'that model is out of the choice – the next one or the plan serves');
  assert.equal(isHealthy(marked, Date.now(), 'gemini-3.1-flash-lite'), true, 'the account and its other models stay');
});

test('other failures (a refused request, a broken answer) mark nothing', async () => {
  const { s, written } = setup();
  const calls = fakeAdapter(['image'], async () => { throw new WorkforceError('bad_request', 'The image model did not accept the request.'); });
  (s as unknown as { mediaAdapter: unknown }).mediaAdapter = () => calls.adapter;
  await assert.rejects(generateMedia(s, mediaTarget(s, 'image'), { prompt: 'a cat' }));
  assert.deepEqual(written, []);
});

test('the abilities row says "no quota" instead of "Ready" or "not set up"', () => {
  const none = { via: 'none' as const, off: false, noQuota: 'Nano Banana 2 Lite' };
  const row = abilityList({ web: { tools: true }, pc: { tools: true }, make: { speech: none, image: none, music: none, sound: none, video: none } } as unknown as Parameters<typeof abilityList>[0]).find((ability) => ability.id === 'make-images')!;
  assert.equal(row.state, 'off');
  assert.match(row.note ?? '', /Nano Banana 2 Lite has no quota right now/);
});

test('Settings: "Ready" before the 429, the limit state after it – read from the real facts', async () => {
  const { acc, s } = setup();
  const live = s as unknown as { accounts: Record<string, unknown> };
  live.accounts.updateLimits = (_id: string, limits: AccountLimits) => { acc.limits = limits; };
  live.accounts.list = () => [acc];
  live.accounts.candidates = (_engine: string, model: string) => (isHealthy(acc, Date.now(), model) ? [acc] : []); // like the account service
  const row = () => abilityList(abilityFacts(s as unknown as RuntimeServices)).find((ability) => ability.id === 'make-images')!;
  assert.equal(row().state, 'ready', 'before: the key is set, nothing has failed yet');
  await assert.rejects(generateMedia(s, mediaTarget(s, 'image'), { prompt: 'a cat' }));
  assert.equal(row().state, 'off', 'after: no more "Ready"');
  assert.match(row().note ?? '', /has no quota right now/);
});
