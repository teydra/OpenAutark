// The door of a phone (http/door.ts, 24.12.2026): one random port for seconds, for the key that asked and nobody else.
// Real sockets on 127.0.0.1, the real phone bridge and pinned handshake, the phone's real list of networks with its app
// played by the test. Every test ends with `awake` given back, whatever happened in it (`runtime` below checks it).

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { DeviceIdentity } from '../../../src/runtime/devices/identity.ts';
import { connectSecure, wrapWs, type SecureChannel, type SocketLike } from '../../../src/runtime/devices/channel.ts';
import { b64url } from '../../../src/runtime/devices/keys.ts';
import { createPhoneNets, type PhoneNet, type PhoneNets } from '../../../src/runtime/devices/phone-nets.ts';
import { PhoneBridge } from '../../../src/runtime/devices/rendezvous/phone.ts';
import type { DeviceRecord } from '../../../src/runtime/devices/repo.ts';
import { ADDRESS_SOCKETS, DOOR_ASKERS, DOOR_ASKS, DOOR_MS, DOOR_SOCKETS, DOOR_TRIES, Door } from '../../../src/runtime/http/door.ts';
import { systemClock } from '../../../src/runtime/system/clock.ts';
import { fakeHost, memoryDb, silentLog } from '../devices/fakes.ts';
import { until } from '../phones/rig.ts';
import { openSocket } from './fixture.ts';

const identity = (name: string) => DeviceIdentity.load({ db: memoryDb(), host: fakeHost(), clock: systemClock, name });
const WIFI: PhoneNet = { name: 'wlan0', kind: 'wifi', addresses: ['127.0.0.1/8'], gateway: '127.0.0.254' };
const OURS = ['127.0.0.0/8'];
const NOTHING = { addresses: [] };

/** The runtime inside phone A with its door, and the phones of its company that may ask. */
async function runtime(t: TestContext, options: { list?: PhoneNet[]; openMs?: number; pc?: boolean; silentApp?: boolean } = {}) {
  const own = await identity('Phone A');
  const accepted = new Map<string, DeviceRecord>();
  const linked: string[] = [];
  const bridge = new PhoneBridge({
    identity: own, log: silentLog, phone: (fingerprint) => accepted.get(fingerprint),
    links: { add: (channel: SecureChannel, id: string) => { linked.push(id); channel.onMessage((message) => { void channel.send({ heard: message }); }); return true; } } as never,
  });
  const app = { list: options.list ?? [WIFI], asked: 0 };
  const nets = createPhoneNets(() => { app.asked++; if (!options.silentApp) queueMicrotask(() => nets.take(app.list)); });
  let held = 0;
  const pairing = { wellKnown: () => ({ app: 'workforce', protocol: 1, deviceId: own.deviceId, name: 'Phone A', fingerprint: own.fingerprint }), handle: async () => ({ ok: true }) };
  const door = new Door({
    phones: bridge, pairing, log: () => silentLog, nets: () => (options.pc ? undefined : nets as PhoneNets), ...(options.openMs ? { openMs: options.openMs } : {}),
    keepAwake: () => { held++; let mine = true; return () => { if (mine) held--; mine = false; }; },
  });
  t.after(async () => {
    await door.stop();
    bridge.closeAll();
    await until(() => held === 0, 'awake to be given back');
  });
  const phone = async (name: string) => {
    const handset = await identity(name);
    const id = `dev_${name.toLowerCase().padEnd(16, '0')}`, key = b64url(handset.publicKey);
    accepted.set(handset.fingerprint, { id, name, kind: 'phone', role: 'client', fingerprint: handset.fingerprint, publicKey: key, addresses: [], caps: {}, status: 'online', self: false } as never);
    return { id, key, handset, ask: (wanted = OURS) => door.open(key, wanted), dial: (address: string, wrap = (socket: SocketLike) => socket) => dial(address, handset, own.fingerprint, wrap) };
  };
  return { door, nets, app, linked, phone, take: (list: PhoneNet[]) => { app.list = list; nets.take(list); }, held: () => held };
}

