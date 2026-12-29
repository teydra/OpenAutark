// The notice that a new device asks (person/notice.ts): what it says and nothing else, on every own PC, taken back on all of them
// once the request is over in whatever way, and never from the window of a company that does not speak for the key.

import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { WorkforceError } from '../../../src/shared/errors.ts';
import type { MyId, MyIdEntered } from '../../../src/shared/model/my-id.ts';
import { Notes } from '../../../src/runtime/person/notes.ts';
import { ANNA, ONE, open, root, TWO, type Company } from './app.ts';
import { others } from './join-rig.ts';
import { digitsOf, firstHome, isIn, joiningOf, LIMITS, newcomer, numberOf, online, quick, rings, typed } from './joining-homes.ts';
import { press, until, type Home } from './homes.ts';
import { Air } from './joining-air.ts';
import { meetingServer, type Server } from './meeting-server.ts';

const PC = { title: 'A new device of yours', body: '', tag: 'my-id' };
const PHONE = { title: 'A new device of yours', body: '', tag: 'my-id' };

/** The notifications of one PC: all that came, and the tags of those that still stand. */
function bell() {
  const came: unknown[] = [];
  const stands = new Set<string | undefined>();
  const host = {
    notify: async (input: { title: string; body: string; tag?: string }) => { came.push(input); stands.add(input.tag); return false; },
    unnotify: async (tag: string) => { stands.delete(tag); },
  };
  return { came, stands, host };
}
type Bell = ReturnType<typeof bell>;

interface Two { server: Server; office: Home; laptop: Home; bells: Bell[] }
/** Two PCs of one person, each with its own notifications. */
async function two(t: TestContext): Promise<Two> {
  const server = await meetingServer(t, { limits: LIMITS });
  const bells = [bell(), bell()];
  const office = await firstHome(t, 'Office', server, { host: bells[0]!.host });
  const laptop = await newcomer(t, 'Laptop', server, { host: bells[1]!.host, card: () => ({ name: 'Laptop', kind: 'pc' }) });
  await typed(laptop, office);
  await online(office, 'Laptop');
  await online(laptop, 'Office');
  assert.deepEqual(bells.map(({ came, stands }) => [came, stands.size]), [[[PC], 0], [[], 0]]);
  bells[0]!.came.length = 0;
  return { server, office, laptop, bells };
}

const both = (bells: Bell[], text: unknown) => until('a notice on both', () => bells.every(({ came, stands }) => came.length === 1 && stands.size === 1)).then(() => {
  for (const { came } of bells) assert.deepEqual(came, [text]);
});
const none = (bells: Bell[]) => until('it is taken back on both', () => bells.every(({ stands }) => stands.size === 0));

const ends: [string, (devices: Two & { asks: Home; digits: string }) => Promise<unknown>][] = [
  ['the right digits on one of them', async ({ laptop, asks, digits }) => { assert.ok('ok' in await laptop.service.enter(digits, press())); await isIn(asks); }],
  ['wrong digits on one of them', async ({ office, digits }) => assert.deepEqual(await office.service.enter(others(digits), press()), { no: 'no-match' })],
  ['"Not yours?" on one of them', async ({ laptop }) => laptop.service.decline(press())],
  ['Cancel on the new device', async ({ asks }) => asks.service.joinCancel(press())],
  ['the new device is switched off', async ({ asks }) => asks.stop()],
];
for (const [how, end] of ends) {
  test(`a new PC asks: one notice on each own PC, and it goes on both with ${how}`, async (t) => {
    const all = await two(t);
    // What it says of itself reaches nobody before the digits are proved.
    const name = 'Unannounced visitor';
    const asks = await newcomer(t, name, all.server, { card: () => ({ name, kind: 'pc' }) });
    await asks.service.join({ number: await numberOf(all.office) }, {}, press());
    const digits = await digitsOf(asks);
    await both(all.bells, PC);
    for (const one of [all.office, all.laptop]) assert.equal(JSON.stringify(await one.service.get({ window: true })).includes(name), false);
    await end({ ...all, asks, digits });
    await none(all.bells);
    assert.deepEqual(all.bells.map(({ came }) => came.length), [1, 1], 'and nothing rang again');
  });
}

test('a phone asks: the notice says phone', async (t) => {
  const { server, office, bells } = await two(t);
  const phone = await newcomer(t, 'Pocket', server);
  await phone.service.join({ number: await numberOf(office) }, {}, press());
  await both(bells, PHONE);
});

