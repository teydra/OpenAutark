// Joining as the screens do it: through the calls of My ID alone (rpc/handlers/my-id.ts). Two PCs from "Is this your first
// device?" to both of them in one list, by number and by code; what each call refuses; and a cancel that comes before the
// request has even begun.

import assert from 'node:assert/strict';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { realTimers } from '../../../src/runtime/flow/timers.ts';
import { PersonStore } from '../../../src/runtime/person/store.ts';
import type { ClientScope } from '../../../src/shared/api/protocol.ts';
import { codeLink } from '../../../src/shared/company/index.ts';
import { readHome, writeHome } from '../../../src/host/user-home.ts';
import { userHomes } from '../../../src/shared/model/my-id.ts';
import { listLocalUsers } from '../../../src/runtime/root/local-users.ts';
import { bound } from '../../../src/runtime/root/person.ts';
import { linkHome } from '../../../src/runtime/root/profiles.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import type { MyId, MyIdEntered, MyIdQr } from '../../../src/shared/model/my-id.ts';
import { readScan } from '../../../src/shared/person/index.ts';
import { ONE, open, root, TWO, WINDOW, type Company } from './app.ts';
import { press, until } from './homes.ts';
import { firstHome, LIMITS, newcomer, numberOf, quick } from './joining-homes.ts';
import { meetingServer, type Server } from './meeting-server.ts';

const code = (is: string) => (error: unknown) => error instanceof WorkforceError && error.code === is;
const mine = (app: Company) => app.call<MyId>('myId.get');
const shows = (app: Company) => until('its digits', async () => (await mine(app)).joining?.digits);
const asked = (app: Company) => until('somebody asks', async () => (await mine(app)).asking);
const number = (app: Company) => until('its number', async () => (await mine(app)).number);
const devices = async (app: Company) => (await mine(app)).devices.map(({ key }) => key).sort();
/** A wrong pair of digits. */
const other = (digits: string) => String((Number(digits) + 1) % 100).padStart(2, '0');

/** Two PCs with Autark on each: one has its My ID, the other is asked whether it is the first. */
async function two(t: TestContext, timers = quick): Promise<{ server: Server; office: Company; laptop: Company }> {
  const server = await meetingServer(t, { limits: LIMITS });
  const office = open(t, root(t), { seed: ONE, server, start: { timers } });
  await number(office);
  const laptop = open(t, root(t), { seed: TWO, server, start: { timers: quick } });
  assert.equal((await mine(laptop)).is, 'ask');
  return { server, office, laptop };
}

async function both(office: Company, laptop: Company): Promise<void> {
  await until('the new one is in', async () => { const { is, joining } = await mine(laptop); return is === 'in' && !joining; });
  await until('each shows the other', async () => {
    const [here, there] = [await devices(office), await devices(laptop)];
    return here.length === 2 && here.join() === there.join();
  });
  assert.equal(await number(laptop), await number(office));
  assert.equal((await mine(office)).asking, undefined);
}

test('two PCs, by the calls alone: the number typed on one, the digits on the other, and each shows the other', async (t) => {
  const { office, laptop } = await two(t);
  const nine = await number(office);
  // The way a person types it: in groups.
  const answer = await laptop.call<MyId>('myId.connect', { number: `${nine.slice(0, 3)} ${nine.slice(3, 6)}-${nine.slice(6)}` });
  assert.ok(answer.joining, 'the answer says at once that it asks');
  const digits = await shows(laptop);
  assert.deepEqual(await asked(office).then(({ count, kind }) => ({ count, kind })), { count: 1, kind: 'pc' });
  assert.deepEqual(await office.call<MyIdEntered>('myId.enter', { digits }), { ok: true, device: 'Tower' });
  await both(office, laptop);
});

