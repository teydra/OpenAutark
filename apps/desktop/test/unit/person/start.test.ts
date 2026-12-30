// My ID in the running app (person/start.ts): off means nothing at all, a PC with no other own device takes its number by
// itself, everybody else is asked, and two companies of one PC are one device of one person.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { MY_ID_ON, MY_ID_QR_ON } from '../../../src/shared/model/my-id.ts';
import { register } from '../../../src/runtime/rpc/handlers/remote.ts';
import { HandlerTable, type HandlerContext } from '../../../src/runtime/rpc/table.ts';
import { added, ANNA, belongs, BEN, folder, ONE, open, registers, root, shared, TWO, WINDOW, type Company, type Root } from './app.ts';
import { until } from './homes.ts';
import { Air } from './joining-air.ts';
import { meetingServer } from './meeting-server.ts';

const METHODS: Array<[string, object]> = [['myId.companies', {}], ['myId.loads', {}], ['myId.mine', { key: 'k', by: 'b' }], ['myId.get', {}], ['myId.first', {}], ['myId.newUser', { name: 'Ada' }], ['myId.connect', { number: '123456789' }], ['myId.again', {}], ['myId.cancel', {}], ['myId.enter', { digits: '12' }], ['myId.decline', {}], ['myId.qr', { size: 'small' }], ['myId.qrClosed', {}], ['myId.link', {}], ['myId.own', { id: '1', yes: true }], ['myId.falls', { key: 'k' }], ['myId.remove', { key: 'k', asked: [], mine: [] }]];
const says = (code: string) => (error: unknown) => error instanceof WorkforceError && error.code === code;
/** Long enough for everything that would begin by itself: the rests are 60 ms here. */
const rest = () => new Promise((resolve) => { setTimeout(resolve, 400); });
const besideFile = (dir: string) => path.join(dir, 'my-id-beside.json');
const beside = (company: Company) => JSON.parse(readFileSync(besideFile(company.dir), 'utf8')) as unknown;

test('where it is off, as in the demo, nothing begins: no key, no file, no connection, no timer, no tool, every call is unavailable, and there is no line to lend', async (t) => {
  assert.equal(MY_ID_ON, true, 'it is on, with the Android app’s Parts.ON');
  assert.equal(MY_ID_QR_ON, true, 'its QR code too: the Android app scans it');
  const between = new HandlerTable();
  register(between);
  for (const start of [{ on: undefined, demo: true }, { on: false }]) {
    const server = await meetingServer(t);
    const at = root(t);
    const before = server.lines.length;
    const app = open(t, at, { server, start });
    app.bus.emit('numbers.changed', { list: 'devices', n: 1 });
    app.wiring.wake();
    const ctx = { scope: WINDOW, services: app.s, extras: {} } as unknown as HandlerContext;
    const internal = async (method: string) => between.get(method)!.handler({ ticket: 't', folder: 'company-2' } as never, ctx);
    assert.deepEqual(await internal('profiles.useLine'), { not: true }, 'another company of this PC asks for the line');
    for (const method of ['profiles.handOver', 'profiles.takeLoad', 'profiles.undoLoad']) {
      await assert.rejects(internal(method), says('forbidden'), method);
    }
    await rest();
    assert.deepEqual([app.s.myId, app.s.ownDevices, app.s.loadTap, app.seen.listeners, app.seen.timers, app.seen.tools.size, app.seen.events], [undefined, undefined, undefined, 0, 0, 0, 0]);
    assert.equal(app.s.personCompanies, undefined);
    assert.equal(app.s.loadHolder, undefined);
    assert.deepEqual(shared(at), []);
    assert.throws(() => beside(app));
    assert.deepEqual([server.calls, server.lines.slice(before)], [[], []], 'the server hears nothing');
    for (const [method, params] of METHODS) await assert.rejects(app.call(method, params), says('unavailable'), method);
  }
});

test('not on a phone\'s own runtime, not without a folder for all companies', (t) => {
  for (const host of [{ noScreen: true as const }, { app: { version: '1', packaged: false, resourcesDir: '.', dataDir: '.', executable: '' } }]) {
    const app = open(t, root(t), { host });
    assert.deepEqual([app.s.myId, app.s.ownDevices, app.seen.listeners, app.seen.tools.size], [undefined, undefined, 0, 0]);
  }
});

test('a copy made for a test calls only this PC, also where it may use the network', async (t) => {
  const were = { WORKFORCE_TEST_DATA: process.env.WORKFORCE_TEST_DATA, WORKFORCE_TEST_LAN: process.env.WORKFORCE_TEST_LAN };
  t.after(() => { for (const [name, was] of Object.entries(were)) if (was === undefined) delete process.env[name]; else process.env[name] = was; });
  Object.assign(process.env, { WORKFORCE_TEST_DATA: 'test', WORKFORCE_TEST_LAN: '1' });
  const urls: string[] = [];
  open(t, root(t), { start: { relay: { random: () => 0, socket: (url) => { urls.push(url); throw new Error('not in a test'); } } } }); // no address given
  await until('it tries', () => urls.length);
  assert.deepEqual([...new Set(urls)], ['ws://127.0.0.1:9']);
});

