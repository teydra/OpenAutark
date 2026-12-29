// The own network alone, with no meeting server anywhere: two devices of one person find each other, and nobody else gets a word.

import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { createSocket, Socket } from 'node:dgram';
import { EventEmitter } from 'node:events';
import type { IncomingMessage } from 'node:http';
import { createServer, type AddressInfo } from 'node:net';
import { test, type TestContext } from 'node:test';
import { WebSocket, WebSocketServer } from 'ws';
import { connectSecure, wrapWs } from '../../../src/runtime/devices/channel.ts';
import { generateEd25519, rawPublic, signEd25519 } from '../../../src/runtime/devices/keys.ts';
import type { PersonWire } from '../../../src/runtime/devices/person-setup.ts';
import { Links } from '../../../src/runtime/person/links.ts';
import { MAX_ASKED, MAX_OPEN, Near, type NearHear } from '../../../src/runtime/person/near.ts';
import type { MyIdDeps } from '../../../src/runtime/person/service.ts';
import { comesIn, home, until, type Home, press } from './homes.ts';

const HOSTS = ['127.0.0.2', '127.0.0.3'];
let port = 47_900;

interface Seen { hear: NearHear; own: Near }
/** The own network of one test: every device has an address of its own and asks all the others. `found`: each new place a device
 *  heard of, with the address it has itself. */
function network(at = port++) {
  const seen: Seen[] = [];
  const found: { host: string; fp: string }[] = [];
  const near = (host: string, may = true): Partial<MyIdDeps> => ({
    near: (hear) => {
      const real = hear.found;
      hear.found = (fp) => { found.push({ host, fp }); real(fp); };
      const own = new Near({
        clock: { now: Date.now } as MyIdDeps['clock'], timers: { set: (run, ms) => setTimeout(run, Math.min(ms, 60)), clear: (timer) => clearTimeout(timer as NodeJS.Timeout) },
        may: () => Promise.resolve(may), bind: host, targets: () => [...HOSTS, '127.0.0.5'], port: at, // the last one: where a device moves to
      }, hear);
      seen.push({ hear, own });
      return own;
    },
  });
  return { near, seen, found, port: at };
}

const online = (one: Home, name: string) => until(`${name} is online`, async () => (await one.get()).devices.some((device) => device.name === name && device.online));

/** Asks the network as somebody who is not on it would, and says what came back within half a second. */
async function asks(t: TestContext, to: number, message: string, from = '127.0.0.4'): Promise<string[]> {
  const socket = createSocket('udp4');
  t.after(() => { try { socket.close(); } catch { /* closed */ } });
  const heard: string[] = [];
  socket.on('message', (line) => heard.push(line.toString()));
  await new Promise<void>((resolve) => { socket.bind(0, from, resolve); });
  for (const host of HOSTS) socket.send(message, to, host);
  await new Promise((resolve) => setTimeout(resolve, 500));
  return heard;
}

test('without any server two devices of one person find each other and exchange lists', async (t) => {
  const net = network();
  const office = await home(t, 'Office', undefined, net.near(HOSTS[0]!));
  const laptop = await home(t, 'Laptop', undefined, net.near(HOSTS[1]!));
  await office.service.start();
  await comesIn(laptop, office);
  await online(office, 'Laptop');
  await online(laptop, 'Office');
  const { waits, number } = await office.get(); // the number stands without the server's word (29.12.2026)
  assert.deepEqual([waits, /^[0-9]{9}$/.test(number ?? '')], [undefined, true]);
  const key = laptop.pc.me;
  assert.deepEqual(await office.service.remove({ key, asked: [], mine: [] }, press()), { ok: true });
  await until('the removed one hears it here too', async () => (await laptop.get()).is === 'out');
});

test('a device that is not known gets no answer, and one that is out and heard it gets none either', async (t) => {
  const net = network();
  const office = await home(t, 'Office', undefined, net.near(HOSTS[0]!));
  const laptop = await home(t, 'Laptop', undefined, net.near(HOSTS[1]!));
  await office.service.start();
  await comesIn(laptop, office);
  await online(office, 'Laptop');
  const { hear } = net.seen.at(-1)!;
  const { createHmac } = await import('node:crypto');
  const question = async (fp: string, long: string) => {
    const n = 'A'.repeat(22);
    return JSON.stringify({ v: 1, t: 'q', n, p: 5_000, m: createHmac('sha256', long).update(`wf-my-id-near-v1|q|${n}|5000|${fp}`).digest('base64url') });
  };
  const long = await hear.long;
  assert.equal((await asks(t, net.port, await question(hear.self, long))).length, 1); // the check itself reaches it
  assert.deepEqual(await asks(t, net.port, await question(hear.self, `${long}x`)), []);
  assert.deepEqual(await asks(t, net.port, await question('f'.repeat(hear.self.length), long)), []);
  assert.deepEqual(await asks(t, net.port, 'x'.repeat(2_000)), []);
  assert.deepEqual(await asks(t, net.port, '{"v":1,"t":"q"}'), []);

  assert.deepEqual(await office.service.remove({ key: laptop.pc.me, asked: [], mine: [] }, press()), { ok: true });
  await until('it heard', async () => (await laptop.get()).is === 'out' && (await office.get()).devices.every(({ behind }) => !behind) && !net.seen[net.seen.length - 2]!.hear.known().length);
  assert.deepEqual(await asks(t, net.port, await question(hear.self, long)), []);
});

