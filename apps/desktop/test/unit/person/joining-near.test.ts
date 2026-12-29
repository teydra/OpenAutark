// Joining on the own network: a scanned code needs no internet, the typed number goes both ways at once, and whoever is on this
// network without the number gets no word and no connection.

import assert from 'node:assert/strict';
import { createHmac, randomBytes } from 'node:crypto';
import { createSocket } from 'node:dgram';
import { test, type TestContext } from 'node:test';
import { WebSocket, WebSocketServer } from 'ws';
import { generateEd25519, rawPublic, signEd25519 } from '../../../src/runtime/devices/keys.ts';
import { ASK_PATH, hearAsker, nearFor } from '../../../src/runtime/person/join/near-ask.ts';
import type { First, Found } from '../../../src/runtime/person/join/request.ts';
import { ServerLine } from '../../../src/runtime/person/join/server-line.ts';
import { VERSION } from '../../../src/runtime/person/join/words.ts';
import { Near, type NearHear } from '../../../src/runtime/person/near.ts';
import type { MyIdDeps } from '../../../src/runtime/person/service.ts';
import { DigitRequest, openTalk, sealJson } from '../../../src/shared/link/index.ts';
import type { ScanCode } from '../../../src/shared/person/index.ts';
import { press, until, type Home } from './homes.ts';
import { others, someKey } from './join-rig.ts';
import { digitsOf, entries, firstHome, isIn, joiningOf, LIMITS, newcomer, numberOf, quick, rings, stopOf, typed } from './joining-homes.ts';
import { meetingServer, type Server } from './meeting-server.ts';

const [HERE, NEW, OTHER] = ['127.0.0.2', '127.0.0.3', '127.0.0.4'] as const;
const NO_SERVER = { relay: { url: 'ws://127.0.0.1:9', random: () => 0 } };
let port = 47_960;

const timers: MyIdDeps['timers'] = {
  set: (run, ms) => setTimeout(run, ms === 3_000 ? 500 : ms === 1_000 ? 100 : ms),
  clear: (timer) => clearTimeout(timer as NodeJS.Timeout),
};

/** The own network of one test: every device has an address of its own. */
function network() {
  const at = port++;
  const hears: NearHear[] = [];
  let made: Near | undefined;
  const on = (host: string, { may = true, targets = [HERE, NEW] as string[] } = {}): Partial<MyIdDeps> => {
    const here = { timers, may: () => Promise.resolve(may), bind: host, targets: () => targets, port: at };
    return {
      near: (hear) => { hears.push(hear); return made = new Near({ clock: { now: Date.now } as MyIdDeps['clock'], ...here }, hear); },
      nearFind: (to, found) => nearFor(to, here, found),
    };
  };
  return { port: at, on, hears, place: () => until('where it listens', () => made?.places()[0]) };
}

const tag = (number: string, text: string) => createHmac('sha256', number).update(`wf-my-id-near-v1|${text}`).digest('base64url');
const code = async (one: Home): Promise<ScanCode> => until('its code', () => { const shown = one.service.openCode(); return shown?.at.length ? shown : undefined; });

/** The office has its number and is online at `server`; with `then` it starts again without it. */
async function office(t: TestContext, net: ReturnType<typeof network>, server: Server, then?: Partial<MyIdDeps>): Promise<{ one: Home; number: string }> {
  const one = await firstHome(t, 'Office', server, net.on(HERE));
  const number = await numberOf(one);
  if (then) await one.restart(then);
  await net.place();
  return { one, number };
}

