// A resting PC is woken over the public relays (relay-wake.ts, sleeper-relays.ts, wake-judge.ts) on played relays with a played clock:
// who may, who may not, a wake played again (also after the helper started anew), an hour that changes, two wakes at once.
// Owns: these assertions only. Never: the relays themselves (test/unit/link/find*.test.ts), the meeting server's half (direct-wake, away-wake).

import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { findKey, hourOf, inboxPlace, pairRoot, topic } from '../../../src/shared/link/find/roots.ts';
import { b64url, exportPrivate, fingerprintOf, generateEd25519, rawPublic, signEd25519 } from '../../../src/runtime/devices/keys.ts';
import { AppFinder } from '../../../src/runtime/devices/finding.ts';
import { RelayWaker, wakeEitherWay, wakeOverRelays, WakeWays } from '../../../src/runtime/devices/relay-wake.ts';
import { DevicesRepo, type DeviceRecord } from '../../../src/runtime/devices/repo.ts';
import { Sleeper } from '../../../src/runtime/devices/sleeper.ts';
import { launchOnce } from '../../../src/runtime/devices/sleeper-life.ts';
import { notAccepted, silent, wakeFileFor, wakeKey } from '../../../src/runtime/devices/wake.ts';
import { WakeJudge } from '../../../src/runtime/devices/wake-judge.ts';
import { parseWakeFile, signWake, wakeable, wakeFpOf, type WakeFile } from '../../../src/runtime/devices/wake-sign.ts';
import { MINUTE, Net, SECOND } from '../link/find-net.ts';
import { silentLog } from './fakes.ts';
import { idOf, linkedPair, settle } from './mesh-nodes.ts';

let net: Net;
afterEach(() => net?.stop());

function device() {
  const pair = generateEd25519();
  const pub = new Uint8Array(rawPublic(pair.publicKey));
  const seed = new Uint8Array(Buffer.from(String(pair.privateKey.export({ format: 'jwk' }).d), 'base64url'));
  return {
    pub, pkcs8: exportPrivate(pair.privateKey), pin: { fp: fingerprintOf(pub), pub: b64url(pub) },
    identity: { publicKey: Buffer.from(pub), sign: (data: Uint8Array) => signEd25519(pair.privateKey, data), pairRoot: async (theirs: Uint8Array) => pairRoot((await findKey(seed)).privateKey, pub, theirs) },
  };
}
type Device = ReturnType<typeof device>;
const nonce = () => b64url(crypto.getRandomValues(new Uint8Array(18)));

/** A PC that rests, with its helper at the relays; `again` starts the helper anew with what it kept on its disk. */
function resting(pins: Device[], rests = () => false, own?: WakeFile) {
  const key = device();
  const file: WakeFile = own ?? parseWakeFile(JSON.stringify({ v: 1, find: true, key: { pub: key.pin.pub, pkcs8: key.pkcs8 }, pins: pins.map((one) => one.pin) }))!;
  const pc: { key: Device; file: WakeFile; disk: string; started: boolean[]; exits: number; sleeper: Sleeper; again(disk?: string): void } = { key, file, disk: '', started: [] as boolean[], exits: 0, sleeper: undefined as unknown as Sleeper, again: (disk = pc.disk) => {
    pc.disk = disk;
    pc.sleeper = new Sleeper({
      file, rests, socket: () => { throw new Error('no server here'); }, find: (own) => net.finder('pc', { own }),
      taken: { read: () => pc.disk, write: (text) => { pc.disk = text; } }, startApp: (restOnly) => pc.started.push(restOnly), exit: () => { pc.exits++; },
    });
    pc.sleeper.start();
  } };
  pc.again();
  return pc;
}
const record = (pc: { key: Device }): DeviceRecord => ({ id: 'dev_pc', name: 'Tower', kind: 'pc', status: 'offline', publicKey: 'x', caps: { wakeKey: pc.key.pin.pub } } as unknown as DeviceRecord);
const waker = (who: Device, name = 'asker') => new RelayWaker(net.finder(name), who.identity);
/** What a wake came to: 'taken' or the details of its error. */
const outcome = async (wake: Promise<void>, ms = 25 * SECOND): Promise<unknown> => {
  const said = wake.then(() => 'taken', (error: unknown) => (error instanceof WorkforceError ? error.details : error));
  await net.time.advance(ms);
  return said;
};
/** Every event the relays pass on from now on. */
function recorded(): { topic: string; event: unknown }[] {
  const events: { topic: string; event: unknown }[] = [];
  for (const relay of net.relays) { const pass = relay.pass.bind(relay); relay.pass = (name, event, only) => { events.push({ topic: name, event }); pass(name, event, only); }; }
  return events;
}