test('nothing of the person goes over the network in the clear', async (t) => {
  const net = network();
  const listener = createSocket('udp4');
  const lines: string[] = [];
  listener.on('message', (line, from) => {
    lines.push(line.toString());
    listener.send(JSON.stringify({ ...JSON.parse(line.toString()), t: 'a', n: 'B'.repeat(22) }), from.port, from.address);
  });
  t.after(() => listener.close());
  await new Promise<void>((resolve) => { listener.bind(net.port, HOSTS[1], resolve); });
  const office = await home(t, 'Office', undefined, net.near(HOSTS[0]!));
  await office.service.start();
  await comesIn(await home(t, 'Laptop', undefined), office);
  await until('a question', () => lines.length >= 2);
  const { hear } = net.seen.at(-1)!;
  const long = await hear.long;
  for (const line of lines) {
    assert.deepEqual(Object.keys(JSON.parse(line) as object).sort(), ['m', 'n', 'p', 't', 'v']);
    for (const secret of [hear.self, long, office.pc.me, 'Office', 'company']) assert.ok(!line.includes(secret));
  }
});

test('where the firewall would ask, nothing listens and nothing is sent', async (t) => {
  const net = network();
  const listener = createSocket('udp4');
  let heard = 0;
  listener.on('message', () => { heard++; });
  t.after(() => listener.close());
  await new Promise<void>((resolve) => { listener.bind(net.port, HOSTS[1], resolve); });
  const office = await home(t, 'Office', undefined, net.near(HOSTS[0]!, false));
  await office.service.start();
  await comesIn(await home(t, 'Laptop', undefined), office);
  await new Promise((resolve) => setTimeout(resolve, 400));
  assert.equal(heard, 0);
  assert.deepEqual(await asks(t, net.port, 'x'), []);
});

test('a web page cannot open a line, and a stranger who opens one is not let in', async (t) => {
  const net = network();
  const office = await home(t, 'Office', undefined, net.near(HOSTS[0]!));
  await office.service.start();
  const place = await until('its port', () => net.seen[0]?.own.places()[0]);
  const dial = (headers: Record<string, string>) => new Promise<string>((resolve) => {
    const ws = new WebSocket(`ws://${place}/`, { headers });
    ws.on('error', () => resolve('refused'));
    ws.on('open', () => { ws.send('{"t":"hello"}'); });
    ws.on('close', () => resolve('closed'));
  });
  assert.equal(await dial({ origin: 'http://example.com' }), 'refused');
  assert.equal(await dial({}), 'closed');
  assert.equal((await office.get()).devices.length, 1);
});

test('an old answer of one\'s own device, sent again by somebody, leads nowhere; the answer to this question does', async (t) => {
  const net = network();
  const [office, laptop] = [await home(t, 'Office', undefined, net.near(HOSTS[0]!)), await home(t, 'Laptop', undefined)];
  await office.service.start();
  await comesIn(laptop, office);
  laptop.stop();
  let dialled = 0;
  const door = createServer((wire) => { dialled++; wire.destroy(); });
  const listener = createSocket('udp4');
  t.after(() => { listener.close(); door.close(); });
  await new Promise<void>((resolve) => { door.listen(0, HOSTS[1], resolve); });
  const p = (door.address() as AddressInfo).port;
  const { hear } = net.seen.at(-1)!;
  const [long, [fp]] = [await hear.long, hear.known()];
  const answer = (n: string) => JSON.stringify({ v: 1, t: 'a', n, p, m: createHmac('sha256', long).update(`wf-my-id-near-v1|a|${n}|${p}|${fp}`).digest('base64url') });
  let right = false;
  listener.on('message', (line, from) => { listener.send(answer(right ? (JSON.parse(line.toString()) as { n: string }).n : 'B'.repeat(22)), from.port, from.address); });
  await new Promise<void>((resolve) => { listener.bind(net.port, HOSTS[1], resolve); });
  office.service.wake();
  await new Promise((resolve) => setTimeout(resolve, 500));
  assert.equal(dialled, 0);
  right = true;
  office.service.wake();
  await until('it comes to the address of the right answer', () => dialled);
});

