// Joining without the meeting server, as the screens do it: through the calls of My ID alone, over public relays inside this
// process (joining-air.ts) or over the own network. By the number and four digits, by the QR code, and by the link copied from it.
// Owns: these assertions only. The two digits of older versions, through the server: joining-calls.test.ts.

import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { realTimers } from '../../../src/runtime/flow/timers.ts';
import type { ClientScope } from '../../../src/shared/api/protocol.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { readQr } from '../../../src/shared/link/find/links.ts';
import type { MyId, MyIdEntered, MyIdQr } from '../../../src/shared/model/my-id.ts';
import { ONE, open, root, TWO, type Company } from './app.ts';
import { until } from './homes.ts';
import { Air } from './joining-air.ts';
import { quick } from './joining-homes.ts';

const mine = (app: Company) => app.call<MyId>('myId.get');
const shows = (app: Company) => until('its digits', async () => (await mine(app)).joining?.digits);
const asked = (app: Company) => until('somebody asks', async () => (await mine(app)).asking);
const number = (app: Company) => until('its number', async () => (await mine(app)).number);
const devices = async (app: Company) => (await mine(app)).devices.map(({ key }) => key).sort();
const code = async (app: Company) => (await until('its code', () => app.call<MyIdQr | null>('myId.qr', { size: 'small' })))!.url;
const link = async (app: Company) => (await until('its link', () => app.call<{ url: string } | null>('myId.link', {})))!.url;
const enter = (app: Company, digits: string) => app.call<MyIdEntered>('myId.enter', { digits });
/** Four digits that are wrong, also in their first two. */
const other = (digits: string) => [...digits].map((one) => (Number(one) + 1) % 10).join('');
/** A code that nobody answers is given up after a minute; here soon, and only where nobody is to answer. */
const brief: typeof quick = { ...quick, set: (run, ms) => quick.set(run, ms === 60_000 ? 2_500 : ms) };

/** Two PCs that no server helps: one has its My ID, the other is asked whether it is the first. */
async function two(t: TestContext, timers = quick, its = quick): Promise<{ air: Air; office: Company; laptop: Company }> {
  const air = new Air(t);
  const office = open(t, root(t), { seed: ONE, start: { timers, ...air.on('Office') } });
  await number(office);
  const laptop = open(t, root(t), { seed: TWO, start: { timers: its, ...air.on('Laptop') } });
  assert.equal((await mine(laptop)).is, 'ask');
  return { air, office, laptop };
}

const inside = (app: Company) => until('it is in', async () => { const { is, joining } = await mine(app); return is === 'in' && !joining; });

/** The new one is in and both know the same two; each device stands there once. */
async function both(office: Company, laptop: Company): Promise<void> {
  await inside(laptop);
  assert.equal(await number(laptop), await number(office));
  const [here, there] = [await devices(office), await devices(laptop)];
  assert.deepEqual([here.length, new Set(here).size, here], [2, 2, there]);
  assert.equal((await mine(office)).asking, undefined);
}

test('by the number: four digits on the new PC, typed on the other; a slip costs one of three and the same digits stay', async (t) => {
  const { office, laptop } = await two(t);
  await laptop.call('myId.connect', { number: await number(office) });
  const digits = await shows(laptop);
  assert.match(digits, /^[0-9]{4}$/);
  const { count, kind, digits: places } = await asked(office);
  assert.deepEqual({ count, kind, places }, { count: 1, kind: 'pc', places: 4 });
  assert.deepEqual(await enter(office, other(digits)), { no: 'no-match', left: 2 });
  assert.equal(await shows(laptop), digits);
  assert.equal((await devices(office)).length, 1);
  assert.deepEqual(await enter(office, digits), { ok: true, device: 'Notebook' });
  await both(office, laptop);
});