/** Somebody on this network calls the office's port for a new device. */
function calls(t: TestContext, place: string, query: string, headers: Record<string, string> = {}, from: string = OTHER) {
  const ws = new WebSocket(`ws://${place}${ASK_PATH}${query}`, { headers, localAddress: from });
  t.after(() => ws.terminate());
  const seen = { ws, is: undefined as 'refused' | 'open' | undefined, words: [] as Record<string, unknown>[] };
  ws.on('error', () => { seen.is ??= 'refused'; });
  ws.on('open', () => { seen.is = 'open'; });
  ws.on('message', (data) => seen.words.push(JSON.parse(String(data)) as Record<string, unknown>));
  return seen;
}
const right = (number: string) => { const n = randomBytes(16).toString('base64url'); return `?n=${n}&m=${tag(number, `ask|${n}`)}`; };
const opened = async (call: ReturnType<typeof calls>) => until('an answer to the call', () => call.is);

/** The first words of somebody who knows the number and can only guess the digits. */
async function wants(root: string, { pub, box }: { pub: string; box: string }, { key = someKey(), digits = '00' } = {}): Promise<First> {
  const asked = await new DigitRequest({ digits, root, key }).to(pub);
  const { e, cipher } = await openTalk(box);
  return { e, c: await sealJson(cipher, { v: VERSION, kind: 'phone', ask: asked.ask }) };
}
/** Their request on this network, and how often it was given a try. */
async function guesser(t: TestContext, place: string, number: string, digits?: string): Promise<{ tries(): number }> {
  const call = calls(t, place, right(number));
  const { root, entries: [device] } = await until('what it says of itself', () => call.words[0]) as { root: string; entries: { pub: string; box: string }[] };
  call.ws.send(JSON.stringify({ t: 'ask', ...await wants(root, device!, { ...(digits === undefined ? {} : { digits }) }) }));
  return { tries: () => call.words.filter(({ t: type }) => type === 'say').length };
}

test('without any internet a scanned code finds the device on this network, and the two digits let the new one in', async (t) => {
  const net = network();
  const { one } = await office(t, net, await meetingServer(t, { limits: LIMITS }), NO_SERVER);
  const phone = await newcomer(t, 'Pocket', undefined, net.on(NEW, { targets: [] }));
  await phone.service.join({ code: await code(one) }, {}, press());
  const digits = await digitsOf(phone);
  await rings(one);
  assert.equal((await one.get()).asking?.scanned, true);
  assert.ok('ok' in await one.service.enter(digits, press()));
  await isIn(phone);
  assert.equal(entries(one).length, 2);
});

test('the number typed without internet says so, although the device is on this network', async (t) => {
  const net = network();
  const { one, number } = await office(t, net, await meetingServer(t, { limits: LIMITS }), NO_SERVER);
  const phone = await newcomer(t, 'Pocket', undefined, { ...net.on(NEW), timers: { ...timers, set: (run, ms) => setTimeout(run, ms === 10_000 ? 800 : ms) } }); // it tries the server 10 s long
  let asked = 0;
  const watch = setInterval(() => { void one.get().then(({ asking }) => { asked += asking?.count ?? 0; }); }, 10);
  t.after(() => clearInterval(watch));
  await phone.service.join({ number }, {}, press());
  assert.equal(await stopOf(phone), 'offline');
  assert.equal(asked, 0, 'and nobody was asked meanwhile');
  assert.equal((await joiningOf(phone))?.digits, undefined);
});

test('typed with the internet and on the same network it is one request at one device, not two', async (t) => {
  const net = network();
  const server = await meetingServer(t, { limits: LIMITS });
  const { one, number } = await office(t, net, server);
  const phone = await newcomer(t, 'Pocket', server, net.on(NEW));
  let most = 0;
  const watch = setInterval(() => { void one.get().then(({ asking }) => { most = Math.max(most, asking?.count ?? 0); }); }, 10);
  t.after(() => clearInterval(watch));
  assert.equal(number, await numberOf(one));
  await typed(phone, one);
  assert.equal(most, 1);
});

