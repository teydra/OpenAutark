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
import { MAX_ASKED, MAX_OPEN, Near, type NearHear } from '../../../src/runtime/person/near.ts';
import type { MyIdDeps } from '../../../src/runtime/person/service.ts';
import { comesIn, home, until, type Home, press } from './homes.ts';

const HOSTS = ['127.0.0.2', '127.0.0.3'];
let port = 47_900;

interface Seen { hear: NearHear; may: boolean }
/** The own network of one test: every device has an address of its own and asks all the others. */
function network(at = port++) {
  const seen: Seen[] = [];
  const near = (host: string, may = true): Partial<MyIdDeps> => ({
    near: (hear) => {
      seen.push({ hear, may });
      return new Near({
        clock: { now: Date.now } as MyIdDeps['clock'], timers: { set: (run, ms) => setTimeout(run, Math.min(ms, 60)), clear: (timer) => clearTimeout(timer as NodeJS.Timeout) },
        may: () => Promise.resolve(may), bind: host, targets: () => HOSTS, port: at,
      }, hear);
    },
  });
  return { near, seen, port: at };
}

const online = (one: Home, name: string) => until(`${name} is online`, async () => (await one.get()).devices.some((device) => device.name === name && device.online));

/** Asks the network as somebody who is not on it would, and says what came back within half a second. */
async function asks(t: TestContext, to: number, message: string): Promise<string[]> {
  const socket = createSocket('udp4');
  t.after(() => { try { socket.close(); } catch { /* closed */ } });
  const heard: string[] = [];
  socket.on('message', (line) => heard.push(line.toString()));
  await new Promise<void>((resolve) => { socket.bind(0, '127.0.0.4', resolve); });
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
  assert.equal((await office.get()).waits, 'offline'); // the number still needs the internet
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
  await until('a question', () => lines.length >= 2);
  const { hear } = net.seen[0]!;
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
  await new Promise((resolve) => setTimeout(resolve, 400));
  assert.equal(heard, 0);
  assert.deepEqual(await asks(t, net.port, 'x'), []);
});

test('a web page cannot open a line, and a stranger who opens one is not let in', async (t) => {
  const net = network();
  const listener = createSocket('udp4');
  let told = 0;
  listener.on('message', (line) => { told = (JSON.parse(line.toString()) as { p: number }).p; });
  t.after(() => listener.close());
  await new Promise<void>((resolve) => { listener.bind(net.port, HOSTS[1], resolve); });
  const office = await home(t, 'Office', undefined, net.near(HOSTS[0]!));
  await office.service.start();
  await until('its port', () => told);
  const dial = (headers: Record<string, string>) => new Promise<string>((resolve) => {
    const ws = new WebSocket(`ws://${HOSTS[0]}:${told}/`, { headers });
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
  wss.on('connection', (ws) => void hear!.incoming(wrapWs(ws)));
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
  let found = 0;
  hear!.found = () => { found++; };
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
  assert.equal(found, 1);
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
  assert.equal(found, 1); // it neither notes where that was nor answers there
  assert.equal(await line(), false);
});

/** A listener by itself: what comes in is the test's, and so is the second of its clock. */
async function listens(t: TestContext, incoming: NearHear['incoming'] = () => Promise.resolve(false)) {
  const at = port++;
  const [friend, long] = ['c'.repeat(64), 'the long form'];
  const time = { now: 1_000_000 };
  const near = new Near({ clock: { now: () => time.now } as MyIdDeps['clock'], timers: { set: setTimeout, clear: (timer) => clearTimeout(timer as NodeJS.Timeout) }, may: () => Promise.resolve(true), bind: HOSTS[0]!, targets: () => [], port: at },
    { long: Promise.resolve(long), self: 'd'.repeat(64), known: () => [friend], incoming, found: () => undefined });
  t.after(() => near.stop());
  const [place] = await until('it listens', () => near.places().length ? near.places() : undefined);
  const opened: WebSocket[] = [];
  t.after(() => { for (const ws of opened) ws.terminate(); });
  /** A line that says nothing; undefined: it was refused. */
  const open = async (): Promise<WebSocket | undefined> => {
    const ws = new WebSocket(`ws://${place}/`);
    opened.push(ws);
    return new Promise((resolve) => { ws.once('open', () => resolve(ws)); ws.once('error', () => resolve(undefined)); });
  };
  const question = (n: string) => JSON.stringify({ v: 1, t: 'q', n, p: 5_000, m: createHmac('sha256', long).update(`wf-my-id-near-v1|q|${n}|5000|${friend}`).digest('base64url') });
  return { at, time, open, question };
}

test('lines that prove nothing: so many at once and no more, and one that ends makes room', async (t) => {
  const { open } = await listens(t);
  const all = await Promise.all(Array.from({ length: MAX_OPEN }, open));
  assert.ok(all.every(Boolean));
  assert.equal(await open(), undefined, 'one too many');
  all[0]!.terminate();
  await until('there is room again', open);
  assert.equal(await open(), undefined);
});

test('a line whose key is proved takes no place, and its end gives none back twice', async (t) => {
  let proves = true;
  const { open } = await listens(t, () => Promise.resolve(proves));
  const proved: (WebSocket | undefined)[] = [];
  for (let i = 0; i < MAX_OPEN + 8; i++) proved.push(await open());
  assert.ok(proved.every(Boolean), 'more own devices than places');
  proves = false;
  for (const ws of proved.slice(0, 8)) { const gone = new Promise((resolve) => ws!.once('close', resolve)); ws!.close(); await gone; }
  const silent = await Promise.all(Array.from({ length: MAX_OPEN }, open));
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
