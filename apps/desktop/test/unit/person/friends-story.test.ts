// A friend by My ID, the whole story (29.12.2026): Mia and Ben, each with a My ID of their own, no company in common and no network
// in common. Everything goes through the calls of their windows, over public relays inside this process; our server's address leads
// nowhere. From the first tap to the first message, his second device, and the end of it.
// Owns: these assertions only. What a single file of person/friends/ does: friends-*.test.ts.

import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { AppFinder } from '../../../src/runtime/devices/finding.ts';
import { Pairing } from '../../../src/runtime/devices/typed.ts';
import { ownDevices } from '../../../src/runtime/person/own-devices.ts';
import type { Friend, FriendCalled, FriendChat, FriendCode, FriendEntered, FriendLine, Friends } from '../../../src/shared/model/friends.ts';
import type { MyIdEntered } from '../../../src/shared/model/my-id.ts';
import { silentLog } from '../devices/fakes.ts';
import { Air as Connections } from '../devices/ways-rig.ts';
import { ANNA, ONE, open, registers, root, TWO, type Company } from './app.ts';
import { until } from './homes.ts';
import { Air as Relays } from './joining-air.ts';
import { quick } from './joining-homes.ts';

/** Over the relays a message and its receipt take a moment. */
const SOON = 15_000;

const state = (app: Company) => app.call<Friends>('myId.friends');
const number = (app: Company) => until('the own number', async () => (await state(app)).number, SOON);
const digitsOf = (app: Company) => until('four digits', async () => (await state(app)).adding?.digits, SOON);
const asked = (app: Company) => until('somebody asks', async () => (await state(app)).asking, SOON);
const stopped = (app: Company, why: string) => until(`it stopped: ${why}`, async () => (await state(app)).adding?.stop === why, SOON);
const enter = (app: Company, digits: string) => app.call<FriendEntered>('myId.friendEnter', { digits });
const friend = (app: Company, name: string): Promise<Friend> =>
  until(`${name} is a friend`, async () => (await state(app)).friends.find((one) => one.name === name), SOON);
const chat = async (app: Company, id: string) => (await app.call<FriendChat>('myId.friendChat', { id })).lines;
const texts = async (app: Company, id: string) => (await chat(app, id)).map(({ text, mine }) => `${mine ? '> ' : ''}${text}`);
const reads = (app: Company, id: string, all: string[]) => until(`the chat says ${all.join(' | ')}`, async () => (await texts(app, id)).join() === all.join(), SOON);
let lines = 0;
const write = (app: Company, id: string, text: string) => app.call<FriendLine>('myId.friendSend', { id, line: `line-${String(++lines).padStart(8, '0')}`, text });
const got = (app: Company, id: string, text: string) => until(`"${text}" arrived`, async () => (await chat(app, id)).find((one) => one.text === text)?.got, SOON);
const rings = (app: Company) => { const heard: FriendCalled[] = []; app.bus.on('myId.friendCall', (step) => { heard.push(step); }); return heard; };
/** Four digits that are wrong, also in their first two. */
const other = (digits: string) => [...digits].map((one) => (Number(one) + 1) % 10).join('');