test('the third wrong entry ends the request; the right digits come too late, and the code still lets the new PC in', async (t) => {
  const { office, laptop } = await two(t);
  await laptop.call('myId.connect', { number: await number(office) });
  const digits = await shows(laptop);
  await asked(office);
  assert.deepEqual(await enter(office, other(digits)), { no: 'no-match', left: 2 });
  assert.deepEqual(await enter(office, other(digits)), { no: 'no-match', left: 1 });
  assert.deepEqual(await enter(office, other(digits)), { no: 'scan' });
  assert.deepEqual(await enter(office, digits), { no: 'none' });
  await until('it says why', async () => (await mine(laptop)).joining?.stop === 'no-match');
  assert.equal((await devices(office)).length, 1);
  await laptop.call('myId.connect', { url: await code(office) });
  await both(office, laptop);
});

test('the shown code: in without digits and without a tap; then the view has a fresh one and the old one is worth nothing', async (t) => {
  const { air, office, laptop } = await two(t);
  const url = await code(office);
  assert.ok(readQr(url));
  assert.equal(url.includes(await number(office)), false, 'it does not say the number');
  assert.equal(await code(office), url, 'the same while nobody used it: a screen may ask at every change');
  const seen: MyId[] = [];
  office.bus.on('myId.updated', () => { void mine(office).then((now) => seen.push(now)); });
  await laptop.call('myId.connect', { url });
  await both(office, laptop);
  assert.ok(seen.every(({ asking }) => !asking), 'nobody was asked anything');
  const next = await until('a fresh code', async () => { const now = await code(office); return now === url ? undefined : now; });

  const late = open(t, root(t), { seed: TWO, start: { timers: brief, ...air.on('Late') } });
  await late.call('myId.connect', { url });
  await until('it is to be scanned again', async () => (await mine(late)).joining?.stop === 'scan');
  assert.equal((await devices(office)).length, 2);
  const third = open(t, root(t), { seed: TWO, start: { timers: quick, ...air.on('Third') } });
  await third.call('myId.connect', { url: next });
  await inside(third);
  assert.equal((await devices(office)).length, 3);
});

test('the copied link: a value of its own, and who comes with it waits for a yes', async (t) => {
  const { office, laptop } = await two(t);
  const url = await link(office);
  assert.notEqual(url, await code(office));
  await laptop.call('myId.connect', { url });
  const { tap } = await until('it asks', async () => { const { asking } = await mine(office); return asking?.tap && asking; });
  assert.ok(tap);
  assert.equal((await mine(laptop)).is, 'ask', 'not before the yes');
  assert.equal((await devices(office)).length, 1);
  assert.deepEqual(await office.call('myId.own', { id: 'somebody else', yes: true }), { no: 'none' });
  assert.deepEqual(await office.call('myId.own', { id: tap.id, yes: true }), { ok: true, device: 'Notebook' });
  await both(office, laptop);
});

test('a no to the copied link lets nobody in, and that link is worth nothing any more', async (t) => {
  const { office, laptop } = await two(t);
  const url = await link(office);
  await laptop.call('myId.connect', { url });
  const { tap } = await until('it asks', async () => { const { asking } = await mine(office); return asking?.tap && asking; });
  await office.call('myId.own', { id: tap!.id, yes: false });
  await until('the new PC hears it', async () => (await mine(laptop)).joining?.stop === 'declined');
  assert.deepEqual([(await mine(office)).asking, (await devices(office)).length], [undefined, 1]);
  assert.notEqual(await link(office), url);
});