test('who does not have the number gets no answer and no connection, and neither does a web page that has it', async (t) => {
  const net = network();
  const { one, number } = await office(t, net, await meetingServer(t, { limits: LIMITS }));
  const place = await net.place();
  const wrong = String((Number(number) + 1) % 1e9).padStart(9, '0');
  const n = randomBytes(16).toString('base64url');
  for (const query of [right(wrong), '', '?m=', `?n=${n}`, `?n=${n}&m=`, `?n=short&m=${tag(number, 'ask|short')}`, `?n=${n}&m=${tag(number, `w|${n}`)}`]) {
    assert.equal(await opened(calls(t, place, query)), query === '' ? 'open' : 'refused', query.slice(0, 4)); // without a question it is a line as any other
  }
  assert.equal(await opened(calls(t, place, right(number), { origin: 'http://example.com' })), 'refused');

  const socket = createSocket('udp4');
  t.after(() => socket.close());
  const heard: Record<string, unknown>[] = [];
  socket.on('message', (line) => heard.push(JSON.parse(line.toString()) as Record<string, unknown>));
  await new Promise<void>((resolve) => { socket.bind(0, OTHER, resolve); });
  const says = async (word: object) => { socket.send(JSON.stringify(word), net.port, HERE); await new Promise((resolve) => setTimeout(resolve, 150)); return heard.splice(0); };
  assert.deepEqual(await says({ v: 1, t: 'w', n, m: tag(wrong, `w|${n}`) }), []);
  assert.deepEqual(await says({ v: 1, t: 'w', n }), []);
  const [answer, ...more] = await says({ v: 1, t: 'w', n, m: tag(number, `w|${n}`) });
  assert.deepEqual([Object.keys(answer!).sort(), more], [['m', 'n', 'p', 't', 'v'], []]);
  assert.ok(!JSON.stringify(answer).includes(number));
  assert.equal((await one.get()).asking, undefined);
});

test('who has the number hears which device this is and nothing of the person; nine at once are one too many', async (t) => {
  const net = network();
  const { one, number } = await office(t, net, await meetingServer(t, { limits: LIMITS }));
  const place = await net.place();
  const first = calls(t, place, right(number));
  const word = await until('what it says of itself', () => first.words[0]);
  assert.deepEqual(Object.keys(word).sort(), ['entries', 'root']);
  for (const secret of ['Office', 'company', number]) assert.ok(!JSON.stringify(word).includes(secret));
  const calling = [first, ...Array.from({ length: 7 }, () => calls(t, place, right(number)))];
  for (const call of calling) assert.equal(await opened(call), 'open');
  assert.equal(await opened(calls(t, place, right(number))), 'refused');
  first.ws.close();
  await until('one place is back', async () => await opened(calls(t, place, right(number))) === 'open');
  assert.equal((await one.get()).asking, undefined);
});

test('no place on this network for the new device: digits typed here give nobody a try, and those typed on another device let it in', async (t) => {
  const net = network();
  const server = await meetingServer(t, { limits: LIMITS });
  const { one, number } = await office(t, net, server);
  const laptop = await newcomer(t, 'Laptop', server);
  await typed(laptop, one);
  await one.restart(NO_SERVER);
  const place = await net.place();
  const other = await guesser(t, place, number);
  await rings(one);
  const calling = Array.from({ length: 7 }, () => calls(t, place, right(number)));
  for (const call of calling) assert.equal(await opened(call), 'open');

  const here = net.on(NEW);
  let looked = false;
  const phone = await newcomer(t, 'Pocket', server, { ...here, nearFind: (to, found) => here.nearFind!(to, found).finally(() => { looked = true; }) });
  await phone.service.join({ number }, {}, press());
  const digits = await digitsOf(phone);
  await until('it has looked on this network', () => looked);
  assert.deepEqual(await one.service.enter(digits, press()), { no: 'full' });
  assert.equal(other.tries(), 0);
  const entered = await laptop.service.enter(digits, press());
  assert.ok('ok' in entered, JSON.stringify(entered));
  await isIn(phone);
  assert.equal(entries(laptop).length, 3);
});

