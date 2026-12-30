// What the menu sees when the key or the list is not simply there (sealed, copied, damaged, newer), when the person begins
// anew, and what the devices tell each other about themselves. The rule under all of it: nothing begins anew without a press.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { WorkforceError } from '../../../src/shared/errors.ts';
import type { MyIdDeps } from '../../../src/runtime/person/service.ts';
import { cardOf, Notes, plain } from '../../../src/runtime/person/notes.ts';
import { Speaker } from '../../../src/runtime/person/speaker.ts';
import { PersonStore } from '../../../src/runtime/person/store.ts';
import { ANNA, open, root, TWO } from './app.ts';
import { comesIn, home, press, until, type Home } from './homes.ts';
import { meetingServer } from './meeting-server.ts';
import { seal } from './pcs.ts';

const numberOf = (one: Home) => until('its number', async () => (await one.get()).number);
const rest = (ms = 250) => new Promise((resolve) => setTimeout(resolve, ms));
/** What the record says, without the files of the lock. */
const record = (one: Home) => one.pc.files().get('legacy.my-id.db')!.toString('hex');

test('a key that does not open right now: "sealed", nothing begins, and it goes on by itself once it opens', async (t) => {
  const at = await meetingServer(t);
  const office = await home(t, 'Office', at);
  await office.service.start();
  const number = await numberOf(office);
  office.stop();
  const was = record(office);
  office.pc.seal = { ...seal, open: async () => { throw new Error('the keychain is locked'); } };
  let now = Date.now();
  await office.restart({ clock: { now: () => now } as MyIdDeps['clock'] });
  const sealed = await office.get();
  assert.deepEqual([sealed.is, sealed.number, sealed.devices], ['sealed', undefined, []]);
  await assert.rejects(office.service.first({}, press()), { code: 'unavailable', message: "The key of this device can't be opened right now. Try again in a minute." });
  await rest();
  assert.equal(record(office), was);
  office.service.wake();
  await rest();
  assert.equal((await office.get()).is, 'sealed'); // still locked: asked again, nothing else
  // The keychain opens; the person opens the menu a while later.
  office.pc.seal = seal;
  await office.restart();
  assert.equal(await numberOf(office), number);
  now += 1;
  assert.equal(record(office), was);
});

test('the menu alone tries a sealed key again', async (t) => {
  const office = await home(t, 'Office', undefined);
  await office.service.start();
  office.stop();
  let locked = true;
  let now = Date.now();
  const store = office.pc.store;
  const shut = new Proxy(store, { get: (one, key) => {
    if (key === 'speak') return async (...args: Parameters<typeof store.speak>) => (locked ? 'sealed' : one.speak(...args));
    const value: unknown = Reflect.get(one, key, one);
    return typeof value === 'function' ? value.bind(one) as unknown : value;
  } });
  await office.restart({ store: shut, clock: { now: () => now } as MyIdDeps['clock'], timers: { set: () => 0, clear: () => undefined } });
  assert.equal((await office.get()).is, 'sealed');
  locked = false;
  assert.equal((await office.get()).is, 'sealed'); // not at every look
  now += 6_000;
  await office.get();
  await until('it speaks again', async () => (await office.get()).is === 'in');
});

test('a key made on another PC: "copied", though the list is whole, and only an explicit replacement begins anew', async (t) => {
  const office = await home(t, 'Office', undefined);
  await office.service.start();
  const { root: before, me } = office.pc.store.look();
  office.pc.mark = 'another machine';
  await office.restart();
  assert.equal(office.pc.store.look().is, 'in'); // the record alone does not know it
  const copied = await office.get();
  assert.deepEqual([copied.is, copied.number, copied.devices, copied.news], ['copied', undefined, [], []]);
  await rest();
  assert.equal(office.pc.store.look().root, before);
  await assert.rejects(office.service.first({}, {} as never), (error: unknown) => error instanceof WorkforceError && error.code === 'forbidden');
  const was = record(office);
  await assert.rejects(office.service.first({}, press()), { code: 'conflict', message: 'This device already has a My ID.' });
  assert.ok(record(office) === was);
  assert.equal((await office.service.first({ instead: true }, press())).is, 'in');
  assert.equal(Object.keys(new Notes(office.pc.store.notes).read().knows).length, 0);
  assert.notEqual(office.pc.store.look().root, before);
  assert.notEqual(office.pc.store.look().me, me);
});