test('a PC link draft survives restart privately, rejects late approval after Back, and asks for a real name after linking', async (t) => {
  const prior = userHomes.on;
  userHomes.on = true;
  t.after(() => { userHomes.on = prior; });
  const server = await meetingServer(t, { limits: LIMITS });
  const office = open(t, root(t), { server, start: { timers: quick } });
  const nine = await number(office);
  const at = root(t);
  const launcher = open(t, at, { seed: TWO });
  const main: ClientScope = { kind: 'owner', main: true, person: true };
  const names = () => listLocalUsers(launcher.s.host.app).map(({ name }) => name).sort();

  const draft = (setup: boolean) => {
    const id = linkHome(launcher.s.host.app, setup);
    const person = readHome(path.join(at.dir, id))!.user;
    const restart = () => {
      const pc = open(t, at, { id, person, seed: TWO, server, start: { timers: quick } });
      Object.assign(pc.s, { settings: { update: () => {} } });
      return pc;
    };
    return { id, person, restart };
  };

  const cancelled = draft(true);
  const old = cancelled.restart();
  await old.call('myId.connect', { number: nine });
  const oldDigits = await shows(old);
  const group = (await asked(office)).entry!.group;
  assert.deepEqual((await old.call<MyId>('myId.cancel')).home, {});
  const late = await office.call<MyIdEntered>('myId.enter', { digits: oldDigits, group });
  assert.ok('no' in late);
  old.wiring.stop();
  assert.deepEqual((await cancelled.restart().get()).home, {});
  assert.deepEqual(names(), ['Test']);

  for (const setup of [false, true]) {
    const { id, person, restart } = draft(setup);
    const pc = restart();
    assert.equal(bound(pc.s.host.app)?.id, person);
    assert.deepEqual((await pc.get()).home, { begin: 'connect', ...(setup ? { setup: true } : {}) });
    await pc.call('myId.connect', { number: nine });
    const digits = await shows(pc);
    await asked(office);
    assert.ok('ok' in await office.call<MyIdEntered>('myId.enter', { digits }));
    await until('the new PC is in My ID', async () => (await pc.get()).is === 'in');
    assert.deepEqual((await pc.call<MyId>('myId.cancel')).home, { begin: 'connect', needsName: true, ...(setup ? { setup: true } : {}) });
    const before = await number(pc);
    pc.wiring.stop();
    const restarted = restart();
    assert.equal((await restarted.get()).home?.needsName, true);
    assert.ok(names().includes(''), 'the confirmed user can reopen the name form');
    assert.equal((await launcher.call<{ home: string }>('localUsers.home', { profileId: person }, main)).home, id);
    let reopened: unknown;
    launcher.s.host.openCompany = async input => { reopened = input; return { ok: true, id: input.id ?? null }; };
    if (setup) {
      // A user selected under New company after the earlier add-only launch must retain the new intent.
      const current = readHome(restarted.dir)!;
      writeHome(restarted.dir, { user: current.user, begin: 'connect' });
      await launcher.call('localUsers.link', { profileId: person, home: id, setup: true }, main);
      assert.deepEqual(reopened, { id });
    }
    const made = await restarted.call<MyId>('myId.newUser', { name: setup ? 'Chris' : 'Ada' });
    assert.deepEqual(made.home, { begin: 'connect', name: setup ? 'Chris' : 'Ada', ...(setup ? { setup: true } : {}) });
    assert.equal(await number(restarted), before);
  }
  assert.deepEqual(names(), ['Ada', 'Chris', 'Test']);
});

test('a joining PC without the meeting server finds the scanned PC on its own network, as the app is wired', async (t) => {
  // The search has its real time: the quick clock would cut the connection itself short.
  const net = { timers: realTimers, port: 47_930, may: () => Promise.resolve(true), targets: () => ['127.0.0.2', '127.0.0.3'] };
  const server = await meetingServer(t, { limits: LIMITS });
  const office = open(t, root(t), { seed: ONE, server, start: { timers: quick, near: { ...net, bind: '127.0.0.2' } } });
  await number(office);
  const url = await until('a code that says where it listens', async () => {
    const shown = await office.call<MyIdQr>('myId.qr', { size: 'large' });
    return readScan(shown.url)?.at.length ? shown.url : undefined;
  });
  const laptop = open(t, root(t), { seed: TWO, start: { timers: quick, near: { ...net, bind: '127.0.0.3' } } }); // no server for this one
  await laptop.call('myId.connect', { url });
  const digits = await shows(laptop);
  assert.equal((await asked(office)).scanned, true);
  assert.deepEqual(await office.call<MyIdEntered>('myId.enter', { digits }), { ok: true, device: 'Tower' });
  await until('the new one is in', async () => { const { is, joining } = await mine(laptop); return is === 'in' && !joining; });
  assert.deepEqual(await devices(laptop), await devices(office));
  assert.equal((await devices(laptop)).length, 2);
});