async function dial(address: string, handset: DeviceIdentity, expects: string, wrap: (socket: SocketLike) => SocketLike): Promise<SecureChannel> {
  return connectSecure(wrap(wrapWs(await openSocket(`${address.replace('http', 'ws')}/peer/phone`))), handset, expects);
}

/** The channel carries messages both ways. Whoever dialled has it a moment before this runtime links it: a test that needs the
 * link asks here first. */
async function answers(channel: SecureChannel): Promise<void> {
  const heard = new Promise((resolve) => channel.onMessage(resolve));
  await channel.send({ says: 'hello' });
  assert.deepEqual(await Promise.race([heard, delay(2_000, 'silence')]), { heard: { says: 'hello' } });
}

const portOf = (address: string): number => Number(new URL(address).port);
const listens = (address: string): Promise<boolean> => new Promise((resolve) => {
  const socket = net.connect(portOf(address), '127.0.0.1', () => { socket.destroy(); resolve(true); });
  socket.on('error', () => resolve(false));
});

/** A connection that says `words` (or nothing) and never answers: the first line it hears, and when it is cut. `from`: another
 * of this computer's own 127.x addresses, as a second device in the network would have. */
function stranger(t: TestContext, address: string, words?: string, from = '127.0.0.1'): { said: Promise<string>; cut: Promise<true>; gone: () => boolean } {
  const socket = net.connect({ port: portOf(address), host: '127.0.0.1', localAddress: from }, () => { if (words) socket.write(words); });
  let gone = false;
  t.after(() => { socket.destroy(); });
  socket.on('error', () => undefined);
  const cut = new Promise<true>((resolve) => socket.once('close', () => { gone = true; resolve(true); }));
  const said = new Promise<string>((resolve) => { socket.once('data', (data: Buffer) => resolve(data.toString('latin1').split('\r\n')[0]!)); void cut.then(() => resolve('')); });
  return { said, cut, gone: () => gone };
}
const upgrade = (path: string): string => `GET ${path} HTTP/1.1\r\nHost: 127.0.0.1\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n`;
const soon = <T>(promise: Promise<T>, ms = 1_500): Promise<T | 'nothing'> => Promise.race([promise, delay(ms, 'nothing' as const)]);

test('the phone that asked dials, the port closes at once and the link lives on', async (t) => {
  const a = await runtime(t), b = await a.phone('B');
  const { addresses, forMs } = await b.ask();
  assert.equal(addresses.length, 1);
  assert.match(addresses[0]!, /^http:\/\/127\.0\.0\.1:\d+$/);
  assert.ok(forMs! > DOOR_MS - 2_000 && forMs! <= DOOR_MS, `open for ${forMs} ms`);
  assert.equal(a.held(), 1, 'the processor stays on while the port is open');
  const channel = await b.dial(addresses[0]!);
  await answers(channel);
  await until(() => a.held() === 0, 'awake to be given back after the last handshake');
  assert.equal(await listens(addresses[0]!), false, 'the port is closed long before its time');
  await answers(channel);
  assert.deepEqual(a.linked, [b.id]);
});

test('another accepted phone of the company is refused in the handshake and never linked', async (t) => {
  const a = await runtime(t), b = await a.phone('B'), c = await a.phone('C');
  const { addresses } = await b.ask();
  let heard = 0;
  await assert.rejects(c.dial(addresses[0]!, (socket) => ({ ...socket, onMessage: (listener) => socket.onMessage((data, isText) => { heard++; listener(data, isText); }) })));
  assert.equal(heard, 0, 'refused at its hello: it does not even hear who answers');
  assert.deepEqual(a.linked, [], 'its channel never reached the links');
  await answers(await b.dial(addresses[0]!));
  assert.deepEqual(a.linked, [b.id]);
});