for (const state of ['copied', 'sealed'] as const) {
  test(`a press alone keeps a ${state} key: once it opens, both devices see each other again`, async (t) => {
    const at = await meetingServer(t);
    const office = await home(t, 'Office', at), laptop = await home(t, 'Laptop', at);
    await office.service.start();
    await comesIn(laptop, office);
    const old = laptop.pc.me, mark = laptop.pc.mark;
    let locked = true;
    if (state === 'copied') laptop.pc.mark = 'another machine';
    else laptop.pc.seal = { ...seal, open: async (bytes) => { if (locked) throw new Error('locked'); return seal.open(bytes); } };
    await laptop.restart();
    assert.equal((await laptop.get()).is, state);
    const was = record(laptop);
    await assert.rejects(laptop.service.first({}, press()), { code: state === 'copied' ? 'conflict' : 'unavailable' });
    assert.ok(record(laptop) === was);
    laptop.pc.mark = mark;
    locked = false;
    laptop.service.wake();
    await until('the same devices are online', async () => (await laptop.get()).devices.some(({ online }) => online)
      && (await office.get()).devices.some(({ online, key }) => online && key === old));
    assert.ok(laptop.pc.me === old);
  });

  test(`an explicit replacement tries a ${state} key again and leaves with it when it opens`, async (t) => {
    const office = await home(t, 'Office', undefined);
    await office.service.start();
    const old = office.pc.me, mark = office.pc.mark;
    let locked = true;
    if (state === 'copied') office.pc.mark = 'another machine';
    else office.pc.seal = { ...seal, open: async (bytes) => { if (locked) throw new Error('locked'); return seal.open(bytes); } };
    await office.restart({ timers: { set: () => 0, clear: () => undefined } });
    assert.equal((await office.get()).is, state);
    office.pc.mark = mark;
    locked = false;
    assert.equal((await office.service.first({ instead: true }, press())).is, 'in');
    assert.ok(office.pc.me !== old);
    assert.equal(Object.keys(new Notes(office.pc.store.notes).read().knows).length, 1);
  });
}

test('an explicit replacement can begin anew when the old key still does not open', async (t) => {
  const office = await home(t, 'Office', undefined);
  await office.service.start();
  const old = office.pc.me;
  let tried = 0, making = false;
  office.pc.seal = { ...seal,
    seal: async (plain) => { making = true; return seal.seal(plain); },
    open: async (bytes) => { if (!making) { tried++; throw new Error('locked'); } return seal.open(bytes); },
  };
  await office.restart({ timers: { set: () => 0, clear: () => undefined } });
  assert.equal((await office.get()).is, 'sealed');
  assert.equal((await office.service.first({ instead: true }, press())).is, 'in');
  assert.ok(office.pc.me !== old);
  assert.equal(tried, 2);
  assert.equal(Object.keys(new Notes(office.pc.store.notes).read().knows).length, 0);
});

test('until the key was opened once, nobody sees the number or the devices of a list that may be a copy', async (t) => {
  const at = await meetingServer(t);
  const [office, laptop] = [await home(t, 'Office', at), await home(t, 'Laptop', at)];
  await office.service.start();
  const number = await numberOf(office);
  await comesIn(laptop, office);
  office.stop();
  const { store } = office.pc;
  /** The PC as it is after a start, its key held back until `open`. */
  const slowly = async () => {
    let open = () => {};
    const gate = new Promise<void>((resolve) => { open = resolve; });
    const slow = new Proxy(store, { get: (one, key) => {
      if (key === 'speak') return async (...args: Parameters<typeof store.speak>) => { await gate; return one.speak(...args); };
      const value: unknown = Reflect.get(one, key, one);
      return typeof value === 'function' ? value.bind(one) as unknown : value;
    } });
    const started = office.restart({ store: slow });
    await rest(50);
    const { is, waits, number: shown, devices } = await office.get();
    assert.deepEqual([is, waits, shown, devices.map(({ name, here }) => [name, here])], ['in', 'soon', undefined, [['Office', true]]]);
    open();
    await started;
  };
  await slowly();
  assert.equal(await numberOf(office), number);
  assert.equal((await office.get()).devices.length, 2);
  office.stop();
  office.pc.mark = 'another machine';
  await slowly();
  assert.equal((await office.get()).is, 'copied');
});

test('another process has the lock: the first second look comes soon, for it may only be looking at the key itself', async (t) => {
  const office = await home(t, 'Office', undefined);
  await office.service.start();
  office.stop();
  const { store } = office.pc;
  const taken = new Proxy(store, { get: (one, key) => {
    if (key === 'speak') return async () => 'busy';
    const value: unknown = Reflect.get(one, key, one);
    return typeof value === 'function' ? value.bind(one) as unknown : value;
  } });
  const again: { run: () => void; ms: number }[] = [];
  await office.restart({ store: taken, timers: { set: (run, ms) => again.push({ run, ms }), clear: () => undefined } });
  assert.ok((await office.get()).elsewhere);
  for (const more of [2, 3]) { again.at(-1)!.run(); await until('it asks again', () => again.length === more); }
  assert.deepEqual(again.map(({ ms }) => ms), [5_000, 30_000, 30_000]);
});