test('after three that came to nothing the next one is held without a notice, until the code is opened', async (t) => {
  const server = await meetingServer(t, { limits: LIMITS });
  const { came, stands, host } = bell();
  const office = await firstHome(t, 'Office', server, { host, ...new Air(t).on('Office') });
  const phone = await newcomer(t, 'Pocket', server);
  const number = await numberOf(office);
  const once = async () => { await phone.service.join({ number }, {}, press()); await digitsOf(phone); await rings(office); };
  const over = async () => { await office.service.decline(press()); await until('it is over', async () => (await joiningOf(phone))?.stop); };
  for (let i = 0; i < 3; i++) { await once(); await over(); }
  assert.deepEqual([came.length, stands.size], [3, 0]);
  await once();
  assert.equal((await office.get()).quiet, true);
  assert.equal(came.length, 3);
  assert.equal(new Notes(office.pc.store.notes).read().asking, undefined, 'the other windows hear nothing of it either');
  await over();
  await office.service.codes.code();
  await once();
  assert.equal(came.length, 4);
});

test('a PC that ends takes its notice with it, and one that broke off leaves no request in the notes', async (t) => {
  const server = await meetingServer(t, { limits: LIMITS });
  const { stands, host } = bell();
  const office = await firstHome(t, 'Office', server, { host });
  const phone = await newcomer(t, 'Pocket', server);
  await phone.service.join({ number: await numberOf(office) }, {}, press());
  await rings(office);
  await until('its notice', () => stands.size === 1);
  office.stop();
  assert.equal(stands.size, 0);
  const notes = new Notes(office.pc.store.notes);
  assert.equal(notes.read().asking, undefined);
  phone.stop();
  notes.change((kept) => { kept.asking = { count: 1, kind: 'pc', until: Date.now() + 60_000 }; });
  await office.restart();
  assert.equal(notes.read().asking, undefined);
});

test('two companies open on one PC: only the window that speaks rings and answers; the other one says that somebody asks and where', async (t) => {
  const server = await meetingServer(t, { limits: LIMITS });
  const at = root(t);
  const [here, there] = [bell(), bell()];
  const speaks = open(t, at, { seed: ONE, server, start: { timers: quick }, host: here.host });
  const mine = (app: Company) => app.call<MyId>('myId.get');
  const nine = await until('its number', async () => (await mine(speaks)).number);
  const beside = open(t, at, { id: 'company-2', server, start: { timers: quick }, host: there.host });
  await until('it says whose window it is', async () => (await mine(beside)).elsewhere);
  assert.equal((await mine(beside)).asking, undefined);

  const asks = open(t, root(t), { seed: TWO, server, start: { timers: quick } });
  await asks.call('myId.connect', { number: nine });
  const digits = await until('its digits', async () => (await mine(asks)).joining?.digits);
  const shown = await until('the other window says so', async () => (await mine(beside)).asking);
  assert.deepEqual(Object.keys(shown).sort(), ['count', 'kind', 'until']);
  assert.deepEqual([shown.count, shown.kind, (await mine(beside)).elsewhere], [1, 'pc', { company: null }]);
  assert.deepEqual([here.came, there.came], [[PC], []]);

  // The other window signs nothing and ends nothing, whatever is called there.
  await assert.rejects(beside.call('myId.enter', { digits }), (error: unknown) => error instanceof WorkforceError && error.code === 'conflict');
  await beside.call('myId.decline');
  assert.equal((await mine(speaks)).asking?.count, 1);
  assert.equal((await mine(speaks)).devices.length, 1);

  assert.ok('ok' in await speaks.call<MyIdEntered>('myId.enter', { digits }));
  await until('the other window drops it', async () => !(await mine(beside)).asking);
  assert.deepEqual([here.stands.size, there.came], [0, []]);
});

test('what the notes say of a request counts only in its shape and until its time', async (t) => {
  const server = await meetingServer(t, { limits: LIMITS });
  const at = root(t);
  const speaks = open(t, at, { seed: ONE, server, start: { timers: quick } });
  await until('its number', async () => (await speaks.get()).number);
  const beside = open(t, at, { id: 'company-2', server, start: { timers: quick } });
  await until('it says whose window it is', async () => (await beside.get()).elsewhere);
  const file = path.join(at.dir, '.profiles', `${ANNA}.my-id.notes`);
  const say = (asking: unknown) => writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')) as object, asking }));
  const good = { count: 1, kind: 'phone', until: Date.now() + 60_000 };
  say(good);
  assert.deepEqual((await beside.get()).asking, good);
  assert.equal((await speaks.get()).asking, undefined, 'the window that speaks knows better');
  for (const bad of [{ ...good, until: Date.now() - 1 }, { ...good, until: 'soon' }, { ...good, kind: 'Laptop of Tim' }, { ...good, count: 0 }, { ...good, count: 1_000 }, { ...good, count: '1' }, 'phone', null]) {
    say(bad);
    assert.equal((await beside.get()).asking, undefined, JSON.stringify(bad));
  }
  say({ ...good, name: 'Laptop of Tim' });
  assert.deepEqual((await beside.get()).asking, good);
});
