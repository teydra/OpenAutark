// 23.12.2026 The companies on the person's other devices in the desktop window (src/ui/settings/company-offers.ts): what a tap
// on "Add to this device" calls – companies.addHere, and where the answer asks for an Accept the join with its code, as the
// user this PC knows –, what stands in the line, and that only the owner's window sees them.
// A file of its own: platform.ts decides desktop or phone once per process. Beside company-offers.test.ts, the phone's side.
// Owns: these assertions with a stand-in RPC. Never: a runtime, or a real code.

import { test } from 'node:test';
import assert from 'node:assert/strict';

const globals = globalThis as Record<string, unknown>;
globals.window = { workforce: { platform: 'win32', connect: () => Promise.reject(new Error('not in this test')) }, addEventListener: () => undefined, removeEventListener: () => undefined };
// The app's own window, by its address: only that one has a port to this PC's runtime.
Object.assign(globals.window as object, { top: globals.window, location: { protocol: 'app:', host: 'app' } });

const { platform } = await import('../../../src/ui/lib/platform.ts');
const { desktopPort, rpc } = await import('../../../src/ui/lib/rpc.ts');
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

const { myIdOn } = await import('../../../src/ui/shell/my-id/door.ts');
const { myId } = await import('../../../src/ui/shell/my-id/state.ts');
const { askForOffer, leaveOffers, missedOffer, openAdded, oldOffer, startOffers, takeOwn } = await import('../../../src/ui/settings/company-offers.ts');
const { loadedText, loadStep, missedText, olderText, warningText, OTHER_USER, NOT_ADDED } = await import('../../../src/ui/settings/company-load.ts');

const own = { ...LAB, own: true as const, on: 'Office PC' };
/** This PC is in a My ID, and its window holds one open connection: only over that one does My ID take a press. */
function withId(t: import('node:test').TestContext) {
  const status = rpc.status.peek();
  myIdOn.value = true;
  myId.value = { is: 'in' } as never;
  desktopPort!.value = Symbol();
  rpc.status.value = 'open';
  t.after(() => { myIdOn.value = false; myId.value = null; desktopPort!.value = null; rpc.status.value = status; });
}

test('a company offered by key uses its own ID format in the ordinary Accept link', async (t) => {
  withId(t);
  const key = 'rNzISU1Fj0SnqqwdaoTsYk2u6IQ22yribme6ZFoQYig';
  const calls = answer({ 'companies.offers': { offers: [] }, 'companies.list': { companies: [] }, 'profiles.createCompany': {} });
  await addOffer({ ...LAB, key, shifted: true });
  const start = calls.find(({ method }) => method === 'profiles.createCompany')?.params as { code?: string };
  assert.equal(start?.code, `https://openautark.com/pair/#${key}#529280952`);
});

test('with My ID, the button uses the person line only, even after an error', async (t) => {
  withId(t);
  const responses = { 'companies.offers': { offers: [] }, 'myId.load': new Error('mistake') as unknown };
  const calls = answer(responses);
  await addOffer(own);
  assert.equal(offerLine(own, offerSteps.peek().get('a')), NOT_ADDED);
  assert.equal(canAdd(own, offerSteps.peek().get('a')), true);
  responses['myId.load'] = new Error(OTHER_USER);
  await addOffer(own);
  assert.equal(offerLine(own, offerSteps.peek().get('a')), OTHER_USER);
  assert.equal(canAdd(own, offerSteps.peek().get('a')), false);
  await addOffer(own);
  assert.deepEqual(tapped(calls).map(({ method }) => method), ['myId.load', 'myId.load']);
  offerSteps.value = new Map();
  responses['myId.load'] = { ok: true, id: 'company-test' };
  await addOffer(own);
  assert.equal(offerLine(own, offerSteps.peek().get('a')), 'North Star is on this device now.');
  assert.equal(canAdd(own, offerSteps.peek().get('a')), false);
  assert.equal(tapped(calls)[2].method, 'myId.load');
  assert.equal(oldOffer(LAB), true);
  assert.equal(offerLine(LAB, undefined), 'Update Autark on Kitchen PC to add North Star with one tap.');
  myId.value = { is: 'out' } as never;
  assert.equal(canAdd(own, undefined), false);
  assert.deepEqual(menuRows([{ ...LAB, load: { id: 'company-test', stage: 'asking', person: true } }], [], true), []);
});

