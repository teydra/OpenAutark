// What could not be noted at its moment comes back by itself while Autark runs (person/missed.ts): the number, a removal made here
// with the agent that made it, the request of a new device, who knows of a leaving, and the file of notes when it stays unreadable.
// Who is in never hangs on it. Whole devices against the real meeting server's code; how long each wait is: missed.test.ts.

import assert from 'node:assert/strict';
import fs, { existsSync, mkdirSync, readFileSync, rmdirSync, rmSync } from 'node:fs';
import { test, type TestContext } from 'node:test';
import { SecureChannel } from '../../../src/runtime/devices/channel.ts';
import { entryId } from '../../../src/runtime/person/line.ts';
import { Notes, type Kept } from '../../../src/runtime/person/notes.ts';
import type { MyIdDeps } from '../../../src/runtime/person/service.ts';
import { comesIn, home, press, until, type Home } from './homes.ts';
import { digitsOf, entries, firstHome, knows, LIMITS, newcomer, numberOf, online, quick, rings, typed } from './joining-homes.ts';
import { meetingServer } from './meeting-server.ts';

const rest = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms); });
/** The waits of a note that comes back, and the others of the same length, in a test without a request to join. */
const SHORT: Record<number, number> = { 10_000: 2_000, 15_000: 3_000, 20_000: 2_000, 30_000: 300, 40_000: 60, 80_000: 60, 160_000: 60, 300_000: 60 };
const calm: MyIdDeps['timers'] = {
  set: (run, ms) => setTimeout(run, SHORT[ms] ?? (ms < 10_000 ? Math.min(ms, 60) : ms)),
  clear: (timer) => clearTimeout(timer as NodeJS.Timeout),
};
/** With a request: that one stands its five minutes. */
const asking: MyIdDeps['timers'] = { set: (run, ms) => ([20_000, 40_000, 80_000, 160_000].includes(ms) ? setTimeout(run, 3_000) : quick.set(run, ms)), clear: quick.clear };
/** Every try until the file would count as lost takes some seconds here. */
const LONG = 20_000;

/** What stands in the file, as the other windows of this PC read it. */
const inFile = (one: Home): Kept => new Notes(one.pc.store.notes).read();
/** The entry of this kind that `one` signed. */
const idOf = (one: Home, t: 'remove' | 'leave'): string => entryId(entries(one).find((entry) => entry.t === t && entry.by === one.pc.me)!);
/** By its key: while the notes cannot be read no name is known. */
const lineTo = (one: Home, other: Home) => until('its line to the other device stands', async () => (await one.get()).devices.some(({ key, online: on }) => key === other.pc.me && on));
const left = (one: Home): boolean => entries(one).some((entry) => entry.t === 'leave');

/** The notes can be read but not written: where their next version goes first there is a folder. The answer ends it. */
function full(one: Home): () => void {
  const next = `${one.pc.store.notes}.${process.pid}`;
  mkdirSync(next);
  return () => rmdirSync(next);
}
/** Reading the notes fails as long as `is` says so; they stay what they are. */
function unreadable(t: TestContext, one: Home, is: () => boolean): void {
  const read = fs.readFileSync as (...args: unknown[]) => unknown;
  t.mock.method(fs, 'readFileSync', (...args: unknown[]) => {
    if (args[0] !== one.pc.store.notes || !is()) return read(...args);
    throw Object.assign(new Error('read failed'), { code: 'EIO' });
  });
}

/** The office began, the laptop came in through it, and they have a line. */
async function two(t: TestContext, more: Partial<MyIdDeps> = {}) {
  const at = await meetingServer(t, { limits: LIMITS });
  const [office, laptop] = [await home(t, 'Office', at, { timers: calm, ...more }), await home(t, 'Laptop', at, { timers: calm })];
  await office.service.start();
  await comesIn(laptop, office);
  await online(office, 'Laptop');
  await online(laptop, 'Office');
  return { at, office, laptop };
}
/** Autark ends on that device right after it left, before the note of it. */
async function endsAfterLeaving(one: Home): Promise<string> {
  one.stop();
  await one.pc.speak();
  const id = entryId(one.pc.speaker.leave());
  one.pc.speaker.release();
  return id;
}