test('a stranger with a key of his own gets no channel, not only no words', async (t) => {
  const net = network();
  const office = await home(t, 'Office', undefined);
  await office.service.start();
  let hear: NearHear | undefined;
  await office.restart({ near: (given) => { hear = given; return net.near(HOSTS[0]!).near!(given); } });
  const wss = new WebSocketServer({ host: HOSTS[0]!, port: 0 });
  t.after(() => { for (const one of wss.clients) one.terminate(); wss.close(); });
  wss.on('connection', (ws, request) => void hear!.incoming(wrapWs(ws), request.socket.remoteAddress!));
  await new Promise((resolve) => wss.once('listening', resolve));
  const { publicKey, privateKey } = generateEd25519();
  const ws = new WebSocket(`ws://${HOSTS[0]}:${(wss.address() as AddressInfo).port}/`);
  await new Promise((resolve) => ws.once('open', resolve));
  const self = { deviceId: 'my-id', publicKey: rawPublic(publicKey), sign: (data: Uint8Array) => signEd25519(privateKey, data) };
  await assert.rejects(connectSecure(wrapWs(ws), self, hear!.self, 3_000));
});

test('whoever does not sit in the own network gets no answer to a right question, and no line', async (t) => {
  const net = network();
  const office = await home(t, 'Office', undefined);
  await office.service.start();
  let hear: NearHear | undefined;
  await office.restart({ near: (given) => { hear = given; return net.near(HOSTS[0]!).near!(given); } });
  const n = 'B'.repeat(22);
  // The question of a device it knows, so that only the address is left to decide.
  const friend = 'c'.repeat(64);
  hear!.known = () => [friend];
  const found: string[] = [];
  hear!.found = (fp) => { found.push(fp); };
  const long = await hear!.long;
  const question = (p: number) => JSON.stringify({ v: 1, t: 'q', n, p, m: createHmac('sha256', long).update(`wf-my-id-near-v1|q|${n}|${p}|${friend}`).digest('base64url') });
  const answers = await until('it listens', async () => { const heard = await asks(t, net.port, question(2_000)); return heard.length ? heard : undefined; });
  assert.equal(answers.length, 1);
  const line = async () => {
    const ws = new WebSocket(`ws://${HOSTS[0]}:${(JSON.parse(answers[0]!) as { p: number }).p}/`);
    const came = await new Promise((resolve) => { ws.once('open', () => resolve(true)); ws.once('error', () => resolve(false)); });
    ws.terminate();
    return came;
  };
  assert.equal(await line(), true);
  assert.deepEqual(found, [friend]); // which device it was, and once for one place
  // From here on everything that reaches this PC says that it comes from an address of the internet.
  const far = { address: '203.0.113.5', remoteAddress: '203.0.113.5' };
  const from = (one: object) => new Proxy(one, { get: (at, name) => { const value = Reflect.get(far, name) ?? Reflect.get(at, name, at) as unknown; return typeof value === 'function' ? (value as () => unknown).bind(at) : value; } });
  const emit = EventEmitter.prototype.emit;
  t.after(() => { EventEmitter.prototype.emit = emit; });
  EventEmitter.prototype.emit = function (this: EventEmitter, name: string | symbol, ...args: unknown[]) {
    if (name === 'message' && this instanceof Socket) return emit.call(this, name, args[0], from(args[1] as object));
    if (name === 'upgrade') { const socket = (args[0] as IncomingMessage).socket; return emit.call(this, name, new Proxy(args[0] as IncomingMessage, { get: (at, key) => key === 'socket' ? from(socket) : Reflect.get(at, key, at) as unknown }), args[1], args[2]); }
    return emit.call(this, name, ...args);
  };
  await asks(t, net.port, question(2_001));
  assert.equal(found.length, 1); // it neither notes where that was nor answers there
  assert.equal(await line(), false);
});