test('a linked device starts a resting PC over the relays, and the helper ends once its answer is out', async () => {
  net = new Net();
  const asker = device();
  const pc = resting([device(), asker]);
  await net.time.advance(10 * SECOND);
  assert.equal(await outcome(waker(asker).send(record(pc), { nonce: nonce() })), 'taken');
  assert.deepEqual([pc.started, pc.exits], [[false], 1]);
});

test('a device that is not in the pins reaches nobody; one in the pins with a wrong signature hears that it was not accepted', async () => {
  net = new Net();
  const [asker, removed] = [device(), device()];
  const pc = resting([asker]);
  await net.time.advance(10 * SECOND);
  assert.deepEqual(await outcome(waker(removed, 'removed').send(record(pc), { nonce: nonce() })), { deviceId: 'dev_pc', silent: true });
  const forger = { ...asker, identity: { ...asker.identity, sign: removed.identity.sign } };
  assert.deepEqual(await outcome(waker(forger).send(record(pc), { nonce: nonce() })), { deviceId: 'dev_pc', answered: true });
  assert.deepEqual([pc.started, pc.exits], [[], 0]);
});

test('a wake a PC sends by itself starts only a company that rests, and the helper listens on', async () => {
  net = new Net();
  const asker = device();
  let rests = false;
  const pc = resting([asker], () => rests);
  const by = waker(asker);
  await net.time.advance(10 * SECOND);
  assert.deepEqual(await outcome(by.send(record(pc), { nonce: nonce(), auto: true })), { deviceId: 'dev_pc', closed: true, answered: true });
  assert.deepEqual(pc.started, []);
  rests = true;
  assert.equal(await outcome(by.send(record(pc), { nonce: nonce(), auto: true })), 'taken');
  assert.deepEqual([pc.started, pc.exits], [[true], 0]);
  assert.equal(await outcome(by.send(record(pc), { nonce: nonce() })), 'taken', 'and a person starts it afterwards');
  assert.deepEqual([pc.started, pc.exits], [[true, false], 1]);
});

test('a recorded wake starts nothing when it is played again, also to a helper that started anew', async () => {
  net = new Net();
  const asker = device();
  const pc = resting([asker], () => true);
  await net.time.advance(10 * SECOND);
  const events = recorded();
  assert.equal(await outcome(waker(asker).send(record(pc), { nonce: nonce(), auto: true }), 5 * SECOND), 'taken');
  assert.equal(pc.started.length, 1);
  const replay = async () => { for (const { topic: name, event } of [...events]) for (const relay of net.relays) relay.pass(name, event); await net.time.advance(5 * SECOND); };
  await replay();
  assert.equal(pc.started.length, 1, 'to the same helper');
  const kept = pc.disk;
  pc.sleeper.end();
  pc.again(kept);
  await net.time.advance(10 * SECOND);
  await replay();
  assert.equal(pc.started.length, 1, 'to the next helper, which read what the last one took');
  pc.sleeper.end();
  pc.again('');
  await net.time.advance(10 * SECOND);
  await replay();
  assert.equal(pc.started.length, 2, 'without that file it would start: the file is what stops it');
});

test('a PC that rests over a change of the hour is still found', async () => {
  net = new Net();
  const asker = device();
  const pc = resting([asker]);
  await net.time.advance(3 * 60 * MINUTE);
  assert.equal(await outcome(waker(asker).send(record(pc), { nonce: nonce() })), 'taken');
  assert.deepEqual(pc.started, [false]);
});

test('two devices that wake at once start one app and both hear yes', async () => {
  net = new Net();
  const [one, other] = [device(), device()];
  const pc = resting([one, other]);
  let apps = 0;
  const once = launchOnce(() => false, () => { apps++; });
  pc.started.push = (restOnly: boolean) => { once(restOnly); return 0; };
  await net.time.advance(10 * SECOND);
  const both = Promise.all([waker(one, 'one').send(record(pc), { nonce: nonce() }), waker(other, 'other').send(record(pc), { nonce: nonce() })]).then(() => {});
  assert.equal(await outcome(both), 'taken');
  assert.deepEqual([apps, pc.exits], [1, 1]);
});

test('a wake that is sent while the app still ends reaches the helper that starts after it', async () => {
  net = new Net();
  const asker = device();
  const pc = resting([asker]);
  pc.sleeper.end();
  const wake = waker(asker).send(record(pc), { nonce: nonce() });
  await net.time.advance(5 * SECOND);
  pc.again();
  assert.equal(await outcome(wake), 'taken');
  assert.deepEqual(pc.started, [false]);
});