test('whoever scans the port finds nothing: every path but the phone upgrade answers 404', async (t) => {
  const a = await runtime(t), b = await a.phone('B');
  const [address] = (await b.ask()).addresses;
  for (const [method, path] of [['GET', '/'], ['GET', '/.well-known/workforce'], ['POST', '/peer/pair'], ['GET', '/peer'], ['GET', '/peer/phone'], ['GET', '/api/health']] as const) {
    const response = await fetch(`${address}${path}`, { method, ...(method === 'POST' ? { body: '{}' } : {}) });
    assert.equal(response.status, 404, `${method} ${path}`);
    assert.doesNotMatch(await response.text(), /workforce|Phone A/, 'it does not say what it is');
  }
  assert.match(String(await soon(stranger(t, address!, upgrade('/peer')).said)), / 404 /, 'no PC gets in here either');
  assert.match(String(await soon(stranger(t, address!, upgrade('/peer/phone')).said)), / 101 /);
});

test('asking again gives the same door until the same moment', async (t) => {
  const a = await runtime(t, { openMs: 900 }), b = await a.phone('B');
  const first = await b.ask();
  await delay(400);
  const again = await b.ask();
  assert.deepEqual(again.addresses, first.addresses);
  assert.ok(again.forMs! <= 520, `the time runs on: ${again.forMs} ms left`);
  await delay(again.forMs! + 60);
  assert.equal(await listens(first.addresses[0]!), false, 'the second question did not renew it');
  await until(() => a.held() === 0, 'awake to be given back');
});

test('a key gets three doors without a link, then none until this phone has other networks', async (t) => {
  const a = await runtime(t, { openMs: 40 }), b = await a.phone('B'), c = await a.phone('C');
  const round = async () => { const { addresses } = await b.ask(); await until(() => a.held() === 0, 'the door to close'); return addresses.length; };
  for (let i = 0; i < DOOR_TRIES; i++) assert.equal(await round(), 1);
  assert.equal(await round(), 0, 'the fourth stays shut');
  assert.equal((await c.ask()).addresses.length, 1, 'another phone is not held up by it');
  await until(() => a.held() === 0, 'the door to close');
  a.take([WIFI, { name: 'rmnet0', kind: 'cellular', addresses: ['10.1.2.3/30'] }]);
  assert.equal(await round(), 0, 'mobile data coming up is no other network to open in');
  a.take([WIFI, { name: 'ap0', kind: 'hotspot', addresses: ['192.0.2.1/24'] }]);
  for (let i = 0; i < DOOR_TRIES; i++) assert.equal(await round(), 1);
  assert.equal(await round(), 0);
  a.take([{ ...WIFI, gateway: '127.0.0.253' }, { name: 'ap0', kind: 'hotspot', addresses: ['192.0.2.1/24'] }]);
  assert.equal(await round(), 1, 'another Wi-Fi that gave this phone the same address');
});

test('a link takes the doors before it off the count', async (t) => {
  const a = await runtime(t, { openMs: 300 }), b = await a.phone('B');
  for (let i = 0; i < DOOR_TRIES + 2; i++) {
    const { addresses } = await b.ask();
    assert.equal(addresses.length, 1, `door ${i + 1}`);
    const channel = await b.dial(addresses[0]!);
    await answers(channel);
    channel.close();
    await until(() => a.held() === 0, 'the door to close');
  }
});

test('a phone that asks in a loop costs a few looks at the networks a minute', async (t) => {
  const a = await runtime(t), b = await a.phone('B');
  for (let i = 0; i < 40; i++) assert.deepEqual(await b.ask(['10.9.8.0/24']), NOTHING);
  assert.equal(a.app.asked, DOOR_ASKS);
  assert.equal(a.held(), 0);
});

test('a PC opens no door', async (t) => {
  const a = await runtime(t, { pc: true }), b = await a.phone('B');
  assert.deepEqual(await b.ask(), NOTHING);
});