test('a damaged record: "lost", never a first start, though this PC has no other device beside it', async (t) => {
  const office = await home(t, 'Office', undefined);
  await office.service.start();
  office.stop();
  writeFileSync(office.pc.db, 'no database '.repeat(1000));
  const was = record(office);
  await office.restart();
  assert.equal((await office.get()).is, 'lost');
  office.service.wake();
  await rest();
  assert.equal(record(office), was);
  assert.equal((await office.service.first({}, press())).is, 'in');
  assert.equal((await office.get()).devices.length, 1);
});

test('a record of a newer Autark: it says so and touches nothing, a press included', async (t) => {
  const office = await home(t, 'Office', undefined);
  await office.service.start();
  office.stop();
  const was = record(office);
  const store = office.pc.store;
  const newer = new Proxy(store, { get: (one, key) => {
    if (key === 'look') return () => ({ is: 'newer', days: new Map() });
    const value: unknown = Reflect.get(one, key, one);
    return typeof value === 'function' ? value.bind(one) as unknown : value;
  } });
  await office.restart({ store: newer });
  assert.equal((await office.get()).is, 'newer');
  await assert.rejects(office.service.first({}, press()), /newer version of Autark/);
  assert.equal(record(office), was);
});

test('a device that is not alone says "ask" and begins nothing until the person says yes', async (t) => {
  const office = await home(t, 'Office', undefined, { alone: () => false });
  await office.service.start();
  office.service.wake();
  await rest();
  assert.equal((await office.get()).is, 'ask');
  assert.equal(office.pc.is, 'none');
  assert.equal((await office.service.first({}, press())).is, 'in');
  await assert.rejects(office.service.first({}, press()), /already has a My ID/); // a second tap makes no second one
});

test('a busy PC or a key that cannot be made never makes a device leave', async (t) => {
  const at = await meetingServer(t);
  const [office, laptop] = [await home(t, 'Office', at), await home(t, 'Laptop', at)];
  await office.service.start();
  const number = await numberOf(office);
  await comesIn(laptop, office);
  await until('a line between them', async () => (await laptop.get()).devices.some(({ online }) => online)
    && (await office.get()).devices.some(({ online }) => online));
  const before = record(laptop);
  const lock = laptop.pc.store.beginning();
  try {
    await assert.rejects(laptop.service.first({ instead: true }, press()), /Try again/);
    assert.ok(record(laptop) === before);
  } finally { lock.release(); }
  t.mock.method(Speaker.prototype, 'prepareBeginning', async () => { throw new Error('Cannot make a key'); }, { times: 1 });
  await assert.rejects(laptop.service.first({ instead: true }, press()), /Cannot make a key/);
  assert.ok(record(laptop) === before);
  assert.equal(await numberOf(laptop), number);
  for (const app of [office, laptop]) {
    const { devices } = await app.get();
    assert.equal(devices.length, 2);
    assert.ok(devices.every(({ left }) => !left));
    assert.ok(devices.some(({ online }) => online));
  }
  assert.equal(at.records.size, 1);
});

test('a first start by itself backs off for the same lock as a press', async (t) => {
  const at = await meetingServer(t);
  const office = await home(t, 'Office', at);
  const lock = office.pc.store.beginning();
  try {
    await office.service.start();
    assert.equal(office.pc.is, 'none');
    assert.equal(at.records.size, 0);
  } finally { lock.release(); }
  await office.service.start();
  assert.ok(await numberOf(office));
  await until('the server knows it', () => at.records.size === 1); // the number shows before the server has it
});

test('"Use another My ID" as a first device: it leaves, the others keep it with Remove, and both have a number', async (t) => {
  const at = await meetingServer(t);
  const [office, laptop] = [await home(t, 'Office', at), await home(t, 'Laptop', at)];
  await office.service.start();
  const number = await numberOf(office);
  await comesIn(laptop, office);
  await until('they see each other', async () => (await laptop.get()).devices.some(({ online }) => online) && (await office.get()).devices.some(({ online }) => online));
  const old = laptop.pc.me;
  await laptop.service.first({ instead: true }, press());
  const other = await numberOf(laptop);
  assert.notEqual(other, number);
  assert.notEqual(laptop.pc.me, old);
  assert.deepEqual((await laptop.get()).devices.map(({ name }) => name), ['Laptop']);
  const left = await until('the office hears that it left', async () => (await office.get()).devices.find(({ left: day }) => day !== undefined));
  assert.deepEqual([left.key, left.name], [old, 'Laptop']);
  assert.equal(await numberOf(office), number);
  assert.deepEqual(await office.service.remove({ key: old, asked: [], mine: [] }, press()), { ok: true });
  assert.deepEqual((await office.get()).devices.map(({ name }) => name), ['Office']);
});