test('alone: it takes its number by itself, keeps it over a restart, and a second company of the PC is the same device', { timeout: 90_000 }, async (t) => {
  const server = await meetingServer(t);
  const at = root(t);
  // The company of another user of this PC counts for nothing here, whatever is beside it.
  registers(at, BEN);
  writeFileSync(besideFile(folder(at, 'company-7', BEN)), '{"v":1,"others":3}');
  writeFileSync(besideFile(folder(at, 'company-2', ANNA)), '{"v":1,"others":0}');
  const air = new Air(t); // the code it shows carries the public relays it listens on
  const one = open(t, at, { server, start: air.on('PC') });
  const { number } = await until('the number', async () => { const now = await one.get(); return now.number && now.is === 'in' ? now : undefined; }, 40_000);
  assert.match(number!, /^\d{9}$/);
  await until('the server knows it too', async () => server.records.size === 1); // the number stands there without waiting for it
  assert.deepEqual(beside(one), { v: 1, others: 0 });
  assert.ok(one.seen.events > 0, 'the menu heard of it');
  assert.ok(![...one.seen.lines, ...server.lines].join().includes(number!), 'the number is in no log');

  // The other company's process, while the first one speaks: the same number, and it says where the person has to go.
  const two = open(t, at, { id: 'company-2', server });
  const there = await until('the other window', async () => { const now = await two.get(); return now.is === 'in' && now; });
  assert.deepEqual([there.number, there.elsewhere], [number, { company: null }]);
  assert.equal((await one.get()).elsewhere, undefined);
  assert.equal((await one.get()).companies, 2, 'Ben\'s company is not counted');
  await assert.rejects(two.call('myId.remove', { key: there.devices[0]!.key, asked: [], mine: [] }), says('conflict'));
  assert.equal((await one.call<{ number: string }>('myId.qr', { size: 'large' })).number, number);
  assert.equal(await two.call('myId.qr', { size: 'large' }), null, 'a code is only worth something in the window that hears who scanned it');

  // The first one ends: the second speaks, with the same key and number.
  one.wiring.stop();
  two.wiring.wake();
  const after = await until('the hand-over', async () => { const now = await two.get(); return !now.elsewhere && now.is === 'in' && now; }, 40_000);
  assert.deepEqual([after.number, after.devices.map(({ key }) => key)], [number, there.devices.map(({ key }) => key)]);
  assert.equal(server.records.size, 1, 'never a second number');

  // The company joins another person's local profile: that person is asked, and never sees Anna's number.
  belongs(two.dir, BEN);
  const was = two.s.myId;
  await until('the other person', () => two.s.myId !== was && two.s.myId);
  const ben = await until('asked', async () => { const now = await two.get(); return now.is === 'ask' && now; });
  assert.deepEqual([ben.number, ben.devices], [undefined, []]);
});

test('asked instead: another own device, a company that does not say, no window', { timeout: 90_000 }, async (t) => {
  const server = await meetingServer(t);
  const none = { v: 1, others: 0 };
  /** A second company on the PC that says `others`, and whose binding is `binding`. */
  const with2 = (binding: string | undefined, others: number | undefined, user?: string) => (at: Root): Company => {
    if (user) added(t, at, user);
    const dir = folder(at, 'company-2');
    if (binding) writeFileSync(path.join(dir, '.local-profile.json'), binding);
    if (others !== undefined) writeFileSync(besideFile(dir), JSON.stringify({ v: 1, others }));
    return open(t, at, { server });
  };
  const annas = JSON.stringify({ id: ANNA, storeId: ANNA });
  const cases: Array<[string, (at: Root) => Company, unknown]> = [
    ['a PC of the same person that was there before', (at) => open(t, at, { server, seed: { ...TWO, people: false } }), { v: 1, others: 1, from: 'Tower' }],
    ['the same where other people are too, so the entry does not prove whose PC it is', (at) => open(t, at, { server, seed: TWO }), { v: 1, others: 1, from: 'Tower', unsure: true, asks: true }],
    ['another company of this person has one', with2(annas, 1), none],
    ['another company of this person has not run since the update', with2(annas, undefined), none],
    ['a company that does not say whose it is', with2(undefined, 0), none],
    ['an older company of another profile, which may be this person\'s too', with2(JSON.stringify({ id: BEN, storeId: BEN }), 0), none],
    ['the same, beside a user added on this PC', with2(JSON.stringify({ id: BEN, storeId: BEN }), 0, '0c0c0c0c-3333-4333-8333-0c0c0c0c0c0c'), none],
    ['a record that names a user added on this PC, but is damaged', with2(JSON.stringify({ id: BEN, storeId: 'gone' }), 0, BEN), none],
    ['a record that names this person, but is damaged', with2(JSON.stringify({ id: ANNA, storeId: 'gone' }), 0), none],
    ['a company with what 0.3.61 to 0.3.66 wrote, which names nobody', with2('{"id":"legacy"}', 0), none],
    ['no window, so nobody would see the number', (at) => open(t, at, { server, kind: 'node' }), none],
  ];
  for (const [what, begin, count] of cases) {
    const at = root(t);
    const app = begin(at);
    await rest();
    const now = await app.get();
    assert.deepEqual([now.is, now.number, now.devices], ['ask', undefined, []], what);
    assert.deepEqual(beside(app), count, what);
    app.wiring.stop();
  }
  assert.deepEqual([server.calls, server.records.size], [[], 0]);
});

for (const picker of [true, false]) test(`the company of a user added on this PC says nothing about this person, and that user has a My ID of their own (${picker ? 'picker shown' : 'no picker'})`, { timeout: 90_000 }, async (t) => {
  const server = await meetingServer(t);
  const at = root(t);
  added(t, at, BEN, picker);
  writeFileSync(besideFile(folder(at, 'company-2', BEN)), JSON.stringify({ v: 1, others: 3 }));
  const anna = open(t, at, { server });
  const number = await until('her number', async () => (await anna.get()).number);
  const ben = open(t, at, { id: 'company-2', person: BEN, server });
  const other = await until('his number', async () => (await ben.get()).number);
  assert.notEqual(other, number);
  const [hers, his] = [await anna.get(), await ben.get()];
  assert.deepEqual([hers.devices.length, his.devices.length], [1, 1]);
  assert.notEqual(hers.devices[0]!.key, his.devices[0]!.key);
});