function world(t: TestContext) {
  const { net } = new Relays(t), air = new Connections();
  /** A device of `person` with its own internet and nobody beside it. `five`: how long a question's five minutes take, `minute`: how long a scanned code is asked. */
  const device = (person: string, name: string, { seed = ONE, five = 300_000, minute = 60_000 } = {}): Company => {
    const finding = new AppFinder({ on: () => true, open: () => net.finder(name), log: silentLog });
    const pairing = new Pairing({
      finding, now: Date.now, timers: { set: (run, ms) => setTimeout(run, ms === 300_000 ? five : ms), clear: (timer) => clearTimeout(timer as NodeJS.Timeout) },
    });
    t.after(() => { pairing.stop(); finding.stop(); });
    const at = root(t);
    registers(at, ANNA);
    writeFileSync(path.join(at.dir, '.profiles', `${ANNA}.json`), JSON.stringify({ id: ANNA, name: person }));
    const timers: typeof quick = { ...quick, set: (run, ms) => quick.set(run, ms === 60_000 ? minute : ms) };
    return open(t, at, { seed, start: { timers, finding, pairing, relays: { rtc: air.rtc(name) } } });
  };
  return { net, air, device };
}
async function two(t: TestContext) {
  const all = world(t);
  const mia = all.device('Mia', 'Mia'), ben = all.device('Ben', 'Ben');
  await number(mia);
  await number(ben);
  return { ...all, mia, ben };
}
/** `one` types the other's number, the other types the four digits. */
async function add(one: Company, there: Company): Promise<void> {
  await one.call('myId.friendAdd', { number: await number(there) });
  const digits = await digitsOf(one);
  await asked(there);
  assert.ok('ok' in await enter(there, digits));
}
async function friends(t: TestContext) {
  const all = await two(t);
  await add(all.mia, all.ben);
  const [ben, mia] = [(await friend(all.mia, 'Ben')).id, (await friend(all.ben, 'Mia')).id];
  return { ...all, is: { ben, mia } };
}
/** Ben's notebook joins his My ID with four digits, as any new device of his. */
async function second({ device, ben }: { device: ReturnType<typeof world>['device']; ben: Company }): Promise<Company> {
  const notebook = device('Ben', 'Notebook', { seed: TWO });
  assert.equal((await notebook.get()).is, 'ask');
  await notebook.call('myId.connect', { number: await number(ben) });
  const digits = await until('its digits', async () => (await notebook.call<Awaited<ReturnType<Company['get']>>>('myId.get')).joining?.digits);
  await until('Ben is asked', async () => (await ben.get()).asking, SOON);
  assert.ok('ok' in await ben.call<MyIdEntered>('myId.enter', { digits }));
  await until('the notebook is in', async () => (await notebook.get()).is === 'in', SOON);
  return notebook;
}

for (const [who, first] of [['Mia asks Ben', true], ['Ben asks Mia', false]] as const) {
  test(`${who}: four digits, then each stands in the other's list and the first message arrives`, async (t) => {
    const { mia, ben, air } = await two(t);
    const [one, there, name, theirName] = first ? [mia, ben, 'Mia', 'Ben'] as const : [ben, mia, 'Ben', 'Mia'] as const;
    await one.call('myId.friendAdd', { number: (await number(there)).replace(/(...)(?=.)/g, '$1 ') });
    const digits = await digitsOf(one);
    assert.match(digits, /^[0-9]{4}$/);
    await asked(there);
    assert.deepEqual([(await state(there)).friends, (await there.get()).asking], [[], undefined], 'nobody yet, and it is no new device');
    assert.deepEqual(await enter(there, digits), { ok: true, name });
    const [theirs, ours] = [await friend(one, theirName), await friend(there, name)];
    assert.equal((await state(there)).asking, undefined);
    await until('the question is off the screen', async () => !(await state(one)).adding);

    await write(one, theirs.id, 'Hello');
    await reads(there, ours.id, ['Hello']);
    await got(one, theirs.id, 'Hello');
    assert.equal((await friend(there, name)).unread, 1);
    await there.call('myId.friendRead', { id: ours.id });
    assert.equal((await friend(there, name)).unread, undefined);
    await write(there, ours.id, 'Hello you');
    await reads(one, theirs.id, ['> Hello', 'Hello you']);
    assert.equal(air.opened.length, 0, 'a friend never gets a line of its own');
  });
}

test('wrong digits: three tries, then nobody is added and both hear why', async (t) => {
  const { mia, ben } = await two(t);
  await mia.call('myId.friendAdd', { number: await number(ben) });
  const digits = await digitsOf(mia);
  await asked(ben);
  assert.deepEqual(await enter(ben, other(digits)), { no: 'wrong', left: 2 });
  assert.equal((await state(ben)).asking?.left, 2);
  assert.deepEqual(await enter(ben, other(digits)), { no: 'wrong', left: 1 });
  assert.deepEqual(await enter(ben, other(digits)), { no: 'wrong', left: 0 });
  await stopped(mia, 'wrong');
  assert.ok('no' in await enter(ben, digits), 'the right ones come too late');
  assert.deepEqual([(await state(mia)).friends, (await state(ben)).friends], [[], []]);
  assert.equal((await mia.call<Friends>('myId.friendStop')).adding, undefined);
});