test('a call without the number changes nothing, also when every place is taken: the digits typed here let the new device in', async (t) => {
  const net = network();
  const server = await meetingServer(t, { limits: LIMITS });
  const { one, number } = await office(t, net, server, NO_SERVER);
  const place = await net.place();
  const calling = Array.from({ length: 7 }, () => calls(t, place, right(number)));
  for (const call of calling) assert.equal(await opened(call), 'open');
  const phone = await newcomer(t, 'Pocket', server, net.on(NEW));
  await phone.service.join({ number }, {}, press());
  const digits = await digitsOf(phone);
  await rings(one);
  const wrong = String((Number(number) + 1) % 1e9).padStart(9, '0');
  assert.equal(await opened(calls(t, place, right(wrong), {}, '127.0.0.5')), 'refused');
  const entered = await one.service.enter(digits, press());
  assert.ok('ok' in entered, JSON.stringify(entered));
  await isIn(phone);
});

test('a device comes back to the server while the digits show: typed there they give somebody who knows the number two tries, one by each way', async (t) => {
  const net = network();
  const server = await meetingServer(t, { limits: LIMITS });
  const one = await firstHome(t, 'Office', server);
  const laptop = await newcomer(t, 'Laptop', server, net.on(HERE));
  await typed(laptop, one);
  const number = await numberOf(one);
  await laptop.restart(NO_SERVER);

  // The new device's next search comes when the test says so.
  const later = new Set<{ run: () => void }>();
  const timers: MyIdDeps['timers'] = {
    set: (run, ms) => { if (ms !== 10_000) return setTimeout(run, ms); const wait = { run }; later.add(wait); return wait; },
    clear: (timer) => { if (!later.delete(timer as { run: () => void })) clearTimeout(timer as NodeJS.Timeout); },
  };
  const phone = await newcomer(t, 'Pocket', server, { timers });
  await phone.service.join({ number }, {}, press());
  const digits = await digitsOf(phone);

  await laptop.restart();
  const { publicKey, privateKey } = generateEd25519();
  const log = { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} } as unknown as MyIdDeps['log'];
  const key = rawPublic(publicKey).toString('base64url');
  const line = new ServerLine({ key, sign: (data) => signEd25519(privateKey, data).toString('base64url'), log, timers: quick, relay: { url: server.url, random: () => 0 } });
  t.after(() => line.stop());
  assert.ok(await line.ready(5_000));
  const { me } = laptop.pc.store.look();
  const [found, device] = await until('the laptop is at the server', async () => {
    const answer = await line.find(number);
    const named = answer?.person.devices.find(({ pub }) => pub === me);
    return answer && named ? [answer, named] as const : undefined;
  });
  // The restarted listener has the number only after registration.
  const wrong = others(digits);
  const near = await guesser(t, await net.place(), number, wrong);
  const talk = await found.ask(device.fp, await wants(found.person.root, device, { key, digits: wrong }));
  let byServer = 0;
  talk.hear({ word: () => { byServer++; }, end: () => {} });
  await rings(laptop, 2);

  for (const wait of [...later]) { later.delete(wait); wait.run(); }
  assert.equal(await stopOf(phone), 'full');
  assert.deepEqual(await laptop.service.enter(digits, press()), { no: 'no-match' });
  await until('both connections received a reply', () => byServer > 0 && near.tries() > 0);
  assert.deepEqual([byServer, near.tries()], [1, 1]);
  assert.equal(entries(laptop).length, 2);
});