test('without a common network, or with one no door belongs in, the answer is empty', async (t) => {
  const a = await runtime(t), b = await a.phone('B');
  assert.deepEqual(await b.ask(['192.168.1.0/24']), NOTHING);
  assert.deepEqual(await b.ask(['0.0.0.0/0', '126.0.0.0/7', '::/0', '::1/128']), NOTHING, 'a net that names every address, or half the world, is none');
  assert.deepEqual(await b.ask([]), NOTHING);
  for (const kind of ['cellular', 'vpn', 'other'] as const) {
    a.app.list = [{ ...WIFI, kind }];
    assert.deepEqual(await b.ask(), NOTHING, kind);
  }
  assert.equal(a.held(), 0);
  for (const kind of ['ethernet', 'hotspot'] as const) {
    a.app.list = [{ ...WIFI, kind }];
    assert.equal((await b.ask()).addresses.length, 1, kind);
  }
});

test('the door closes when its address is gone, and stays when another one comes', async (t) => {
  const a = await runtime(t), b = await a.phone('B');
  const [address] = (await b.ask()).addresses;
  a.take([WIFI, { name: 'ap0', kind: 'hotspot', addresses: ['192.0.2.1/24'] }]);
  assert.equal(await listens(address!), true, 'a new hotspot does not close it');
  a.take([{ name: 'ap0', kind: 'hotspot', addresses: ['192.0.2.1/24'] }]);
  await until(() => a.held() === 0, 'the door to close');
  assert.equal(await listens(address!), false);
});

test('two phones ask: the door stands until both are linked, and it is full at four', async (t) => {
  const a = await runtime(t), b = await a.phone('B'), c = await a.phone('C');
  const [first, second] = await Promise.all([b.ask(), c.ask()]);
  assert.deepEqual(first.addresses, second.addresses, 'one port for both');
  await answers(await b.dial(first.addresses[0]!));
  assert.equal(a.held(), 1, 'still open for the other one');
  await assert.rejects(b.dial(first.addresses[0]!), 'whoever is linked is done here');
  for (let i = 1; i < DOOR_ASKERS; i++) assert.equal((await (await a.phone(`D${i}`)).ask()).addresses.length, 1);
  assert.deepEqual(await (await a.phone('E')).ask(), NOTHING);
  await answers(await c.dial(second.addresses[0]!));
});

test('a handshake half done when the time is over ends, and only then awake is given back', async (t) => {
  const a = await runtime(t, { openMs: 250 }), b = await a.phone('B');
  const [address] = (await b.ask()).addresses;
  const half = stranger(t, address!, upgrade('/peer/phone'));
  assert.match(String(await soon(half.said)), / 101 /);
  await until(() => a.held() === 0, 'awake to be given back');
  assert.equal(await soon(half.cut, 200), true, 'the socket is gone too, although it answered no close frame');
  assert.equal(await listens(address!), false);
});

test('a phone whose own time is over gets in no more, although the door still stands for another', async (t) => {
  const a = await runtime(t, { openMs: 600 }), b = await a.phone('B'), c = await a.phone('C');
  const [address] = (await b.ask()).addresses;
  await delay(350);
  assert.equal((await c.ask()).addresses[0], address);
  let sent = 0; // its hello is in time, its proof is not
  const slow = (socket: SocketLike): SocketLike => ({ ...socket, send: (data) => { if (sent++) setTimeout(() => socket.send(data), 400); else socket.send(data); } });
  const late = await b.dial(address!, slow).then((channel) => soon(new Promise<string>((resolve) => { channel.onClose(() => resolve('closed')); })), () => 'refused');
  assert.ok(late === 'closed' || late === 'refused', 'its channel stands');
  assert.deepEqual(a.linked, [], 'it was never linked');
});

test('silent connections: four of an address have a seat, and closing the door ends them', async (t) => {
  const a = await runtime(t, { openMs: 700 }), b = await a.phone('B');
  const [address] = (await b.ask()).addresses;
  const silent = [];
  for (let i = 0; i < ADDRESS_SOCKETS; i++) { silent.push(stranger(t, address!)); await delay(20); }
  const more = stranger(t, address!);
  assert.equal(await soon(more.cut, 400), true, 'the fifth is cut before it said anything');
  assert.deepEqual(silent.map((each) => each.gone()), Array(ADDRESS_SOCKETS).fill(false));
  assert.equal(await soon(Promise.all(silent.map((each) => each.cut)).then(() => true)), true, 'and with the door all of them are gone');
  await until(() => a.held() === 0, 'awake to be given back');
});