test('a no is not told, the own number, and a number where nobody answers', async (t) => {
  const { ben, mia, device } = await two(t);
  const kim = device('Kim', 'Kim', { five: 6_000 });
  await number(kim);
  await kim.call('myId.friendAdd', { number: await number(ben) });
  await asked(ben);
  await ben.call('myId.friendNo');
  assert.equal((await state(ben)).asking, undefined);
  await stopped(kim, 'silent'); // not who said no, and not that anybody is there
  assert.equal((await state(ben)).asking, undefined, 'the same request does not come back');
  await mia.call('myId.friendAdd', { number: await number(mia) });
  await stopped(mia, 'own');
  const gone = await number(ben);
  ben.wiring.stop();
  const eve = device('Eve', 'Eve', { five: 1_500 });
  await number(eve);
  await eve.call('myId.friendAdd', { number: gone });
  await stopped(eve, 'silent');
  assert.deepEqual([(await state(mia)).friends, (await state(eve)).friends], [[], []]);
});

test('Ben\'s code: scanned, without digits and without a tap; used once', async (t) => {
  const { mia, ben, device } = await two(t);
  const { qrDataUrl } = await ben.call<FriendCode>('myId.friendCode');
  const url = qrDataUrl.replace(/^data:/, '');
  assert.equal(url.includes(await number(ben)), false, 'it does not say the number');
  await mia.call('myId.friendAdd', { url });
  await friend(mia, 'Ben');
  const { id } = await friend(ben, 'Mia');
  assert.equal((await state(ben)).asking, undefined);
  await write(ben, id, 'Welcome');
  await reads(mia, (await friend(mia, 'Ben')).id, ['Welcome']);

  const eve = device('Eve', 'Eve', { minute: 2_500 });
  await number(eve);
  await eve.call('myId.friendAdd', { url });
  await until('it is worth nothing any more', async () => (await state(eve)).adding?.stop, SOON);
  assert.deepEqual([(await state(eve)).friends.length, (await state(ben)).friends.length], [0, 1]);
});

test('Ben\'s copied link waits for his yes', async (t) => {
  const { mia, ben } = await two(t);
  const { url } = await ben.call<FriendCode>('myId.friendCode');
  await mia.call('myId.friendAdd', { url });
  const { tap } = await asked(ben);
  assert.equal(tap?.name, 'Mia');
  assert.deepEqual((await state(ben)).friends, []);
  await ben.call('myId.friendTap', { id: tap!.id, yes: true });
  await friend(mia, 'Ben');
  await friend(ben, 'Mia');
});

test('a no to somebody with the copied link: they hear it, and nobody is added', async (t) => {
  const { mia, ben } = await two(t);
  const { url } = await ben.call<FriendCode>('myId.friendCode');
  await mia.call('myId.friendAdd', { url });
  const { tap } = await asked(ben);
  await ben.call('myId.friendTap', { id: tap!.id, yes: false });
  await stopped(mia, 'declined');
  assert.deepEqual([(await state(mia)).friends, (await state(ben)).friends], [[], []]);
});

test('Ben\'s second device knows Mia too: she reaches both, and what he writes on one stands on the other', async (t) => {
  const all = await friends(t);
  const { mia, ben, is } = all;
  const notebook = await second(all);
  assert.equal((await friend(notebook, 'Mia')).id, is.mia);
  await write(ben, is.mia, 'I have a notebook'); // after his new list, which goes first
  await reads(mia, is.ben, ['I have a notebook']);
  await write(mia, is.ben, 'To both');
  await reads(ben, is.mia, ['> I have a notebook', 'To both']);
  await until('the notebook has it', async () => (await texts(notebook, is.mia)).includes('To both'), SOON);
  await write(notebook, is.mia, 'From the notebook');
  await until('Mia has it', async () => (await texts(mia, is.ben)).includes('From the notebook'), SOON);
  await until('Ben\'s first device has it as his own', async () => (await texts(ben, is.mia)).includes('> From the notebook'), SOON);
  assert.equal((await state(mia)).friends.length, 1, 'one Ben');
});

