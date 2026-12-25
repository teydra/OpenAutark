// 23.12.2026 The companies on the person's other devices in the desktop window (src/ui/settings/company-offers.ts): what a tap
// on "Add to this device" calls – companies.addHere, and where the answer asks for an Accept the join with its code, as the
// user this PC knows –, what stands in the line, and that only the owner's window sees them.
// A file of its own: platform.ts decides desktop or phone once per process. Beside company-offers.test.ts, the phone's side.
// Owns: these assertions with a stand-in RPC. Never: a runtime, or a real code.

import { test } from 'node:test';
import assert from 'node:assert/strict';

const globals = globalThis as Record<string, unknown>;
globals.window = { workforce: { platform: 'win32', connect: () => Promise.reject(new Error('not in this test')) }, addEventListener: () => undefined, removeEventListener: () => undefined };

const { platform } = await import('../../../src/ui/lib/platform.ts');
const { rpc } = await import('../../../src/ui/lib/rpc.ts');
const { session } = await import('../../../src/ui/lib/session.ts');
const { settings } = await import('../../../src/ui/lib/store.ts');
const { addOffer, canAdd, offerLine, offerRows, offersHere, offerSteps, takeOffers } = await import('../../../src/ui/settings/company-offers.ts');

const LAB = { key: 'a', name: 'North Star', on: 'Kitchen PC' };
const CODE = '000000000';

/** The runtime's answers for one test; every call is kept. */
function answer(answers: Record<string, unknown>): { method: string; params: unknown }[] {
  const calls: { method: string; params: unknown }[] = [];
  (rpc as { call: unknown }).call = async (method: string, params: unknown) => {
    calls.push({ method, params });
    if (answers[method] instanceof Error) throw answers[method];
    return answers[method];
  };
  offerRows.value = undefined;
  offerSteps.value = new Map();
  takeOffers([LAB]);
  return calls;
}
const tapped = (calls: { method: string; params: unknown }[]) => calls.filter(({ method }) => method !== 'companies.offers');

test('one tap adds it, without a code', async () => {
  assert.equal(platform, 'desktop');
  const calls = answer({ 'companies.addHere': { ok: true, id: 'company-9' }, 'companies.offers': { offers: [] } });
  await addOffer(LAB);
  assert.deepEqual(tapped(calls), [{ method: 'companies.addHere', params: { key: 'a' } }]);
  assert.deepEqual(offerSteps.value.get('a'), { at: 'in', id: 'company-9' });
  assert.equal(offerLine(LAB, offerSteps.value.get('a')), 'Added to this device');
});

test('one that needs an Accept opens the join with its code, as the user the open company has; the tap stays', async () => {
  const companies = [
    { id: 'c-2', current: false, profile: { id: 'p2', name: 'Kim Berger' } },
    { id: null, current: true, profile: { id: 'p1', name: 'Test Person' } },
  ];
  const calls = answer({ 'companies.addHere': { ask: true, code: CODE }, 'companies.list': { companies }, 'profiles.createCompany': { id: 'company-10' }, 'companies.offers': { offers: [{ ...LAB, ask: true }] } });
  await addOffer(LAB);
  assert.deepEqual(tapped(calls), [
    { method: 'companies.addHere', params: { key: 'a' } },
    { method: 'companies.list', params: { facts: true } },
    { method: 'profiles.createCompany', params: { start: 'join', code: CODE, own: true, profileId: 'p1' } },
  ]);
  const now = offerSteps.value.get('a');
  assert.deepEqual(now, { at: 'window' });
  assert.equal(canAdd(LAB, now), true, 'the window may be closed without asking');
  assert.doesNotMatch(offerLine(LAB, now), new RegExp(CODE), 'the code is shown nowhere');
});

test('where this PC knows no user yet, the join goes by the name in the settings', async () => {
  settings.value = { profile: { name: 'Test Person', company: 'North Star' } } as unknown as typeof settings.value;
  const calls = answer({ 'companies.addHere': { ask: true, code: CODE }, 'companies.list': { companies: [{ id: null, current: true }] }, 'profiles.createCompany': { id: 'company-10' }, 'companies.offers': { offers: [LAB] } });
  await addOffer(LAB);
  assert.deepEqual(calls.find(({ method }) => method === 'profiles.createCompany')?.params, { start: 'join', code: CODE, own: true, name: 'Test Person' });
});

test('where the settings know no name either, none is sent: an empty one would be refused', async () => {
  settings.value = { profile: { name: '', company: 'North Star' } } as unknown as typeof settings.value;
  const calls = answer({ 'companies.addHere': { ask: true, code: CODE }, 'companies.list': { companies: [{ id: null, current: true }] }, 'profiles.createCompany': { id: 'company-10' }, 'companies.offers': { offers: [LAB] } });
  await addOffer(LAB);
  assert.equal(JSON.stringify(calls.find(({ method }) => method === 'profiles.createCompany')?.params), JSON.stringify({ start: 'join', code: CODE, own: true }));
});

test('a refusal says why, and the tap stays', async () => {
  answer({ 'companies.addHere': new Error('North Star is full.'), 'companies.offers': { offers: [LAB] } });
  await addOffer(LAB);
  assert.equal(offerLine(LAB, offerSteps.value.get('a')), 'North Star is full.');
  assert.equal(canAdd(LAB, offerSteps.value.get('a')), true);
});

test('one on its way for long says that this device is busy', () => {
  assert.equal(offerLine({ ...LAB, adding: 20_000 }, undefined), 'Still adding it. This device is busy, so it can take a few minutes.');
});

test('the owner\'s window sees them; a session that may not list them does not', () => {
  session.value = { kind: 'owner', allowedMethods: [] } as unknown as typeof session.value;
  assert.equal(offersHere(), true);
  session.value = { kind: 'device', allowedMethods: ['companies.list', 'devices.list'] } as unknown as typeof session.value;
  assert.equal(offersHere(), false);
});