test('the number the server gave shows at once, comes into the file by itself, and the server is not asked for it again', async (t) => {
  const server = await meetingServer(t, { limits: LIMITS });
  const office = await home(t, 'Office', server, { timers: calm });
  const open = full(office);
  await office.service.start();
  const { number } = await office.get(); // the note of the server's yes is what the full disk keeps out
  assert.ok(number);
  assert.equal(inFile(office).number, undefined);
  // The server's own rounds after the start are over once nothing new comes for a while.
  let [length, since] = [server.calls.length, Date.now()];
  await until('the server is quiet', () => {
    if (server.calls.length !== length) [length, since] = [server.calls.length, Date.now()];
    return Date.now() - since > 1_500;
  }, LONG);
  open();
  await until('it stands in the file', () => inFile(office).number === office.pc.store.look().root, LONG);
  assert.equal(await numberOf(office), number);
  assert.equal(server.calls.length, length);
});

test('notes that nobody can read for hours go aside whole, and new ones hold what this device and its others know', async (t) => {
  const past = { ms: 0 };
  const { office, laptop } = await two(t, { clock: { now: () => Date.now() + past.ms } });
  const file = office.pc.store.notes, aside = `${file}.unreadable`;
  const number = await numberOf(office);
  await until('it knows the name of the laptop', () => inFile(office).cards[laptop.pc.me]?.name === 'Laptop');
  const was = readFileSync(file, 'utf8'), list = JSON.stringify(entries(office));
  unreadable(t, office, () => !existsSync(aside));
  // At first they cannot be put aside either: then all stays as it is.
  let [stuck, tries] = [true, 0];
  const rename = fs.renameSync as (...args: unknown[]) => unknown;
  t.mock.method(fs, 'renameSync', (...args: unknown[]) => {
    if (args[1] === aside) { tries++; if (stuck) throw Object.assign(new Error('file busy'), { code: 'EBUSY' }); }
    return rename(...args);
  });
  const hoursPass = (what: string, done: () => boolean) => until(what, async () => { past.ms += 60_000; await office.get(); return done(); }, LONG);
  await hoursPass('it tries to put them aside', () => tries > 0);
  assert.equal(readFileSync(file, 'utf8'), was);
  await lineTo(office, laptop);
  await lineTo(laptop, office);
  stuck = false;
  await hoursPass('they lie aside', () => existsSync(aside));

  assert.equal(readFileSync(aside, 'utf8'), was);
  const { company, number: root } = inFile(office);
  assert.deepEqual([company, root], ['company-of-Office', office.pc.store.look().root]);
  await until('the laptop said its name once more', () => inFile(office).cards[laptop.pc.me]?.name === 'Laptop');
  await online(office, 'Laptop');
  await online(laptop, 'Office');
  assert.deepEqual([await numberOf(office), JSON.stringify(entries(office))], [number, list]);
});

test('an agent removes a device and that cannot be noted: its name and who has heard of it come into the file by themselves', async (t) => {
  const { at, office, laptop } = await two(t);
  const tablet = await home(t, 'Tablet', at, { timers: calm });
  await comesIn(tablet, office);
  await knows(laptop, 'Laptop,Office,Tablet');
  await online(office, 'Laptop');
  const open = full(office);
  assert.deepEqual(await office.service.remove({ key: tablet.pc.me, asked: [], mine: [] }, press('Scout')), { ok: true });
  const id = idOf(office, 'remove');
  await knows(laptop, 'Laptop,Office');
  await until('the laptop hears which agent it was', () => inFile(laptop).agents[id] === 'Scout');
  assert.ok((await office.get()).news.some(({ what, agent }) => what === 'removed' && agent === 'Scout'));
  assert.deepEqual([Object.keys(inFile(office).knows), Object.keys(inFile(office).agents)], [[], []]);
  open();
  await until('the office notes that the laptop heard it', () => inFile(office).knows[id]?.includes(laptop.pc.me), LONG);
  assert.equal(inFile(office).agents[id], 'Scout');
  assert.deepEqual((await office.get()).devices.filter(({ behind }) => behind), []);
});