test('a call rings on every device of the friend, and the answer goes to the one that called', async (t) => {
  const all = await friends(t);
  const { mia, ben, is } = all;
  const notebook = await second(all);
  await friend(notebook, 'Mia');
  await write(notebook, is.mia, 'Call me');
  await reads(mia, is.ben, ['Call me']); // she knows of the notebook
  const [here, there, caller] = [rings(ben), rings(notebook), rings(mia)];
  const call = 'call-00000001';
  await mia.call('myId.friendCall', { id: is.ben, call, do: 'ring' });
  const ring = await until('it rings at Ben', () => here.find((step) => step.do === 'ring'), SOON);
  await until('and at the notebook', () => there.some((step) => step.do === 'ring'), SOON);
  assert.deepEqual([ring.name, ring.id, ring.call], ['Mia', is.mia, call]);
  await ben.call('myId.friendCall', { id: is.mia, call, do: 'take', to: ring.device });
  await until('Mia hears that he picked up', () => caller.some((step) => step.do === 'take' && step.call === call), SOON);
});

for (const [who, byMia] of [['Mia', true], ['Ben', false]] as const) {
  test(`${who} removes the friend: neither a line nor a call gets through to that side any more, also on a second device`, async (t) => {
    const all = await friends(t);
    const { mia, ben, is } = all;
    const notebook = await second(all);
    await friend(notebook, 'Mia');
    await write(notebook, is.mia, 'Before');
    await reads(mia, is.ben, ['Before']);
    const [remover, theirs, removed, ours] = byMia ? [mia, is.ben, ben, is.mia] as const : [ben, is.mia, mia, is.ben] as const;
    assert.deepEqual((await remover.call<Friends>('myId.friendRemove', { id: theirs })).friends, []);
    if (!byMia) await until('the notebook forgets her too', async () => (await state(notebook)).friends.length === 0, SOON);
    const heard = [rings(remover), ...(byMia ? [] : [rings(notebook)])];
    // The other side is not told; it may write, and nothing comes of it.
    await write(removed, ours, 'After');
    await removed.call('myId.friendCall', { id: ours, call: 'call-00000002', do: 'ring' });
    await new Promise((resolve) => setTimeout(resolve, 3_000));
    assert.deepEqual(heard, heard.map(() => []));
    assert.deepEqual((await state(remover)).friends, []);
    if (!byMia) assert.deepEqual((await state(notebook)).friends, []);
    await assert.rejects(chat(remover, theirs));
    await assert.rejects(write(remover, theirs, 'No'));
  });
}

test('a friend is no device of this person: nothing that a company or an own device may do is open to them', async (t) => {
  const { mia, ben, air, is } = await friends(t);
  const [hers, bens] = [(await mia.get()).devices, (await ben.get()).devices];
  assert.deepEqual([hers.length, bens.length], [1, 1]);
  for (const [app, key] of [[mia, bens[0]!.key], [ben, hers[0]!.key], [ben, is.mia]] as const) {
    const own = ownDevices(app.s);
    assert.deepEqual([own.devices(), own.trusts(key), own.sure(key)], [[], false, false]);
    assert.equal(await own.send(key, 'create', {}), false);
    assert.deepEqual(await own.ask(key, 'create', {}, 500), { no: 'away' });
    assert.equal(app.s.numbers!.deviceByKey(key), undefined);
  }
  assert.equal(air.opened.length, 0);
});

test('only this window: no agent, no paired device, no guest and no page has a friend call', async (t) => {
  const { mia, is } = await friends(t);
  const scopes = [
    { kind: 'owner' }, { kind: 'owner', person: true }, { kind: 'owner', desktop: true, person: true, agentId: 'ag_ida00001' },
    { kind: 'agent', agentId: 'ag_ida00001' }, { kind: 'owner', desktop: true, person: true, guest: 'g' },
  ];
  const calls = [
    ['myId.friends', {}], ['myId.friendChat', { id: is.ben }], ['myId.friendSend', { id: is.ben, line: 'line-forbidden', text: 'x' }], ['myId.friendRemove', { id: is.ben }],
  ] as const;
  for (const scope of scopes) for (const [method, params] of calls) {
    await assert.rejects(async () => mia.call(method, params, scope as never), `${method} ${JSON.stringify(scope)}`);
  }
  assert.equal((await state(mia)).friends.length, 1);
});