test('without the internet, on the same network: by the code, and by the number', async (t) => {
  // The search has its real time: the quick clock would cut the connection itself short.
  const net = { timers: realTimers, port: 47_930, may: () => Promise.resolve(true), targets: () => ['127.0.0.2', '127.0.0.3', '127.0.0.4'] };
  const air = new Air(t);
  const pc = (name: string, seed: typeof ONE, bind: string) => open(t, root(t), { seed, start: { timers: quick, near: { ...net, bind }, ...air.on(name, { far: false }) } });
  const office = pc('Office', ONE, '127.0.0.2');
  await number(office);
  const url = await until('a code that says where it listens', async () => { const now = await code(office); return readQr(now)?.at.length ? now : undefined; });
  const laptop = pc('Laptop', TWO, '127.0.0.3');
  await laptop.call('myId.connect', { url });
  await both(office, laptop);

  const third = pc('Third', TWO, '127.0.0.4');
  await third.call('myId.connect', { number: await number(office) });
  const digits = await shows(third);
  await asked(office);
  assert.deepEqual(await enter(office, digits), { ok: true, device: 'Notebook' });
  await inside(third);
  assert.equal((await devices(office)).length, 3);
});

// ------------------------------------------------------------------ who may have the code

const OWNERS: Record<string, ClientScope> = {
  'the launch token': { kind: 'owner' },
  'the loopback address and the repair page': { kind: 'owner', person: true },
  'a window nobody signed in to': { kind: 'owner', desktop: true },
  'the main process': { kind: 'owner', main: true, person: true, desktop: true },
  'an agent\'s command line': { kind: 'owner', desktop: true, person: true, agentId: 'ag_ida00001' },
};

/** A PC on which the five minutes a closed code still counts are over at once; those of a request are not. */
function hasty() {
  let closing = false;
  const timers: typeof quick = { ...quick, set: (run, ms) => quick.set(run, closing && ms === 5 * 60_000 ? 20 : ms) };
  return { timers, close: async (closes: () => Promise<void>) => { closing = true; await closes(); closing = false; await new Promise((resolve) => setTimeout(resolve, 150)); } };
}

test('the code and the link go to this window alone, and nobody else can end the code', async (t) => {
  const { timers, close } = hasty();
  const { office, laptop } = await two(t, timers);
  const url = await code(office);
  for (const [who, scope] of Object.entries(OWNERS)) {
    assert.equal(await office.call('myId.qr', { size: 'small' }, scope), null, who);
    assert.equal(await office.call('myId.link', {}, scope), null, who);
    await close(async () => { assert.deepEqual(await office.call('myId.qrClosed', {}, scope), { ok: true }); });
  }
  await laptop.call('myId.connect', { url }); // still the one that counts
  await both(office, laptop);
});

test('a code whose view this window closed is worth nothing five minutes later', async (t) => {
  const { timers, close } = hasty();
  const { office, laptop } = await two(t, timers, brief);
  const url = await code(office);
  await close(async () => { assert.deepEqual(await office.call('myId.qrClosed'), { ok: true }); });
  await laptop.call('myId.connect', { url });
  await until('it is to be scanned again', async () => (await mine(laptop)).joining?.stop === 'scan');
  assert.deepEqual([(await mine(office)).asking, (await devices(office)).length], [undefined, 1]);
});

test('a code sends no event, given or not: a screen that asks at every event does not ask for ever', async (t) => {
  const { office, laptop } = await two(t);
  await new Promise((resolve) => setTimeout(resolve, 300)); // what the start still says
  const [there, here] = [laptop.seen.events, office.seen.events];
  assert.equal(await laptop.call('myId.qr', { size: 'small' }), null, 'no number yet');
  assert.ok(await office.call('myId.qr', { size: 'small' }));
  assert.ok(await office.call('myId.qr', { size: 'large' }));
  assert.deepEqual([laptop.seen.events, office.seen.events], [there, here]);
});

test('a code that is not whole is refused before anything is asked, and the answer never repeats it', async (t) => {
  const { office, laptop } = await two(t);
  const url = await code(office);
  for (const wrong of [`${url}x`, url.slice(0, -1), url.replace('#id2.', '#id3.')]) {
    await assert.rejects(async () => laptop.call('myId.connect', { url: wrong }), (error: unknown) => {
      assert.ok(error instanceof WorkforceError && error.code === 'bad_request', String(error));
      return !error.message.includes(wrong);
    });
    assert.equal((await mine(laptop)).joining, undefined);
  }
});