test('a new device asks and that cannot be noted: the other windows hear of it later, and also that it is over', async (t) => {
  const server = await meetingServer(t, { limits: LIMITS });
  const office = await firstHome(t, 'Office', server, { timers: asking });
  const phone = await newcomer(t, 'Pocket', server);
  const number = await numberOf(office);
  await until('the number stands in the file', () => inFile(office).number);
  const wrote = full(office);
  await phone.service.join({ number }, {}, press());
  await digitsOf(phone);
  await rings(office);
  assert.equal(inFile(office).asking, undefined);
  wrote();
  const { count, kind } = await until('they hear that a phone asks', () => inFile(office).asking, LONG);
  assert.deepEqual([count, kind], [1, 'phone']);
  const ends = full(office);
  await office.service.decline(press());
  await until('it is over here', async () => !(await office.get()).asking);
  assert.equal(inFile(office).asking?.count, 1);
  ends();
  await until('they hear that it is over', () => !inFile(office).asking, LONG);
});

test('a device that left hears who knows of it while its notes cannot be read: that is noted later, and only then it goes quiet', async (t) => {
  const { office, laptop } = await two(t);
  office.stop();
  const id = await endsAfterLeaving(laptop);
  await laptop.restart();
  assert.deepEqual(inFile(laptop).knows[id], []);
  let [broken, taken] = [true, false];
  unreadable(t, laptop, () => broken);
  const { send } = SecureChannel.prototype;
  t.mock.method(SecureChannel.prototype, 'send', function says(this: SecureChannel, ...args: Parameters<typeof send>) {
    const message = args[0] as { t?: string; left?: boolean };
    if (message.t === 'have' && message.left) this.onClose(() => { taken = true; });
    return send.apply(this, args);
  });
  await office.restart();
  await until('the laptop took the answer and closed the line', () => taken, LONG);
  await until('the office shows that it left', async () => (await office.get()).devices.some((device) => device.name === 'Laptop' && device.left !== undefined));
  office.stop(); // nobody says it once more
  broken = false;
  await until('the laptop notes that the office knows', () => inFile(laptop).knows[id]?.includes(office.pc.me), LONG);
  await until('its key is free', async () => {
    const speaker = await laptop.pc.store.speak();
    if (typeof speaker === 'string') return false;
    speaker.release();
    return true;
  });
});

test('a device that left and cannot read its notes when it starts looks again by itself, and its key is free until then', async (t) => {
  const { office, laptop } = await two(t);
  await endsAfterLeaving(laptop);
  const file = laptop.pc.store.notes;
  rmSync(file, { force: true });
  mkdirSync(file);
  await laptop.restart();
  await rest(1_000);
  assert.equal(left(office), false);
  await laptop.pc.speak();
  laptop.pc.speaker.release();
  rmdirSync(file);
  await until('the office hears it', () => left(office), LONG);
});

test('a device starts and nothing can be noted: its company, its removal and what the others say of themselves stand in the file later', async (t) => {
  const { at, office, laptop } = await two(t);
  const tablet = await home(t, 'Tablet', at, { timers: calm });
  await comesIn(tablet, office);
  await knows(laptop, 'Laptop,Office,Tablet');
  assert.deepEqual(await office.service.remove({ key: tablet.pc.me, asked: [], mine: [] }, press()), { ok: true });
  await knows(laptop, 'Laptop,Office');
  office.stop();
  rmSync(office.pc.store.notes, { force: true });
  const open = full(office);
  await office.restart();
  await online(office, 'Laptop');
  assert.equal(existsSync(office.pc.store.notes), false);
  open();
  await until('the name of the laptop', () => inFile(office).cards[laptop.pc.me]?.name === 'Laptop', LONG);
  const { company, knows: heardBy } = inFile(office);
  assert.equal(company, 'company-of-Office');
  assert.deepEqual(heardBy[idOf(office, 'remove')], [laptop.pc.me]);
});

test('a device comes in and neither side can note it: both are in at once, and what the other is called stands in each file later', async (t) => {
  const server = await meetingServer(t, { limits: LIMITS });
  const office = await firstHome(t, 'Office', server, { timers: asking });
  const phone = await newcomer(t, 'Pocket', server, { timers: asking });
  await until('the number stands in the file', () => inFile(office).number);
  const [here, there] = [full(office), full(phone)];
  await typed(phone, office);
  for (const one of [office, phone]) await knows(one, 'Office,Pocket');
  assert.deepEqual([office, phone].map((one) => Object.keys(inFile(one).cards)), [[], []]);
  here();
  there();
  await until('the office notes the phone', () => inFile(office).cards[phone.pc.me]?.name === 'Pocket', LONG);
  await until('the phone notes the office', () => inFile(phone).cards[office.pc.me]?.name === 'Office', LONG);
});