test('one tile: online, offline, deleted, asking, still asking, loading and out of space', (t) => {
  withId(t);
  const load = { id: 'company-test', stage: 'filling' as const, person: true as const };
  const both = { ...own, also: ['Kitchen PC'] };
  assert.equal(offerLine(both, undefined), 'On Office PC and Kitchen PC');
  assert.equal(offerLine({ ...both, also: ['Kitchen PC', 'S23'] }, undefined), 'On Office PC, Kitchen PC and S23');
  assert.equal(offerLine({ ...both, off: true }, undefined), 'Office PC and Kitchen PC are offline. Turn on one of them to add North Star.');
  assert.equal(offerLine({ ...both, adding: 20_000 }, undefined), 'Still adding it. Office PC is opening North Star. This can take a few minutes.');
  assert.equal(offerLine({ ...both, load }, undefined), 'North Star is coming from Office PC. You can go on working.');
  assert.equal(offerLine({ ...both, load, off: true }, undefined), 'Loading waits. Turn on Office PC or Kitchen PC and it goes on by itself.');
  assert.equal(offerLine({ ...both, load: { ...load, stage: 'asking' }, off: true }, undefined), 'Office PC and Kitchen PC are offline. Turn on one of them to add North Star.');
  assert.equal(canAdd({ ...own, off: true }, undefined), false);
  assert.equal(offerLine({ ...own, off: true }, undefined), 'Office PC is offline. Turn it on to add North Star.');
  assert.equal(offerLine({ ...own, again: true }, undefined), 'You deleted it from this device');
  assert.match(offerLine({ ...own, again: true }, { at: 'window', on: 'Office PC' }), /Type it on Office PC/, 'what to do now goes before what was');
  assert.equal(offerLine({ ...own, adding: 19_999 }, undefined), 'Adding it to this device…');
  assert.equal(offerLine({ ...own, adding: 20_000 }, undefined), 'Still adding it. Office PC is opening North Star. This can take a few minutes.');
  assert.equal(offerLine({ ...own, load }, undefined), 'North Star is coming from Office PC. You can go on working.');
  assert.equal(offerLine({ ...own, load, off: true }, undefined), 'Loading waits. Turn on Office PC and it goes on by itself.');
  assert.equal(offerLine({ ...own, load: { ...load, full: true } }, undefined), 'There is not enough room on this device. Free 2 GB and it goes on by itself.');
  assert.equal(canAdd({ ...own, load }, undefined), false);
});

test('Stop stays with the load it belongs to: one from before My ID keeps its own row, one by My ID stops over it', async (t) => {
  withId(t);
  const operation = 'a'.repeat(64);
  const older = { ...LAB, load: { id: 'company-9', stage: 'filling' as const, operation } };
  const other = { ...LAB, key: 'b', name: 'South Star' };
  const rows = menuRows([older], [{ ...LAB, on: 'Office PC' }, other], true)!;
  assert.deepEqual(rows, [{ ...other, own: true }, older], 'the same company once, with the row that can stop it');
  const calls = answer({ 'myId.stopLoad': {}, 'companies.offers': { offers: [] } });
  await stopOffer(older);
  const mine = { ...own, load: { ...older.load, person: true as const } };
  offerSteps.value = new Map([['a', { at: 'failed', text: 'earlier' }]]);
  await stopOffer(mine);
  assert.equal(offerSteps.peek().has('a'), false);
  const stop = { method: 'myId.stopLoad', params: { id: 'company-9', key: 'a', operation } };
  assert.deepEqual(tapped(calls), [stop, stop]);
  assert.deepEqual(menuRows([mine], [], true), [], 'a load by My ID is never shown by the older list');
});