test('eight connections for the whole door, whatever addresses they come from', { skip: process.platform === 'darwin' && 'a Mac has only 127.0.0.1' }, async (t) => {
  const a = await runtime(t, { openMs: 2_000 }), b = await a.phone('B');
  const [address] = (await b.ask()).addresses;
  const seated = [];
  for (let i = 0; i < DOOR_SOCKETS; i++) { seated.push(stranger(t, address!, undefined, i < ADDRESS_SOCKETS ? '127.0.0.2' : '127.0.0.3')); await delay(20); }
  const ninth = stranger(t, address!, undefined, '127.0.0.4');
  assert.equal(await soon(ninth.cut, 500), true, 'a third address gets no seat any more');
  assert.deepEqual(seated.map((each) => each.gone()), Array(DOOR_SOCKETS).fill(false));
});

test('asking again for a network where nothing can listen leaves the door that stands for this phone', async (t) => {
  const hotspot: PhoneNet = { name: 'ap0', kind: 'hotspot', addresses: ['192.0.2.1/24'] };
  const a = await runtime(t, { list: [WIFI, hotspot], openMs: 3_000 }), b = await a.phone('B');
  const first = await b.ask();
  assert.equal(first.addresses.length, 1);
  assert.deepEqual(await b.ask(['192.0.2.0/24']), NOTHING);
  assert.equal(await listens(first.addresses[0]!), true, 'its time is not over and nobody is linked');
  assert.deepEqual((await b.ask()).addresses, first.addresses);
});

test('an address nothing can listen on is left out; without any the answer is empty', async (t) => {
  const elsewhere: PhoneNet = { name: 'ap0', kind: 'hotspot', addresses: ['192.0.2.1/24'] };
  const a = await runtime(t, { list: [elsewhere] }), b = await a.phone('B');
  assert.deepEqual(await b.ask(['192.0.2.0/24']), NOTHING);
  await until(() => a.held() === 0, 'awake to be given back');
  a.app.list = [elsewhere, WIFI];
  const { addresses } = await b.ask(['192.0.2.0/24', ...OURS]);
  assert.equal(addresses.length, 1);
  assert.match(addresses[0]!, /127\.0\.0\.1/);
});

test('a door that closes while its phone asks for more leaves nothing open', async (t) => {
  const hotspot: PhoneNet = { name: 'ap0', kind: 'hotspot', addresses: ['192.0.2.1/24'] };
  const a = await runtime(t, { list: [WIFI, hotspot], openMs: 60 }), b = await a.phone('B');
  for (let i = 1; i < DOOR_TRIES; i++) { await b.ask(); await until(() => a.held() === 0, 'the door to close'); }
  assert.equal((await b.ask()).addresses.length, 1, 'its last door');
  a.nets.fresh = async () => { await delay(150); return a.nets.list(); }; // the app is slow: that door closes meanwhile
  assert.deepEqual(await b.ask(['192.0.2.0/24']), NOTHING);
  await until(() => a.held() === 0, 'awake to be given back');
});

test('the runtime stops: port, handshakes, links and a question on its way end', async (t) => {
  const a = await runtime(t), b = await a.phone('B'), c = await a.phone('C');
  const [address] = (await b.ask()).addresses;
  const channel = await b.dial(address!);
  await answers(channel);
  const closed = new Promise((resolve) => channel.onClose(() => resolve('closed')));
  const open = (await b.ask()).addresses[0]!;
  assert.notEqual(open, address, 'a door of its own beside the link that stands');
  const pending = c.ask();
  await a.door.stop();
  assert.equal(await soon(closed), 'closed');
  assert.deepEqual(await pending, NOTHING);
  assert.deepEqual(await b.ask(), NOTHING);
  assert.equal(await listens(open), false);
  assert.equal(a.held(), 0);
});