test('a new name of a device is told to the others', async (t) => {
  const at = await meetingServer(t);
  let name = 'Office';
  const [office, laptop] = [await home(t, 'Office', at, { card: () => ({ name, kind: 'pc' }) }), await home(t, 'Laptop', at)];
  await office.service.start();
  await comesIn(laptop, office);
  await until('the old name', async () => (await laptop.get()).devices.some((one) => one.name === 'Office'));
  name = 'Studio\u202e\n' + 'x'.repeat(500);
  office.service.renamed();
  const heard = await until('the new name', async () => (await laptop.get()).devices.find((one) => one.name?.startsWith('Studio')));
  assert.equal(heard.name!.length, 60);
  assert.doesNotMatch(heard.name!, /[\p{C}\n]/u);
});

test('a card is one short line of plain text and a kind, and nothing else is kept of it', () => {
  assert.deepEqual(cardOf({ name: 'S23', kind: 'phone', root: 'x', url: 'https://example.com' }), { name: 'S23', kind: 'phone' });
  for (const bad of [undefined, null, 7, [], 'S23', {}, { name: '', kind: 'pc' }, { name: '\u200b', kind: 'pc' }, { name: 'S23', kind: 'tv' }, { name: 7, kind: 'pc' }, { name: { toString: () => 'S23' }, kind: 'pc' }]) assert.equal(cardOf(bad), undefined);
  assert.equal(plain('a\u0000b\u2028c\td'), 'a b c d');
  assert.equal(plain('😀'.repeat(200))!.length, 120); // sixty characters, none cut in half
});

test('links and My IDs from before the update stay as they are: beginning, removing and a new My ID change no row of a company', async (t) => {
  const app = open(t, root(t), { seed: TWO, person: ANNA });
  const tables = ['devices', 'people', 'agents'];
  const rows = () => JSON.stringify(tables.map((name) => app.db.all(`SELECT * FROM ${name} ORDER BY id`)));
  const was = rows();
  assert.equal((await app.get()).is, 'ask');
  await app.call('myId.first');
  await app.call('myId.first', { instead: true });
  assert.equal((await app.get()).is, 'in');
  await rest();
  assert.equal(rows(), was);
  assert.equal(app.s.numbers!.devices().length, 2);
});

/** A store that opens its key only when the test says so, as Windows may take seconds for it; and a server nobody should call. */
function slow(one: Home) {
  const { promise: asked, resolve: ask } = Promise.withResolvers<void>();
  const { promise: held, resolve: opens } = Promise.withResolvers<void>();
  const { pc } = one;
  const store = new PersonStore({ dir: pc.dir, person: 'legacy', seal, clock: { now: Date.now }, mark: async () => { ask(); await held; return pc.mark; } });
  const calls: string[] = [];
  const relay: MyIdDeps['relay'] = { url: 'ws://127.0.0.1:9', random: () => 0, socket: (url) => { calls.push(url); throw new Error('not in a test'); } };
  return { asked, opens, calls, more: { store, relay } };
}

test('Autark closes while the key still opens: the lock is free, no connection begins, and the next start has the same number', async (t) => {
  const at = await meetingServer(t);
  const office = await home(t, 'Office', at);
  await office.service.start();
  const number = await numberOf(office);
  const { asked, opens, calls, more } = slow(office);
  const starting = office.restart(more);
  await asked;
  office.stop();
  opens();
  await starting;
  await office.pc.speak(); // fails while somebody holds the lock
  office.pc.speaker.release();
  assert.deepEqual(calls, []);
  await office.restart();
  assert.equal(await numberOf(office), number);
});

test('Autark closes during its very first start: no My ID is made that nobody saw', async (t) => {
  const office = await home(t, 'Office', undefined);
  const { asked, opens, calls, more } = slow(office);
  const starting = office.restart(more);
  await asked;
  office.stop();
  opens();
  await starting;
  assert.equal(office.pc.is, 'none');
  await office.pc.speak();
  assert.deepEqual(calls, []);
});