test('a refusal says why; joining is a second press except for Accept', async (t) => {
  withId(t);
  const reasons = [
    ['removed', 'Removed on 23 Dec. Somebody in North Star has to let it in again.'],
    ['below', 'S23 let this device in and was removed from North Star. Press Remove for S23 on Office PC, or ask to join.'],
    ['rights', 'Office PC may not add devices to North Star.'],
    ['claim', 'Office PC has a question about this device. Press "It is mine" there.'],
    ['gone', 'Office PC does not have North Star any more.'],
    ['accept', 'The window that just opened shows a code. Type it on Office PC, in Settings › Devices, and press Accept.'],
  ];
  for (const [reason, text] of reasons) {
    const calls = answer({ 'myId.load': { reason, on: own.on, above: 'S23', at: new Date(2026, 11, 23).getTime(), code: CODE },
      'companies.offers': { offers: [] }, 'companies.list': { companies: [] }, 'profiles.createCompany': {} });
    takeOwn([{ ...LAB, on: own.on }]);
    await addOffer(own);
    const step = offerSteps.peek().get(own.key);
    assert.equal(offerLine(own, step), text);
    const joins = () => calls.filter(({ method }) => method === 'profiles.createCompany').length;
    assert.equal(joins(), reason === 'accept' ? 1 : 0);
    await askForOffer(own);
    assert.equal(joins(), ['gone', 'claim'].includes(reason) ? 0 : 1);
    assert.ok(!calls.some(({ method }) => method === 'companies.addHere'));
  }
  assert.equal(offerLine(own, loadStep(own.name, { reason: 'future', on: '' } as never)), NOT_ADDED);
});

test('the menu closes on the way: what a company of My ID still has to say is there at the next opening, until My ID lists it no more', async (t) => {
  withId(t);
  t.after(() => takeOwn([]));
  const offers = { 'companies.offers': { offers: [] }, 'companies.list': { companies: [] }, 'profiles.createCompany': {} };
  for (const [reason, at] of [['accept', 'window'], ['rights', 'failed']] as const) {
    answer({ ...offers, 'myId.load': { reason, on: own.on, code: CODE } });
    takeOwn([{ ...LAB, on: own.on }]);
    const tap = addOffer(own);
    takeOwn();
    await tap;
    takeOffers([]);
    assert.equal(offerSteps.peek().get(own.key)?.at, at);
    assert.equal(missedOffer(), own.key);
    startOffers();
    const shown = offerSteps.peek().get(own.key);
    assert.equal(shown?.at, at);
    assert.match(offerLine(own, shown)!, reason === 'accept' ? /Type it on Office PC, in Settings › Devices, and press Accept/ : /./);
    leaveOffers();
    startOffers();
    assert.equal(offerSteps.peek().has(own.key), false, 'it was seen');
    leaveOffers();
  }
  offerSteps.value = new Map([[own.key, { at: 'window', on: own.on }]]);
  takeOwn([]);
  takeOffers([]);
  assert.equal(offerSteps.peek().has(own.key), false, 'it is in, or nobody has it any more');
  assert.equal(missedOffer(), undefined);
});

test('Show opens the speaking window, even the first one; receipts name who pressed', async (t) => {
  withId(t);
  const calls = answer({ 'myId.load': { reason: 'window', company: null }, 'companies.offers': { offers: [] } });
  await addOffer(own);
  const state = offerSteps.peek().get('a');
  assert.equal(offerLine(own, state), 'Another window of Autark on this PC holds your My ID. Open it there.');
  assert.ok(state?.at === 'elsewhere');
  await openAdded(state.company);
  assert.deepEqual(tapped(calls)[1], { method: 'companies.open', params: { id: null } });
  const one = { name: 'S23', company: own.name, on: own.on, silent: [LAB.on] } as never;
  assert.equal(loadedText(one), 'S23 loaded North Star');
  assert.equal(loadedText(Object.assign({}, one, { agent: 'Manager' })), 'S23 loaded North Star. Manager pressed it.');
  const open = Object.assign({}, one, { unconfirmed: true });
  assert.equal(loadedText(open), 'S23 was given North Star and has not confirmed it yet.');
  assert.equal(loadedText(Object.assign({}, open, { agent: 'Manager' })), 'S23 was given North Star and has not confirmed it yet. Manager pressed it.');
  assert.deepEqual(missedText(one), ['Kitchen PC was off, so Office PC could not ask it.']);
  assert.equal(olderText(LAB.on), 'Kitchen PC has an older Autark. Update it to see its companies here.');
  assert.equal(warningText('Phone', 'S23'), 'Phone says that S23 was removed. Is S23 yours?');
});