test('the answering window can take back a wait; an old press does not follow a scan', async (t) => {
  // Keep the first search window open for the test. The scan does not need its timer.
  const { office, laptop } = await two(t, { ...quick, set: (run, ms) => quick.set(run, ms === 15_000 ? 60_000 : ms) });
  await laptop.call('myId.connect', { number: await number(office) });
  const first = await shows(laptop);
  const group = (await asked(office)).entry?.group;
  assert.ok(group);
  const typed = office.call<MyIdEntered>('myId.enter', { digits: first, group });
  const waiting = await until('the window can cancel', async () => (await mine(office)).asking?.entry?.waiting);
  assert.equal((await office.get()).asking?.entry, undefined, 'only in the window');
  const cancelled = await office.call<MyId>('myId.cancel', { waiting });
  assert.equal(cancelled.asking?.entry?.group, group);
  assert.equal(cancelled.asking?.entry?.waiting, undefined);
  assert.deepEqual(await typed, { no: 'none' });
  assert.ok((await mine(laptop)).joining?.digits, 'still asking');

  await laptop.call('myId.cancel');
  await until('the first request ended', async () => !(await mine(office)).asking);
  const { url } = await office.call<MyIdQr>('myId.qr', { size: 'large' });
  await laptop.call('myId.connect', { url });
  const digits = await shows(laptop);
  const scan = (await asked(office)).entry?.group;
  assert.ok(scan && scan !== group);
  assert.equal((await office.call<MyId>('myId.cancel', { waiting })).asking?.scanned, true);
  assert.deepEqual(await office.call('myId.enter', { digits: first, group }), { no: 'none' });
  assert.deepEqual(await office.call('myId.enter', { digits, group: scan }), { ok: true, device: 'Tower' });
  await both(office, laptop);
});

test('the same with the code instead of the number: the request is marked as scanned on both', async (t) => {
  const { office, laptop } = await two(t);
  const nine = await number(office);
  const shown = await office.call<MyIdQr>('myId.qr', { size: 'large' });
  assert.equal(shown.number, nine);
  assert.equal(shown.qrDataUrl, `data:${shown.url}`);
  assert.equal(readScan(shown.url)?.number, nine);
  await laptop.call('myId.connect', { url: shown.url });
  const digits = await shows(laptop);
  assert.equal((await mine(laptop)).joining?.scanned, true);
  assert.equal((await asked(office)).scanned, true);
  assert.deepEqual(await office.call<MyIdEntered>('myId.enter', { digits }), { ok: true, device: 'Tower' });
  await both(office, laptop);
});

test('a wrong entry lets nobody in, and "New numbers" shows new ones that do', async (t) => {
  const { office, laptop } = await two(t);
  await laptop.call('myId.connect', { number: await number(office) });
  const first = await shows(laptop);
  await asked(office);
  assert.deepEqual(await office.call<MyIdEntered>('myId.enter', { digits: other(first) }), { no: 'no-match' });
  await until('it says why', async () => (await mine(laptop)).joining?.stop === 'no-match');
  assert.deepEqual(await office.call<MyIdEntered>('myId.enter', { digits: first }), { no: 'none' });
  assert.equal((await laptop.call<MyId>('myId.again')).joining?.stop, undefined);
  const digits = await shows(laptop);
  await asked(office);
  assert.deepEqual(await office.call<MyIdEntered>('myId.enter', { digits }), { ok: true, device: 'Tower' });
  await both(office, laptop);
});

test('"Not yours?" ends the request on both sides', async (t) => {
  const { office, laptop } = await two(t);
  await laptop.call('myId.connect', { number: await number(office) });
  await shows(laptop);
  await asked(office);
  assert.deepEqual(await office.call('myId.decline'), { ok: true });
  assert.equal((await mine(office)).asking, undefined);
  await until('the new device hears it', async () => (await mine(laptop)).joining?.stop === 'declined');
  assert.equal((await devices(office)).length, 1);
});

