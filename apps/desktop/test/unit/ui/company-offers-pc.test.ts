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
const { addOffer, menuRows, canAdd, lookForOffers, offerLine, offerRows, offersHere, offerSteps, stopOffer, takeOffers } = await import('../../../src/ui/settings/company-offers.ts');

const LAB = { key: 'a', name: 'North Star', on: 'Kitchen PC' };
const CODE = '000000000';

test('off leaves the menu alone; on puts the person line first, once, and its tap never uses a company offer', async () => {
  const old = [{ ...LAB, key: 'b' }, LAB];
  const own = [{ ...LAB, on: 'Office PC' }];
  assert.equal(menuRows(old, own, false), old);
  assert.equal(menuRows(undefined, own, false), undefined);
  const rows = menuRows(old, own, true)!;
  assert.deepEqual(rows, [{ ...own[0], own: true }, old[0]]);
  assert.equal(canAdd(rows[0]!, undefined), false);
  assert.equal(offerLine(rows[0]!, undefined), 'On Office PC');
  const calls = answer({});
  await addOffer(rows[0]!);
  assert.deepEqual(calls, []);
});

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

test('an unanswered request in another company explains where to retry and still allows Stop', async () => {
  const retryHint = 'Open First and try again from its profile menu.';
  const load = { id: 'company-9', stage: 'asking' as const, operation: 'a'.repeat(64), retryHint };
  const row = { ...LAB, load, on: '', off: true };
  const calls = answer({ 'myId.stopLoad': {}, 'companies.offers': { offers: [row] } });
  assert.equal(canAdd(row, undefined), false);
  assert.equal(offerLine(row, { at: 'failed', text: 'Not found' }), retryHint);
  await addOffer(row);
  await stopOffer(row);
  assert.deepEqual(tapped(calls), [{ method: 'myId.stopLoad', params: { id: load.id, key: LAB.key, operation: load.operation } }]);
});

test('a tap that is filling has a Stop, not Open or a second tap; Open waits for a finished company', async () => {
  const id = 'company-9';
  const load = { id, stage: 'filling' as const, operation: 'a'.repeat(64) };
  const row = { ...LAB, load };
  const answers: Record<string, unknown> = {
    'companies.addHere': { ok: true, id, loading: true },
    'companies.offers': { offers: [row] },
    'companies.list': { companies: [{ id }] },
  };
  const calls = answer(answers);
  await addOffer(LAB);
  await lookForOffers();
  assert.equal(offerSteps.value.has('a'), false);
  assert.deepEqual(offerRows.value?.[0]?.load, load);
  assert.equal(canAdd(row, undefined), false);
  assert.match(offerLine(row, undefined), /Kitchen PC/);
  assert.equal(canAdd({ ...LAB, load: { id, stage: 'asking' } }, undefined), true);
  answers['companies.offers'] = { offers: [] };
  await lookForOffers();
  assert.deepEqual(offerSteps.value.get('a'), { at: 'in', id });
  takeOffers([row]);
  answers['companies.list'] = { companies: [] };
  await stopOffer({ ...row, load: { id, stage: 'filling' } });
  assert.ok(!calls.some((call) => call.method === 'myId.stopLoad'));
  await stopOffer(row);
  await lookForOffers();
  assert.deepEqual(calls.find((call) => call.method === 'myId.stopLoad')?.params, { id, key: 'a', operation: load.operation });
  assert.equal(offerSteps.value.has('a'), false, 'a stop is not a finished company');
});

test('a loading poll sooner than a silent PC answers still shows Stop and then Open', async () => {
  const id = 'company-9';
  const load = { id, stage: 'filling' as const, operation: 'a'.repeat(64) };
  const row = { ...LAB, load };
  const answers: Record<string, unknown> = {};
  const calls = answer(answers);
  takeOffers([{ ...LAB, load: { id, stage: 'filling' } }]);
  // The timer ticks at five seconds; the other PC times out at six. Keep the menu open throughout.
  const first = Promise.withResolvers<unknown>();
  answers['companies.offers'] = first.promise;
  const reading = lookForOffers();
  void lookForOffers(true);
  first.resolve({ offers: [row] });
  await reading;
  assert.equal(calls.length, 1);
  assert.ok(offerRows.value?.[0]?.load?.operation === load.operation);
  const list = Promise.withResolvers<unknown>();
  answers['companies.offers'] = { offers: [] };
  answers['companies.list'] = list.promise;
  const ready = lookForOffers(true);
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(calls.at(-1)?.method, 'companies.list');
  void lookForOffers(true);
  list.resolve({ companies: [{ id }] });
  await ready;
  assert.equal(calls.length, 3);
  assert.deepEqual(offerSteps.value.get('a'), { at: 'in', id });
});

test('a real change supersedes a pending poll; its late reply cannot erase Stop', async () => {
  const old = Promise.withResolvers<unknown>();
  const answers: Record<string, unknown> = { 'companies.offers': old.promise };
  answer(answers);
  const poll = lookForOffers(true);
  const load = { id: 'company-9', stage: 'filling' as const, operation: 'a'.repeat(64) };
  answers['companies.offers'] = { offers: [{ ...LAB, load }] };
  await lookForOffers();
  old.resolve({ offers: [LAB] });
  await poll;
  assert.ok(offerRows.value?.[0]?.load?.operation === load.operation);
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