test('one connection has one request: a second one reaches nobody', async () => {
  const hears: ((data: Buffer, text: boolean) => void)[] = [];
  let closed = 0;
  const wire = { send: () => {}, close: () => { closed++; }, onMessage: (hear: (typeof hears)[0]) => { hears.push(hear); }, onClose: () => {} } as unknown as Parameters<typeof hearAsker>[0];
  let knocks = 0;
  hearAsker(wire, Promise.resolve({}), { set: () => 0, clear: () => {} } as unknown as MyIdDeps['timers'], () => { knocks++; });
  for (let i = 0; i < 2; i++) for (const hear of hears) hear(Buffer.from(JSON.stringify({ t: 'ask', e: 'A'.repeat(43), c: 'AAAA' })), true);
  assert.equal(knocks, 1);
  assert.equal(closed, 1);
});

test('a second request on one connection ends it, and so does anything before the first', async (t) => {
  const net = network();
  const { one, number } = await office(t, net, await meetingServer(t, { limits: LIMITS }));
  const place = await net.place();
  const says = async (...words: unknown[]) => {
    const call = calls(t, place, right(number));
    await until('its word', () => call.words.length);
    let closed = false;
    call.ws.on('close', () => { closed = true; });
    for (const word of words) call.ws.send(typeof word === 'string' ? word : JSON.stringify(word));
    await until('it is closed', () => closed);
  };
  const ask = { t: 'ask', e: 'A'.repeat(43), c: 'AAAA' };
  await says(ask, ask);
  await says({ t: 'other' });
  await says('no json');
  await says({ ...ask, e: 'A'.repeat(65) });
  assert.equal((await one.get()).asking, undefined);
});

test('where the firewall would ask, the new device sends no question and dials only what the code names', async (t) => {
  const net = network();
  const listener = createSocket('udp4');
  let heard = 0;
  listener.on('message', () => { heard++; });
  t.after(() => listener.close());
  await new Promise<void>((resolve) => { listener.bind(net.port, OTHER, resolve); });
  const { one } = await office(t, net, await meetingServer(t, { limits: LIMITS }), NO_SERVER);
  const phone = await newcomer(t, 'Pocket', undefined, net.on(NEW, { may: false, targets: [OTHER] }));
  await phone.service.join({ code: await code(one) }, {}, press());
  await digitsOf(phone);
  assert.equal(heard, 0);
});

test('a place outside the own network is never dialled, and nobody who answers without the number; of many answers only eight are', async (t) => {
  const number = '123456782';
  let knows = true;
  const doors: WebSocketServer[] = [];
  let dialled = 0;
  for (let i = 0; i < 12; i++) {
    const door = new WebSocketServer({ host: HERE, port: 0 });
    door.on('connection', (ws) => { dialled++; ws.close(); });
    await new Promise((resolve) => door.once('listening', resolve));
    doors.push(door);
  }
  t.after(() => { for (const door of doors) door.close(); });
  const at = port++;
  const liar = createSocket('udp4');
  t.after(() => liar.close());
  liar.on('message', (line, from) => {
    const { n } = JSON.parse(line.toString()) as { n: string };
    for (const door of doors) { const p = (door.address() as { port: number }).port; liar.send(JSON.stringify({ v: 1, t: 'h', n, p, m: tag(knows ? number : '123456790', `h|${n}|${p}`) }), from.port, from.address); }
  });
  await new Promise<void>((resolve) => { liar.bind(at, HERE, resolve); });
  const found: Found[] = [];
  const deps = { timers, may: () => Promise.resolve(true), bind: NEW, targets: () => [HERE], port: at };
  await nearFor({ number }, deps, (one) => found.push(one));
  assert.equal(dialled, 8);
  assert.equal(found.length, 0);
  knows = false;
  await nearFor({ number }, deps, (one) => found.push(one));
  assert.equal(dialled, 8, 'none of those was dialled');

  const began = Date.now();
  await nearFor({ number, at: ['8.8.8.8:4000', '203.0.113.9:4000'] }, { ...deps, may: () => Promise.resolve(false) }, (one) => found.push(one));
  assert.ok(Date.now() - began < 1_000, 'nothing was dialled that could keep it waiting');
  assert.equal(found.length, 0);
});