test('"Cancel" ends this device\'s request, there as well; a second one does nothing', async (t) => {
  const { office, laptop } = await two(t);
  await laptop.call('myId.connect', { number: await number(office) });
  await shows(laptop);
  await asked(office);
  assert.equal((await laptop.call<MyId>('myId.cancel')).joining, undefined);
  await until('nobody asks any more', async () => (await mine(office)).asking === undefined);
  assert.equal((await laptop.call<MyId>('myId.cancel')).joining, undefined);
  assert.equal((await mine(laptop)).is, 'ask');
});

test('what is no My ID is refused before anything is asked, and the answer never repeats it', async (t) => {
  const { office, laptop } = await two(t);
  const nine = await number(office);
  const wrong = nine.slice(0, 8) + String((Number(nine[8]) + 1) % 10); // the ninth is a check digit
  const { url } = await office.call<MyIdQr>('myId.qr', { size: 'small' });
  for (const params of [{ number: wrong }, { number: nine.slice(0, 8) }, { number: `${nine}1` }, { url: codeLink(nine) }, { url: `${url}x` }, { url: nine }, {}, { number: nine, url }]) {
    await assert.rejects(async () => laptop.call('myId.connect', params), (error: unknown) => {
      assert.ok(code('bad_request')(error), String(error));
      return Object.values(params).every((value) => !(error as Error).message.includes(value));
    });
    assert.equal((await mine(laptop)).joining, undefined);
  }
});

test('only two digits are an entry; the refusal does not repeat them', async (t) => {
  const { office, laptop } = await two(t);
  await laptop.call('myId.connect', { number: await number(office) });
  const digits = await shows(laptop);
  await asked(office);
  for (const typed of [`${digits}1`, digits[0]!, `${digits[0]} ${digits[1]}`, '٤٧', 'ab']) {
    await assert.rejects(async () => office.call('myId.enter', { digits: typed }), (error: unknown) => code('bad_request')(error) && !(error as Error).message.includes(typed));
  }
  assert.equal((await mine(office)).asking?.count, 1, 'none of them counted as a try');
  assert.deepEqual(await office.call<MyIdEntered>('myId.enter', { digits }), { ok: true, device: 'Tower' });
});

// ------------------------------------------------------------------ the code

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

test('the value in the code goes to this window alone, and nobody else can end it', async (t) => {
  const { timers, close } = hasty();
  const { office, laptop } = await two(t, timers);
  const { url } = await office.call<MyIdQr>('myId.qr', { size: 'small' });
  for (const [who, scope] of Object.entries(OWNERS)) {
    assert.equal(await office.call('myId.qr', { size: 'small' }, scope), null, who);
    await close(async () => { assert.deepEqual(await office.call('myId.qrClosed', {}, scope), { ok: true }); });
  }
  await laptop.call('myId.connect', { url }); // still the one that counts
  await shows(laptop);
  assert.equal((await asked(office)).scanned, true);
});

test('a code whose view this window closed is worth nothing five minutes later', async (t) => {
  const { timers, close } = hasty();
  const { office, laptop } = await two(t, timers);
  const { url } = await office.call<MyIdQr>('myId.qr', { size: 'small' });
  await close(async () => { assert.deepEqual(await office.call('myId.qrClosed'), { ok: true }); });
  await laptop.call('myId.connect', { url });
  await until('it is to be scanned again', async () => (await mine(laptop)).joining?.stop === 'scan');
  assert.equal((await mine(office)).asking, undefined);
});

test('every opening makes a value of its own; the one before is worth nothing', async (t) => {
  const { office, laptop } = await two(t);
  const before = await office.call<MyIdQr>('myId.qr', { size: 'small' });
  const now = await office.call<MyIdQr>('myId.qr', { size: 'large' });
  assert.notEqual(before.url, now.url);
  await laptop.call('myId.connect', { url: before.url });
  await until('it is to be scanned again', async () => (await mine(laptop)).joining?.stop === 'scan');
  assert.equal((await mine(office)).asking, undefined);
});

test('a code that is not given sends no event, and neither does the next one: a screen that asks at every event does not ask for ever', async (t) => {
  const { office, laptop } = await two(t);
  await new Promise((resolve) => setTimeout(resolve, 300)); // what the start still says
  const [there, here] = [laptop.seen.events, office.seen.events];
  assert.equal(await laptop.call('myId.qr', { size: 'small' }), null, 'no number yet');
  assert.ok(await office.call('myId.qr', { size: 'small' }));
  assert.ok(await office.call('myId.qr', { size: 'large' }));
  assert.deepEqual([laptop.seen.events, office.seen.events], [there, here]);
});