/** A listener by itself: what comes in is the test's, and so is the second of its clock. */
async function listens(t: TestContext, incoming: NearHear['incoming'] = () => Promise.resolve(false), found: NearHear['found'] = () => undefined) {
  const at = port++;
  const [friend, long] = ['c'.repeat(64), 'the long form'];
  const time = { now: 1_000_000 };
  const near = new Near({ clock: { now: () => time.now } as MyIdDeps['clock'], timers: { set: setTimeout, clear: (timer) => clearTimeout(timer as NodeJS.Timeout) }, may: () => Promise.resolve(true), bind: HOSTS[0]!, targets: () => [], port: at },
    { long: Promise.resolve(long), self: 'd'.repeat(64), known: () => [friend], incoming, found });
  t.after(() => near.stop());
  const [place] = await until('it listens', () => near.places().length ? near.places() : undefined);
  const opened: WebSocket[] = [];
  t.after(() => { for (const ws of opened) ws.terminate(); });
  /** A line that says nothing; undefined: it was refused. */
  const open = async (localAddress = '127.0.0.5'): Promise<WebSocket | undefined> => {
    const options = { localAddress, perMessageDeflate: false };
    const ws = new WebSocket(`ws://${place}/`, options);
    opened.push(ws);
    return new Promise((resolve) => { ws.once('open', () => resolve(ws)); ws.once('error', () => resolve(undefined)); });
  };
  const question = (n: string, p = 5_000) => JSON.stringify({ v: 1, t: 'q', n, p, m: createHmac('sha256', long).update(`wf-my-id-near-v1|q|${n}|${p}|${friend}`).digest('base64url') });
  // Four addresses for the 32 places, with a fifth for the next line: the total is what decides.
  const fill = () => Promise.all(Array.from({ length: MAX_OPEN }, (_, i) => open(`127.0.0.${1 + i % 4}`)));
  return { at, time, open, fill, question, near, friend };
}

test('lines that prove nothing: so many at once and no more, and one that ends makes room', async (t) => {
  const addresses = new Set<string>();
  const { open, fill } = await listens(t, async (_wire, address) => { addresses.add(address); return false; });
  const all = await fill();
  assert.ok(all.every(Boolean));
  assert.equal(addresses.size, 4, 'the line comes with its source address');
  assert.equal(await open(), undefined, 'one too many');
  all[0]!.terminate();
  await until('there is room again', open);
  assert.equal(await open(), undefined);
});

test('a line whose key is proved takes no place, and its end gives none back twice', async (t) => {
  let proves = true;
  const { open, fill } = await listens(t, () => Promise.resolve(proves));
  const proved: (WebSocket | undefined)[] = [];
  for (let i = 0; i < MAX_OPEN + 8; i++) proved.push(await open());
  assert.ok(proved.every(Boolean), 'more own devices than places');
  proves = false;
  for (const ws of proved.slice(0, 8)) { const gone = new Promise((resolve) => ws!.once('close', resolve)); ws!.close(); await gone; }
  const silent = await fill();
  assert.ok(silent.every(Boolean), 'all places are still there');
  assert.equal(await open(), undefined, 'and not one more');
});

test('questions of one second: so many are looked at, the next one gets no answer, and a second later it does', async (t) => {
  const { at, time, question } = await listens(t);
  const socket = createSocket('udp4');
  t.after(() => socket.close());
  const heard = new Set<string>();
  socket.on('message', (line) => { heard.add((JSON.parse(line.toString()) as { n: string }).n); });
  await new Promise<void>((resolve) => { socket.bind(0, '127.0.0.4', resolve); });
  const names = Array.from({ length: MAX_ASKED + 1 }, (_, i) => String(i).padStart(22, 'n'));
  for (const n of names) { socket.send(question(n), at, HOSTS[0]!); await new Promise((resolve) => { setTimeout(resolve, 2); }); }
  await until('the answers', () => heard.size >= MAX_ASKED);
  await new Promise((resolve) => { setTimeout(resolve, 100); });
  assert.deepEqual([heard.size, heard.has(names.at(-1)!)], [MAX_ASKED, false]);
  time.now += 1_000;
  await until('the next second', () => { socket.send(question(names.at(-1)!), at, HOSTS[0]!); return heard.has(names.at(-1)!); });
});

test('the last place told is the one that counts, however many came before it', async (t) => {
  const found: string[] = [];
  const { at, near, question, friend } = await listens(t, undefined, (fp) => { found.push(fp); });
  const servers = await Promise.all(['one', 'two', 'three'].map(async (name) => {
    const server = new WebSocketServer({ host: '127.0.0.4', port: 0 });
    t.after(() => { for (const ws of server.clients) ws.terminate(); server.close(); });
    await new Promise((resolve) => { server.once('listening', resolve); });
    const came: string[] = [];
    server.on('connection', () => { came.push(name); });
    return { port: (server.address() as AddressInfo).port, came };
  }));
  for (const [i, server] of servers.entries()) await asks(t, at, question(`${i}`.repeat(22), server.port));
  assert.deepEqual(found, [friend, friend, friend]);
  (await near.way(friend)!).close();
  assert.deepEqual(servers.flatMap(({ came }) => came), ['three']);
  const same = question('3'.repeat(22), servers.at(-1)!.port);
  await asks(t, at, same);
  assert.equal(found.length, 3, 'again at the same place');
  await asks(t, at, same, '127.0.0.5');
  assert.equal(found.length, 4, 'another address with the same port');
});

