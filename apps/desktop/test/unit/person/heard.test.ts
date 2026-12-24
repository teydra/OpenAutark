// The last word of a removed device (person/line.ts, `heard`): the one that removed it reads it on every way there is, however
// slow it is, or it would tell the removal for good. Whatever the person does on the removed device meanwhile waits for nothing.
// What is said on that line, and how long it stands: links.test.ts.

import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { test, type TestContext } from 'node:test';
import { SecureChannel } from '../../../src/runtime/devices/channel.ts';
import { Near } from '../../../src/runtime/person/near.ts';
import { Notes } from '../../../src/runtime/person/notes.ts';
import type { MyIdDeps } from '../../../src/runtime/person/service.ts';
import { comesIn, home, press, until, type Home } from './homes.ts';
import { digitsOf, isIn, LIMITS, numberOf, online, quick, rings } from './joining-homes.ts';
import { meetingServer } from './meeting-server.ts';

const HOSTS = ['127.0.0.2', '127.0.0.3'] as const;
let port = 48_300;
const rest = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms); });

/** The own network of one test, for a device at each address. */
function network(): (host: string) => Partial<MyIdDeps> {
  const at = port++;
  return (host) => ({
    near: (hear) => new Near({
      clock: { now: Date.now } as MyIdDeps['clock'], timers: { set: (run, ms) => setTimeout(run, Math.min(ms, 60)), clear: (timer) => clearTimeout(timer as NodeJS.Timeout) },
      may: () => Promise.resolve(true), bind: host, targets: () => [...HOSTS], port: at,
    }, hear),
  });
}

/** Nobody speaks for this device any more: whoever needs its key next has it. */
async function free({ pc }: Home): Promise<boolean> {
  const next = await pc.store.speak();
  if (typeof next === 'string') return false;
  next.release();
  return true;
}

type Way = 'the own network' | 'the meeting server';
/** Office began, Laptop came in, and they have a line over this way and no other. */
async function two(t: TestContext, way: Way) {
  const at = way === 'the meeting server' ? await meetingServer(t, { limits: LIMITS }) : undefined;
  const near = at ? () => ({}) : network();
  const office = await home(t, 'Office', at, { timers: quick, ...near(HOSTS[0]) });
  const laptop = await home(t, 'Laptop', at, { timers: quick, ...near(HOSTS[1]) });
  await office.service.start();
  await comesIn(laptop, office);
  await online(office, 'Laptop');
  await online(laptop, 'Office');
  const key = laptop.pc.me;
  return {
    office, laptop,
    removes: async () => {
      assert.deepEqual(await office.service.remove({ key, asked: [], mine: [] }, press()), { ok: true });
      await until('the removed one hears it', async () => (await laptop.get()).is === 'out');
    },
    told: () => new Notes(office.pc.store.notes).read().told[key] !== undefined,
  };
}

/** What happens to `heard` as a device says it; everything else goes as ever. */
function saying(t: TestContext, does: (channel: SecureChannel, send: () => Promise<void>) => Promise<void>): void {
  const { send } = SecureChannel.prototype;
  t.mock.method(SecureChannel.prototype, 'send', function says(this: SecureChannel, ...args: Parameters<typeof send>) {
    const go = () => send.apply(this, args);
    return (args[0] as { t?: string }).t === 'heard' ? does(this, go) : go();
  });
}

/** Nothing is opened from the moment `heard` is said until a little after its line was closed, or for half a second. */
function slowToOpen(t: TestContext): void {
  let held: Promise<void> | undefined;
  const encryption = Object.getPrototypeOf(webcrypto.subtle) as { decrypt(...args: unknown[]): Promise<unknown> };
  const { decrypt } = encryption;
  t.mock.method(encryption, 'decrypt', async function late(this: unknown, ...args: unknown[]) {
    await held;
    return Reflect.apply(decrypt, this, args) as Promise<unknown>;
  });
  saying(t, (channel, send) => {
    held = Promise.race([rest(500), new Promise<void>((resolve) => { channel.onClose(() => resolve()); }).then(() => rest(150))]);
    return send();
  });
}

for (const way of ['the own network', 'the meeting server'] as const) {
  test(`the last word of a removed device arrives over ${way}, and then its key is free`, async (t) => {
    const { laptop, removes, told } = await two(t, way);
    await removes();
    await until('the one that removed it knows', told, 3_000);
    await until('its key is free', () => free(laptop), 3_000);
  });

  test(`the last word of a removed device arrives over ${way}, however long the other one takes to open it`, async (t) => {
    const { removes, told } = await two(t, way);
    slowToOpen(t);
    await removes();
    await until('the one that removed it knows', told, 3_000);
  });
}

/** The laptop said its last word, but it got lost on the way: nobody closes that line for it. */
async function unanswered(t: TestContext) {
  const all = await two(t, 'the meeting server');
  let line: SecureChannel | undefined;
  saying(t, (channel) => { line = channel; return Promise.resolve(); });
  await all.removes();
  await rest(200);
  const open = () => line !== undefined && !line.closed;
  assert.ok(open(), 'its line stands');
  const since = Date.now();
  return { ...all, open, soon: () => assert.ok(Date.now() - since < 5_000, 'it waited for the line') };
}

test('a removed device begins a My ID of its own at once', async (t) => {
  const { laptop, open, soon } = await unanswered(t);
  await laptop.service.first({}, press());
  soon();
  assert.deepEqual([(await laptop.get()).is, open()], ['in', false]);
  await numberOf(laptop);
});

test('a removed device joins again at once', async (t) => {
  const { office, laptop, soon } = await unanswered(t);
  await laptop.service.join({ number: await numberOf(office) }, {}, press());
  const digits = await digitsOf(laptop);
  soon();
  await rings(office);
  assert.ok('ok' in await office.service.enter(digits, press()));
  await isIn(laptop);
  await online(office, 'Laptop');
});

test('Autark ends on a removed device: its line is closed and its key is free', async (t) => {
  const { laptop, open } = await unanswered(t);
  laptop.service.stop();
  assert.equal(open(), false);
  assert.ok(await free(laptop));
});

test('a removed device lets nobody in while its last word is on the way', async (t) => {
  const { laptop } = await unanswered(t);
  assert.equal(laptop.service.openCode(), undefined);
  assert.deepEqual(await laptop.service.enter('12', press()), { no: 'none' });
});