test('a person who presses Start is not answered with the no of a wake this PC sent by itself', async () => {
  net = new Net();
  const asker = device();
  const pc = resting([asker]);
  const by = waker(asker);
  await net.time.advance(10 * SECOND);
  const auto = by.send(record(pc), { nonce: nonce(), auto: true }).catch(() => undefined);
  assert.equal(await outcome(by.send(record(pc), { nonce: nonce() })), 'taken');
  await auto;
  assert.deepEqual(pc.started, [false]);
});

test('one wake that comes both ways starts one app and gets one answer', () => {
  const [asker, key] = [device(), device()];
  const judge = new WakeJudge({ wakeFp: wakeFpOf(key.pin.pub), pins: [asker.pin], rests: () => false });
  const [now, same] = [Date.now(), nonce()];
  const wake = (box: string) => signWake(asker.identity.sign, wakeFpOf(key.pin.pub), box, now, same);
  assert.deepEqual(judge.judge(wake('server'), asker.pin.fp, 'server', now), { answer: 'ok', start: { restOnly: false } });
  assert.deepEqual(judge.judge(wake('relays'), asker.pin.fp, 'relays', now), { answer: 'ok' });
  assert.deepEqual(judge.judge(wake('server'), asker.pin.fp, 'relays', now), { answer: 'refused' }, 'signed for the other way');
});

test('both ways are asked at once: a yes or a closed company counts at once, a refusal waits for the other way', async () => {
  const pc = { id: 'dev_pc', name: 'Tower' } as DeviceRecord;
  const never = () => new Promise<void>(() => {});
  let stopped = false;
  await wakeEitherWay([async () => {}, (_nonce, signal) => { signal.addEventListener('abort', () => { stopped = true; }); return never(); }]);
  assert.equal(stopped, true, 'the other way ends');
  await wakeEitherWay([async () => { throw notAccepted(pc); }, async () => {}]);
  await assert.rejects(wakeEitherWay([async () => { throw silent(pc); }, async () => { throw notAccepted(pc); }]), /did not accept/);
  await assert.rejects(wakeEitherWay([async () => { throw new Error('no server'); }, async () => { throw silent(pc); }]), /does not answer/);
});

test('without the meeting server the relays carry a wake alone', async () => {
  net = new Net();
  const asker = device();
  const pc = resting([asker]);
  const ways = new WakeWays({ identity: asker.identity, clock: { now: () => net.time.at } });
  assert.equal(ways.ready(), false);
  ways.relays = waker(asker);
  await net.time.advance(10 * SECOND);
  assert.equal(ways.ready(), true);
  assert.equal(await outcome(ways.send(record(pc), false)), 'taken');
  assert.deepEqual(pc.started, [false]);
});

test('the app: while its Finder is open, the mesh wakes a resting PC over the relays with no meeting server; off again, it cannot', async () => {
  net = new Net();
  const { a, b } = await linkedPair();
  a.mesh.start(); // Laptop tells its wake key
  await settle();
  const pc = resting([], () => true, wakeFileFor({ relay: undefined, find: true, key: wakeKey(a.db), devices: new DevicesRepo(a.db).list() })!);
  (await b.mesh.connect(idOf(a))).channel.close();
  await settle();
  const on = { is: false };
  const finding = new AppFinder({ on: () => on.is, open: () => net.finder('tower'), log: silentLog });
  const off = wakeOverRelays(finding, b.identity, b.mesh);
  assert.equal(b.mesh.restWakeReady(), false);
  on.is = true;
  finding.look();
  await net.time.advance(10 * SECOND);
  assert.equal(b.mesh.restWakeReady(), true);
  const wake = b.mesh.startResting(idOf(a));
  await net.time.advance(25 * SECOND);
  assert.equal(await wake, 'taken');
  assert.deepEqual(pc.started, [true]);
  on.is = false;
  finding.look();
  assert.equal(b.mesh.restWakeReady(), false);
  on.is = true;
  finding.look();
  off();
  assert.equal(b.mesh.restWakeReady(), false, 'nor once the app stops');
});

test('the helper\'s file: the relays alone are enough to be woken, and an older file keeps its server', async () => {
  const key = device();
  const file = wakeFileFor({ relay: undefined, find: true, key: { pub: key.pin.pub, pkcs8: key.pkcs8 }, devices: [] });
  assert.equal(wakeable(file), false, 'without a device of mine nobody could');
  const pinned = parseWakeFile(JSON.stringify({ ...file, pins: [device().pin] }))!;
  assert.deepEqual([pinned.find, wakeable(pinned)], [true, true]);
  assert.equal(wakeable(parseWakeFile(JSON.stringify({ ...pinned, find: 'yes' }))!), false);
  const [root, place] = [await key.identity.pairRoot(key.pub), await inboxPlace(key.pub)];
  assert.notEqual(await topic(root, hourOf(0)), Buffer.from(place).toString('hex'));
});