test('a device that left the network and is back at another address has its line within a second; one place wakes it once', async (t) => {
  const net = network();
  const woken = t.mock.method(Links.prototype, 'found');
  // The rests are real here: when it is back, the one that stayed is in one of four seconds.
  const timers: MyIdDeps['timers'] = { set: (run, ms) => setTimeout(run, ms), clear: (timer) => clearTimeout(timer as NodeJS.Timeout) };
  const office = await home(t, 'Office', undefined, { ...net.near(HOSTS[0]!), timers });
  const laptop = await home(t, 'Laptop', undefined, { ...net.near(HOSTS[1]!), timers });
  await office.service.start();
  await comesIn(laptop, office);
  await online(office, 'Laptop');
  await online(laptop, 'Office');
  // Each of them once, so that the one that stays is the one that dials (the smaller fingerprint) in one of the two rounds.
  for (const [goes, stays, name, from, to] of [[laptop, office, 'Laptop', HOSTS[0]!, '127.0.0.5'], [office, laptop, 'Office', '127.0.0.5', HOSTS[0]!]] as const) {
    goes.stop();
    await until('it is off', async () => (await stays.get()).devices.every(({ online: there }) => !there));
    await new Promise((resolve) => setTimeout(resolve, 2_500));
    net.found.length = 0;
    woken.mock.resetCalls();
    await goes.restart(net.near(to));
    await until('its place was told', () => net.found.length > 0);
    const told = Date.now();
    await online(stays, name);
    assert.ok(Date.now() - told < 1_000, `${name}: ${Date.now() - told} ms`);
    await new Promise((resolve) => setTimeout(resolve, 200)); // both questions of its start are answered
    assert.deepEqual(woken.mock.calls.map(({ arguments: [fp] }) => fp), net.found.map(({ fp }) => fp), 'each place wakes just the device it names');
    assert.deepEqual(net.found.map(({ host }) => host).sort(), [from, to].sort(), 'each heard of the other one once, though it asks twice');
  }
});

test('stopping cancels a local dial and an upgraded setup, but not a line that has proved its key', async (t) => {
  let count = 0;
  const { near, open, friend, question, at } = await listens(t, async () => ++count === 1);
  const standing = await open();
  const waiting = await open();
  assert.ok(standing && waiting);
  assert.equal(count, 2);

  // The other listener has the request but has not yet answered the upgrade.
  let asked = false;
  let gone = false;
  const door = createServer((socket) => {
    t.after(() => { socket.destroy(); });
    socket.on('error', () => undefined);
    socket.on('data', () => { asked = true; });
    socket.on('close', () => { gone = true; });
  });
  t.after(() => { door.close(); });
  await new Promise<void>((resolve) => { door.listen(0, '127.0.0.4', resolve); });
  await asks(t, at, question('n'.repeat(22), (door.address() as AddressInfo).port));
  const opening = near.way(friend);
  assert.ok(opening);
  const failed = opening.then(() => false, () => true);
  await until('the upgrade request', () => asked);
  near.stop();
  await until('both unfinished connections close before their timeouts', () => gone && waiting.readyState === WebSocket.CLOSED, 2_000);
  assert.ok(await failed);
  assert.equal(standing.readyState, WebSocket.OPEN);
  assert.equal(near.way(friend), undefined);
});

test('after the upgrade only a dial that still waits for proof ends with discovery', async (t) => {
  const { near, friend, question, at } = await listens(t);
  const server = new WebSocketServer({ host: '127.0.0.4', port: 0 });
  t.after(() => { for (const ws of server.clients) ws.terminate(); server.close(); });
  await new Promise<void>((resolve) => { server.once('listening', resolve); });
  await asks(t, at, question('n'.repeat(22), (server.address() as AddressInfo).port));
  const standing: PersonWire = await near.way(friend)!;
  const waiting = await near.way(friend)!;
  assert.ok(standing.proved);
  standing.proved();
  let gone = false;
  waiting.onClose(() => { gone = true; });
  near.way.stopOpening!();
  await until('only one line remains', () => gone && server.clients.size === 1, 2_000);
  standing.close();
  await until('the proved line closes on its own', () => !server.clients.size);
});
