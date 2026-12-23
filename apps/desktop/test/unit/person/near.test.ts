// The own network alone, with no meeting server anywhere: two devices of one person find each other, and nobody else gets a word.

import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { createSocket } from 'node:dgram';
import { createServer, type AddressInfo } from 'node:net';
import { test, type TestContext } from 'node:test';
import { WebSocket, WebSocketServer } from 'ws';
import { connectSecure, wrapWs } from '../../../src/runtime/devices/channel.ts';
import { generateEd25519, rawPublic, signEd25519 } from '../../../src/runtime/devices/keys.ts';
import { Near, type NearHear } from '../../../src/runtime/person/near.ts';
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
  wss.on('connection', (ws) => hear!.incoming(wrapWs(ws)));
  await new Promise((resolve) => wss.once('listening', resolve));
  const { publicKey, privateKey } = generateEd25519();
  const ws = new WebSocket(`ws://${HOSTS[0]}:${(wss.address() as AddressInfo).port}/`);
  await new Promise((resolve) => ws.once('open', resolve));
  const self = { deviceId: 'my-id', publicKey: rawPublic(publicKey), sign: (data: Uint8Array) => signEd25519(privateKey, data) };
  await assert.rejects(connectSecure(wrapWs(ws), self, hear!.self, 3_000));
});