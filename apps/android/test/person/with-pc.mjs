// The real check of My ID on Android: this phone's own code (PersonWithPc.java, on the JDK) and the PC's own code (apps/desktop's
// MyIdService with its line, its near network and its handshake) talk with each other through the real meeting server's code
// (services/remote-relay), each in an empty place of its own. How the joining will let a device in stands here step by step, on both
// sides with the code of the side itself; everything else goes over the lines.
//
// usage: node apps/android/test/person/with-pc.mjs <java> <classpath> [<repo>]
//   <classpath>: the compiled app classes and tests (test.ps1 leaves them in app/build/host-tests) with BouncyCastle.
//   <repo>: another checkout whose PC code is to talk; without it this one.
//   apps/desktop needs its node_modules (ws). Exit 0: every talk went as it must.
// Owns: these talks. Never: a real server, a real network (all on 127.0.0.x), or a key, a number or a list in what it prints.

import assert from 'node:assert/strict';
import { createHmac, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { createSocket } from 'node:dgram';
import path from 'node:path';
import { after, test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { DESK, desktop, freePort, lines, names, near, NOBODY, online, PHONE, phone, root, sees, SHELF } from './with-pc-lib.mjs';

const { home, comesIn, press, until } = await desktop('test/unit/person/homes.ts');
const { meetingServer, stranger } = await desktop('test/unit/person/meeting-server.ts');
const { sent } = await desktop('test/unit/person/pcs.ts');
const { Notes } = await desktop('src/runtime/person/notes.ts');
const { connectSecure, wrapWs } = await desktop('src/runtime/devices/channel.ts');
const { fingerprintOf, fromB64url } = await desktop('src/runtime/devices/keys.ts');
const { isPersonNumber, longOf, personNumberOf } = await desktop('src/shared/person/index.ts');
const { WebSocket } = await import(pathToFileURL(path.join(root, 'apps/desktop/node_modules/ws/wrapper.mjs')).href);

const keys = (answer) => answer.devices.map(({ key }) => key).sort();
/** Whether the removed device with this key has said that it heard, as a PC keeps it. */
const heardBy = (one, key) => new Notes(one.pc.store.notes).read().told[key] !== undefined;

/** `pc` comes in through the phone: what the joining will do, the services rest meanwhile. */
async function comesInByPhone(pc, mobile, again) {
  pc.stop();
  await mobile.ask('end');
  await pc.pc.speak({ anew: true });
  await mobile.ask('speak');
  const key = await pc.pc.speaker.newKey(), join = randomBytes(16).toString('base64url');
  const { root: mine, me } = await mobile.look();
  const word = pc.pc.speaker.joinBy({ root: mine, by: me, join });
  assert.equal(typeof word, 'object', 'the PC signs its word');
  const { list } = await mobile.ask('in', { key, join, sig: word.sig });
  assert.ok(list, 'the phone takes the PC\'s word and lets it in');
  assert.equal(await pc.pc.speaker.joined(list, []), 'in', 'the PC takes the phone\'s list');
  pc.pc.speaker.release();
  await mobile.ask('release');
  await again();
  await pc.restart();
}

/** The phone comes in through `pc`. */
async function phoneComesIn(mobile, pc, again) {
  pc.stop();
  await pc.pc.speak();
  await mobile.ask('speak');
  const { key } = await mobile.ask('key');
  const join = randomBytes(16).toString('base64url');
  const { root: theirs, me } = pc.pc.store.look();
  const { sig } = await mobile.ask('word', { root: theirs, by: me, join });
  assert.ok(sig, 'the phone signs its word');
  assert.equal(typeof pc.pc.speaker.letIn({ key, join, sig }), 'object', 'the PC takes the phone\'s word and lets it in');
  const given = pc.pc.speaker.give(key);
  assert.equal((await mobile.ask('joined', { list: sent(given.list) })).is, 'IN', 'the phone takes the PC\'s list');
  pc.pc.speaker.release();
  await mobile.ask('release');
  await pc.restart();
  await again();
}

/** Somebody with a key of their own at the phone's door, with the PC's own handshake: what the phone does, and every message that came once the line was sealed. */
async function atTheDoor(phonePort, phoneFp) {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const self = { deviceId: 'my-id', publicKey: publicKey.export({ type: 'spki', format: 'der' }).subarray(-32), sign: (data) => sign(null, data, privateKey) };
  const socket = new WebSocket(`ws://${PHONE}:${phonePort}/`, { perMessageDeflate: false });
  const closed = new Promise((done) => { socket.once('close', done); });
  const all = [];
  socket.on('message', (data) => { all.push(String(data)); });
  await new Promise((done, fail) => { socket.once('open', done); socket.once('error', fail); });
  const heard = [];
  await connectSecure(wrapWs(socket), self, phoneFp).then((channel) => channel.onMessage?.((message) => heard.push(message)), () => {});
  return { code: await closed, all, heard };
}

/** Asks the phone in the own network, as the device with this key's name would who knows the My ID: the doors named in the answers that came within a second. */
async function answersTo(t, port, long, fp) {
  const socket = createSocket('udp4');
  t.after(() => socket.close());
  const doors = [];
  socket.on('message', (message) => { doors.push(JSON.parse(String(message)).p); });
  await new Promise((done) => { socket.bind(0, SHELF, done); });
  const n = randomBytes(16).toString('base64url'), p = socket.address().port;
  const m = createHmac('sha256', long).update(`wf-my-id-near-v1|q|${n}|${p}|${fp}`).digest('base64url');
  socket.send(JSON.stringify({ v: 1, t: 'q', n, p, m }), port, PHONE);
  await new Promise((done) => { setTimeout(done, 1_000); });
  return doors;
}

test('the phone is the first device: a number, two PCs, lists, one removed, a stranger, then the phone itself is removed', { timeout: 180_000 }, async (t) => {
  const at = await meetingServer(t);
  const port = await freePort();
  const mobile = phone(t, port);

  await mobile.start(at.url);
  assert.equal((await mobile.get()).is, 'ask', 'a phone never says by itself that it is the first device');
  assert.equal(at.records.size, 0);
  assert.equal((await mobile.ask('first')).is, 'in');
  const number = await until('the phone has its number', async () => (await mobile.get()).number, 15_000);
  const { root: mine, me } = await mobile.look();
  const long = await longOf(mine), fp = fingerprintOf(fromB64url(me));
  assert.ok(isPersonNumber(number));
  assert.equal(number, await personNumberOf(long), 'both sides make the same number of the same My ID');
  assert.deepEqual(at.records.get(number), { long, state: 'set up' }, 'the server holds it');

  // The first PC, over the meeting server alone.
  const desk = await home(t, 'Desk', at);
  await comesInByPhone(desk, mobile, () => mobile.start(at.url));
  for (const [who, one] of [['the phone', mobile], ['the PC', desk]]) { await sees(who, one, 'Desk,Pocket'); await online(who, one, 1); }
  assert.equal((await until('the PC shows the number', async () => (await desk.get()).number)), number);
  assert.deepEqual((await desk.get()).devices.map(({ name, kind }) => `${name} ${kind}`).sort(), ['Desk pc', 'Pocket phone']);
  assert.deepEqual((await mobile.get()).devices.map(({ name, kind }) => `${name} ${kind}`).sort(), ['Desk pc', 'Pocket phone']);

  // A second PC comes in through the first: the phone hears it over its line.
  const shelf = await home(t, 'Shelf', at);
  await comesIn(shelf, desk);
  for (const [who, one] of [['the phone', mobile], ['Desk', desk], ['Shelf', shelf]]) { await sees(who, one, 'Desk,Pocket,Shelf'); await online(who, one, 2); }
  const all = keys(await mobile.get());
  assert.deepEqual(keys(await desk.get()), all, 'the lists agree');
  assert.deepEqual(keys(await shelf.get()), all, 'the lists agree');

  // The phone removes it: it hears that and says so, and nobody is shown as not knowing.
  const gone = shelf.pc.me;
  assert.deepEqual(await mobile.ask('remove', { key: gone, mine: [], asked: [] }), { ok: true });
  await until('the removed PC hears it', async () => (await shelf.get()).is === 'out');
  assert.equal((await shelf.get()).outBy, 'Pocket');
  await until('the phone knows that it heard', async () => (await mobile.look()).told.includes(gone));
  for (const [who, one] of [['the phone', mobile], ['Desk', desk]]) await sees(who, one, 'Desk,Pocket');
  await until('Desk is known to know', async () => (await mobile.get()).devices.every(({ behind }) => !behind));
  await until('the other way round too', async () => (await desk.get()).devices.every(({ behind }) => !behind));

  // A stranger who knows the number, the My ID and the phone's key.
  const other = await stranger(t, at.url);
  assert.equal((await other.ask({ t: 'open', to: fp, e: 'x', es: 'y' })).t, 'error', 'no way to the phone at the server');
  const had = JSON.stringify(sent((await mobile.get()).devices.map(({ key, name }) => [key, name])));
  assert.deepEqual(await answersTo(t, port, long, fingerprintOf(randomBytes(32))), [], 'no answer in the own network to a key it does not know');
  const doors = await answersTo(t, port, long, fingerprintOf(fromB64url(desk.pc.me)));
  assert.equal(doors.length, 1, 'and it does hear there: a device it knows gets one');
  const came = await atTheDoor(doors[0], fp);
  assert.equal(came.code, 4003);
  assert.deepEqual(came.heard, []);
  for (const message of came.all) for (const word of [number, long, mine, desk.pc.me, 'Desk', 'Pocket']) assert.ok(!message.includes(word), 'the phone told a stranger something');
  assert.equal(JSON.stringify((await mobile.get()).devices.map(({ key, name }) => [key, name])), had);
  assert.equal(await lines(mobile), 1, 'the line to the PC stands');

  // The internet goes, both start again: they find each other in the own network alone.
  await at.close();
  await mobile.ask('end');
  await desk.restart({ ...near(DESK, port), relay: { url: NOBODY, random: () => 0 } });
  await mobile.start(NOBODY);
  await online('the phone, in the own network', mobile, 1);
  await online('the PC, in the own network', desk, 1);

  // The PC removes the phone, there: the phone says that it heard before it goes.
  assert.deepEqual(await desk.service.remove({ key: me, asked: [], mine: [] }, press()), { ok: true });
  await until('the phone hears that it is out', async () => (await mobile.get()).is === 'out');
  const out = await mobile.get();
  assert.equal(out.outBy, 'Desk');
  assert.equal(out.number, undefined);
  assert.deepEqual(out.devices, []);
  await until('the PC knows that the phone heard', async () => heardBy(desk, me));
  await sees('Desk', desk, 'Desk');
  for (const { lines: log } of [desk, shelf]) for (const line of log) assert.ok(![number, me, long].some((word) => line.includes(word)), 'a number or key in the PC\'s log');
});

test('the PC is the first device: the phone comes in, starts again, and leaves for a My ID of its own', { timeout: 120_000 }, async (t) => {
  const at = await meetingServer(t);
  const port = await freePort();
  const mobile = phone(t, port);
  const desk = await home(t, 'Desk', at);
  await desk.service.start();
  const number = await until('the PC has its number', async () => (await desk.get()).number);
  await phoneComesIn(mobile, desk, () => mobile.start(at.url));
  for (const [who, one] of [['the phone', mobile], ['the PC', desk]]) { await sees(who, one, 'Desk,Pocket'); await online(who, one, 1); }
  assert.equal(await until('the phone has the same number', async () => (await mobile.get()).number, 15_000), number);
  assert.equal(at.records.size, 1);

  const { me } = await mobile.look();
  await mobile.ask('end');
  await until('the PC notices', async () => await lines(desk) === 0, 15_000);
  await mobile.start(at.url);
  await online('the phone, after its start', mobile, 1);
  assert.equal((await mobile.look()).me, me, 'the same key');

  await mobile.ask('first', { instead: true });
  await until('the PC hears that the phone left', async () => (await desk.get()).devices.some(({ key, left }) => key === me && left !== undefined));
  const own = await until('the phone has a number of its own', async () => (await mobile.get()).number, 15_000);
  assert.notEqual(own, number);
  assert.equal(names(await mobile.get()), 'Pocket');
  assert.notEqual((await mobile.look()).me, me, 'a new key');
  await sees('the PC', desk, 'Desk');
  assert.deepEqual([...at.records.keys()].sort(), [number, own].sort());
});

after(() => { setTimeout(() => process.exit(), 1_000).unref(); });