// ------------------------------------------------------------------ a cancel that comes early

type Step = 'the lock' | 'a new key';

/** A new device beside an older one. After `hold` a connect waits at that step until `go`. */
async function slow(t: TestContext) {
  const server = await meetingServer(t, { limits: LIMITS });
  const office = await firstHome(t, 'Office', server);
  const phone = await newcomer(t, 'Pocket', server);
  const app = open(t, root(t), { service: phone.service });
  const { notes } = phone.pc.store; // every look at a PC's store is an object of its own, so the gate stands in the class
  const { speak } = PersonStore.prototype;
  let held: { step: Step; reached: boolean; gate: Promise<void> } | undefined;
  const waits = async (at: Step): Promise<void> => { if (held?.step === at) { held.reached = true; await held.gate; } };
  t.mock.method(PersonStore.prototype, 'speak', async function gate(this: PersonStore, how: Parameters<typeof speak>[0]) {
    if (this.notes !== notes) return speak.call(this, how);
    await waits('the lock');
    const speaker = await speak.call(this, how);
    if (typeof speaker !== 'string') {
      const newKey = speaker.newKey.bind(speaker);
      speaker.newKey = async () => { await waits('a new key'); return newKey(); };
    }
    return speaker;
  });
  const hold = (step: Step) => {
    let go!: () => void;
    const now = held = { step, reached: false, gate: new Promise<void>((resolve) => { go = resolve; }) };
    return { go, there: () => until(`it waits for ${step}`, () => now.reached) };
  };
  /** The key's lock is free: another window of this PC could speak now. */
  const free = async (): Promise<void> => {
    const speaker = await speak.call(phone.pc.store, { anew: true });
    assert.ok(typeof speaker !== 'string', String(speaker));
    speaker.release();
  };
  return { app, phone, office, hold, free, nine: await numberOf(office) };
}

for (const step of ['the lock', 'a new key'] as const) for (const how of ['connect', 'again'] as const) {
  test(`a cancel while ${how} still waits for ${step} ends it: no request, no error, and the key is free`, async (t) => {
    const { app, office, hold, free, nine } = await slow(t);
    if (how === 'again') { // a request that stands still, so that there is something to ask again
      await app.call('myId.connect', { number: nine });
      await shows(app);
      await until('it rings', async () => (await office.get()).asking);
      await office.service.decline(press());
      await until('it stands still', async () => (await mine(app)).joining?.stop);
    }
    const { go, there } = hold(step);
    const running = app.call<MyId>(`myId.${how}`, how === 'connect' ? { number: nine } : {});
    await there();
    assert.equal((await app.call<MyId>('myId.cancel')).joining, undefined);
    go();
    assert.equal((await running).joining, undefined, 'the late answer says the same');
    assert.equal((await app.call<MyId>('myId.cancel')).joining, undefined, 'the second one, which that answer sets off');
    await free();
    await new Promise((resolve) => setTimeout(resolve, 300));
    assert.equal((await mine(app)).joining, undefined);
    assert.equal((await office.get()).asking, undefined);
  });
}

test('a cancel while connect waits for its turn: it never begins', async (t) => {
  const { app, phone, hold, free, nine } = await slow(t);
  const { go, there } = hold('the lock');
  const before = app.call<MyId>('myId.connect', { number: nine });
  await there();
  const behind = app.call<MyId>('myId.connect', { number: nine });
  await app.call('myId.cancel');
  go();
  assert.deepEqual((await Promise.all([before, behind])).map(({ joining }) => joining), [undefined, undefined]);
  await free();
  assert.equal(phone.pc.store.look().joining, undefined, 'no key was made for it');
});

test('the last press counts: a cancel before a new connect does not end that one', async (t) => {
  const { app, hold, nine } = await slow(t);
  const { go, there } = hold('the lock');
  const before = app.call<MyId>('myId.connect', { number: nine });
  await there();
  await app.call('myId.cancel');
  const connect = app.call<MyId>('myId.connect', { number: nine });
  go();
  await Promise.all([before, connect]);
  assert.match(await shows(app), /^[0-9]{2}$/);
});
