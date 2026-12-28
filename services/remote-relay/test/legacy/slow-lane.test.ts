// The slow lane (23.12.2026): whoever needs the tunnel is never cut off by the daily budget of a device or an address. Past
// it the tunnels stay open and new ones open as usual, but all devices past their budget share one small, fixed rate. The
// lane's own sums run on a clock of the test (SlowLane); what a device notices is tested with real sockets: a small message
// beside a big file, a sender that pushes hard for longer than the keepalive, the clients' own checks of the connection.
// Whether something waits for the lane does not depend on how fast the machine is: there the relay's clock stands still, so
// the lane gives nothing, and what arrives all the same did not wait for it.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { createRelay, type RelayOptions } from '../../src/legacy/relay.ts';
import { DEFAULT_LIMITS, limitsFromEnv, type Limits } from '../../src/legacy/limits.ts';
import { LANE_SPARE, SMALL_FRAME, SlowLane } from '../../src/legacy/slow-lane.ts';
import { connect, device, settle, type Client } from './clients.ts';

const FAST = 1024 * 1024 * 1024;

/** A tunnel frame of `size` payload bytes that starts with its own number. */
function frame(tid: number, size: number, number = 0): Buffer {
  const out = Buffer.alloc(5 + size, 7);
  out.writeUInt32BE(tid, 0);
  out[4] = 0;
  out.writeUInt32BE(number, 5);
  return out;
}
const numberOf = (raw: Buffer) => raw.readUInt32BE(5);
const tidOf = (raw: Buffer) => raw.readUInt32BE(0);
const bytesAt = (client: Client, tid?: number) => client.binary.filter((raw) => tid === undefined || tidOf(raw) === tid).reduce((sum, raw) => sum + raw.length, 0);

async function start(t: TestContext, limits: Partial<Limits>, options: Partial<RelayOptions> = {}) {
  const relay = await createRelay({ port: 0, host: '127.0.0.1', trustProxy: true, limits: { bytesPerSecond: FAST, ...limits }, ...options });
  t.after(() => relay.close());
  return relay;
}

/** A relay whose clock the test moves; until then no time passes for the lane. */
async function stopped(t: TestContext, limits: Partial<Limits>, at = '2026-12-23T08:00:00Z') {
  const clock = { at: Date.parse(at) };
  return { clock, relay: await start(t, limits, { now: () => clock.at }) };
}

/** Devices that all pinned each other, each at an address of its own (`from`: the same one for several). */
async function group(t: TestContext, port: number, from: string[]): Promise<Client[]> {
  const devices = from.map(() => device());
  const clients: Client[] = [];
  for (const [index, me] of devices.entries()) {
    const client = await connect(port, { me, peers: devices.filter((each) => each !== me).map((each) => each.fp), headers: { 'x-forwarded-for': from[index] } });
    await client.next('ready');
    clients.push(client);
  }
  t.after(() => { for (const client of clients) client.ws.terminate(); });
  return clients;
}

let refs = 1;
async function tunnel(from: Client, to: Client): Promise<{ tid: number; held?: string }> {
  const ref = refs++;
  from.send({ t: 'open', ref, to: to.fp });
  const opened = await from.next('opened', (each) => each.ref === ref);
  await to.next('incoming', (each) => each.tid === opened.tid);
  return { tid: opened.tid, held: opened.held };
}

async function until(done: () => boolean, ms = 5_000): Promise<number> {
  const began = performance.now();
  while (!done()) {
    if (performance.now() - began > ms) throw new Error('not in time');
    await settle(5);
  }
  return performance.now() - began;
}

// ---------------------------------------------------------------- the lane's sums, on the test's clock

const LANE = { slowBytesPerSecond: 16_000, slowBytesPerSecondTotal: 24_000, slowBurstBytes: 512 * 1024 };

/** Every member sends frames of `size` whenever the lane lets it, for `seconds`; the bytes each one got through. */
function push(lane: SlowLane, clock: { at: number }, members: string[], size: number, seconds: number): Map<string, number> {
  const sent = new Map(members.map((key) => [key, 0]));
  for (let step = 0; step < seconds * 2; step++) {
    clock.at += 500;
    for (const key of members) while (lane.ready(key, size)) { lane.spend(key, size); sent.set(key, sent.get(key)! + size); }
  }
  return sent;
}

test('one device alone gets its own rate, several share the rate of the lane evenly', () => {
  const clock = { at: Date.parse('2026-12-23T08:00:00Z') };
  const alone = push(new SlowLane(LANE, () => clock.at), clock, ['k:a'], 60_000, 600);
  assert.ok(alone.get('k:a')! > 16_000 * 600 * 0.98 && alone.get('k:a')! <= 16_000 * 600 + 60_000, `alone ${alone.get('k:a')}`);

  const shared = push(new SlowLane(LANE, () => clock.at), clock, ['k:a', 'k:b', 'k:c', 's:d'], 60_000, 600);
  for (const [key, bytes] of shared) assert.ok(bytes > 6_000 * 600 * 0.95 && bytes < 6_000 * 600 * 1.05 + 60_000, `${key} ${bytes}`);
});

test('all devices past their budget together never send more than the fixed part of the total: a whole day, 200 devices, always new ones', () => {
  const clock = { at: Date.parse('2026-12-23T00:00:00Z') };
  const lane = new SlowLane(LANE, () => clock.at);
  const most = 24_000 * 86_400 + LANE_SPARE * LANE.slowBurstBytes + 65_536;
  let sent = 0;
  for (let step = 0; step < 17_279; step++) {
    clock.at += 5_000;
    // 200 devices that never stop, and a new one every five minutes: what each may send at its start does not add up
    for (const key of [`k:${step % 200}`, `k:${(step * 7) % 200}`, `k:new${Math.floor(step / 60)}`]) while (lane.ready(key, 60_000)) { lane.spend(key, 60_000); sent += 60_000; }
  }
  assert.ok(sent > most * 0.9, `${sent}: the lane is used`);
  assert.ok(sent <= most, `${sent} of at most ${most}`);
  assert.ok(most < DEFAULT_LIMITS.tunnelBytesPerDayTotal * 0.2, 'under a fifth of the total of the day');
});

test('a small message goes before its turn, but not so much that the big ones stand still', () => {
  const clock = { at: Date.parse('2026-12-23T08:00:00Z') };
  const lane = new SlowLane(LANE, () => clock.at);
  assert.equal(lane.ready('k:a', 60_000), true);
  lane.spend('k:a', 60_000);
  assert.equal(lane.ready('k:a', 60_000), false, 'a big one waits for its turn');
  assert.equal(lane.ready('k:a', SMALL_FRAME), true, 'a small one does not');
  let small = 0;
  let big = 0;
  for (let step = 0; step < 1200; step++) {
    clock.at += 500;
    while (lane.ready('k:a', 60_000)) { lane.spend('k:a', 60_000); big += 60_000; }
    while (lane.ready('k:a', 1_000)) { lane.spend('k:a', 1_000); small += 1_000; }
  }
  assert.ok(big > 16_000 * 600 * 0.4, `big ${big}`);
  assert.ok(small > 16_000 * 600 * 0.4, `small ${small}`);
});

test('a device that was quiet has a reserve: an opened chat goes out at once', () => {
  const clock = { at: Date.parse('2026-12-23T08:00:00Z') };
  const lane = new SlowLane(LANE, () => clock.at);
  lane.spend('k:a', 60_000);
  clock.at += 60_000;
  let sent = 0;
  while (lane.ready('k:a', 60_000)) { lane.spend('k:a', 60_000); sent += 60_000; }
  assert.ok(sent >= LANE.slowBurstBytes, `${sent}`);
});

test('a clock set back does not stop the lane', () => {
  const clock = { at: Date.parse('2026-12-23T08:00:00Z') };
  const lane = new SlowLane(LANE, () => clock.at);
  lane.spend('k:a', 60_000);
  clock.at -= 3_600_000;
  assert.equal(lane.ready('k:a', 60_000), false);
  clock.at += 5_000;
  assert.equal(lane.ready('k:a', 60_000), true);
});

// ---------------------------------------------------------------- what the devices notice

test('past the budget of a device its tunnels stay open, new ones open in full, and everything arrives', async (t) => {
  const relay = await start(t, { tunnelBytesPerDay: 100_000, slowBytesPerSecond: 100_000, slowBytesPerSecondTotal: 100_000 });
  const [a, b] = await group(t, relay.port, ['10.0.0.1', '10.0.0.2']);
  const first = await tunnel(a, b);
  for (let number = 0; number < 10; number++) a.ws.send(frame(first.tid, 30_000, number));
  const took = await until(() => b.binary.length === 10);
  assert.deepEqual(b.binary.map(numberOf), [...Array(10).keys()], 'in order');
  assert.ok(took > 1_000, `the part past the budget goes slowly (${took} ms)`);
  assert.equal(a.frames.some((each) => each.t === 'closed'), false);
  const second = await tunnel(a, b);
  assert.equal(second.held, undefined, 'a full tunnel, no signalling one');
  b.ws.send(frame(second.tid, 50_000));
  await until(() => a.binary.length === 1);
});

test('the lane holds its rate for one device and for all of them', async (t) => {
  const relay = await start(t, { tunnelBytesPerDay: 50_000, slowBytesPerSecond: 80_000, slowBytesPerSecondTotal: 120_000, slowBurstBytes: 20_000 });
  const [a, b, c, target] = await group(t, relay.port, ['10.0.0.1', '10.0.0.2', '10.0.0.3', '10.0.0.4']);
  const tids = [];
  for (const each of [a, b, c]) tids.push((await tunnel(each, target)).tid);
  for (const [index, each] of [a, b, c].entries()) for (let number = 0; number < 60; number++) each.ws.send(frame(tids[index], 10_000, number));
  await settle(500);
  const before = tids.map((tid) => bytesAt(target, tid));
  const began = performance.now();
  await settle(4_000);
  const seconds = (performance.now() - began) / 1000;
  const rates = tids.map((tid, index) => (bytesAt(target, tid) - before[index]) / seconds);
  const all = rates.reduce((sum, rate) => sum + rate, 0);
  assert.ok(all < 120_000 * 1.15 && all > 120_000 * 0.8, `together ${Math.round(all)}`);
  for (const rate of rates) assert.ok(rate > 40_000 * 0.7 && rate < 40_000 * 1.35, `each ${rates.map(Math.round)}`);
});

test('beside a big file a small message, a request and the connection check of the same device do not wait, nor does a device within its budget', async (t) => {
  const { clock, relay } = await stopped(t, { tunnelBytesPerDay: 50_000 }); // the lane's own numbers: 16 KB/s
  const [a, pc, phone] = await group(t, relay.port, ['10.0.0.1', '10.0.0.2', '10.0.0.3']);
  const file = await tunnel(a, pc);
  const chat = await tunnel(a, phone);
  for (let number = 0; number < 24; number++) a.ws.send(frame(file.tid, 60_000, number)); // 1.4 MB: one file piece, 90 s of the lane
  await until(() => relay.stats().slowHeldBytes > 22 * 60_000);
  for (let number = 0; number < 5; number++) a.ws.send(frame(chat.tid, 2_000, number));
  await until(() => phone.binary.length === 5);
  const pong = new Promise((resolve) => a.ws.once('pong', resolve));
  a.ws.ping();
  await pong;
  assert.equal((await tunnel(a, phone)).held, undefined);
  const quick = await tunnel(phone, pc);
  for (let number = 0; number < 4; number++) phone.ws.send(frame(quick.tid, 10_000, number));
  await until(() => bytesAt(pc, quick.tid) === 4 * 10_005);
  const pieces = () => pc.binary.filter((raw) => tidOf(raw) === file.tid).map(numberOf);
  assert.deepEqual(pieces(), [0, 1], 'the frame that used up the budget and the first one of the lane; the others wait');
  clock.at += 10_000;
  await until(() => pieces().length > 2);
  assert.deepEqual(pieces().slice(0, 3), [0, 1, 2]);
});

test('a PC that serves several devices has 10 MB under way at once: its messages do not wait for them', async (t) => {
  const { relay } = await stopped(t, { tunnelBytesPerDay: 50_000 }); // the lane's own numbers, its memory too
  const [a, pc, phone] = await group(t, relay.port, ['10.0.0.1', '10.0.0.2', '10.0.0.3']);
  const file = await tunnel(a, pc);
  const chat = await tunnel(a, phone);
  for (let number = 0; number < 170; number++) a.ws.send(frame(file.tid, 60_000, number));
  for (let number = 0; number < 5; number++) a.ws.send(frame(chat.tid, 2_000, number));
  await until(() => phone.binary.length === 5);
  assert.equal(pc.binary.length, 2);
});

test('all that waits has one bound: many senders that push hard leave room for a device that comes later', async (t) => {
  const { relay } = await stopped(t, { tunnelBytesPerDay: 50_000, slowHeldBytes: 2_000_000 });
  const clients = await group(t, relay.port, ['10.0.0.1', '10.0.0.2', '10.0.0.3', '10.0.0.4', '10.0.0.5', '10.0.0.6', '10.0.0.7', '10.0.0.8']);
  const target = clients.pop()!;
  const late = clients.pop()!;
  for (const each of clients) { const { tid } = await tunnel(each, target); for (let number = 0; number < 50; number++) each.ws.send(frame(tid, 60_000, number)); } // 18 MB
  await until(() => relay.stats().slowHeldBytes > 1_000_000);
  const file = await tunnel(late, target);
  for (let number = 0; number < 3; number++) late.ws.send(frame(file.tid, 60_000, number));
  const chat = await tunnel(late, target);
  late.ws.send(frame(chat.tid, 2_000));
  await until(() => bytesAt(target, chat.tid) > 0);
  const held = relay.stats().slowHeldBytes; // nothing goes out, so it only grew until now
  assert.ok(held <= 2_000_000, `held ${held} of 21 MB`);
});

test('a sender that pushes far more than the lane takes, longer than the keepalive, to a slow receiver: both stay, nothing is lost or out of order, the server keeps little', async (t) => {
  const relay = await start(t, { tunnelBytesPerDay: 100_000, slowBytesPerSecond: 1_500_000, slowBytesPerSecondTotal: 1_500_000, slowBurstBytes: 300_000, slowHeldBytes: 1_500_000, pingIntervalMs: 1_000, lowBufferedBytes: 100_000 });
  const [a, b] = await group(t, relay.port, ['10.0.0.1', '10.0.0.2']);
  const { tid } = await tunnel(a, b);
  const count = 200; // 12 MB, about 8 s of this lane: 8 keepalive rounds
  let pushed = 0;
  for (; pushed < count; pushed++) a.ws.send(frame(tid, 60_000, pushed));
  let most = 0;
  const watch = setInterval(() => { most = Math.max(most, relay.stats().slowHeldBytes); if (b.ws.isPaused) b.ws.resume(); else b.ws.pause(); }, 150);
  t.after(() => clearInterval(watch));
  for (let ref = 1; ref <= 5; ref++) a.send({ t: 'find', ref, id: '123456782' }); // requests behind it, and one from the other side in between
  b.send({ t: 'find', ref: 6, id: '123456782' });
  assert.ok(await b.next('found'));
  const took = await until(() => b.binary.length === count, 30_000);
  assert.deepEqual(b.binary.map(numberOf), [...Array(count).keys()]);
  assert.ok(took > 6_000, `at the rate of the lane (${took} ms)`);
  assert.ok(most <= 300_000 + 2 * 65_536, `held at most ${most}`); // a quarter of what is still free: a fifth of the whole
  assert.equal(a.ws.readyState, a.ws.OPEN);
  assert.equal(b.ws.readyState, b.ws.OPEN);
  assert.equal(relay.stats().slowHeldBytes, 0);
  await until(() => a.frames.filter((each) => each.t === 'found').length === 5);
  assert.equal(a.frames.some((each) => each.t === 'error'), false, 'the echoed beats do not use up the rate of its requests');
  t.diagnostic(`12 MB in ${Math.round(took)} ms, held at most ${most} bytes`);
});

test('while the server does not read a sender, the sender hears it is there: the checks of installed apps (2 s any frame, 5 s a pong) keep the connection', async (t) => {
  const relay = await start(t, { tunnelBytesPerDay: 50_000, slowBytesPerSecond: 4_000, slowBytesPerSecondTotal: 4_000, slowHeldBytes: 500_000, pingIntervalMs: 1_000 });
  const [a, b] = await group(t, relay.port, ['10.0.0.1', '10.0.0.2']);
  const { tid } = await tunnel(a, b);
  for (let number = 0; number < 200; number++) a.ws.send(frame(tid, 60_000, number)); // 12 MB at 4 KB/s: one frame in 15 s
  await settle(1_500);
  let longest = 0;
  let last = performance.now();
  a.ws.on('pong', () => { longest = Math.max(longest, performance.now() - last); last = performance.now(); });
  await settle(6_000);
  longest = Math.max(longest, performance.now() - last);
  assert.ok(longest < 2_000, `${Math.round(longest)} ms without a pong`);
  assert.equal(a.ws.readyState, a.ws.OPEN, 'the keepalive ends no connection the server itself holds up');
  assert.ok(b.binary.length < 5);
});

test('a device that is gone while the server does not read it is still noticed', async (t) => {
  const relay = await start(t, { tunnelBytesPerDay: 50_000, slowBytesPerSecond: 100_000, slowBytesPerSecondTotal: 100_000, slowHeldBytes: 500_000, pingIntervalMs: 300 });
  const [a, b] = await group(t, relay.port, ['10.0.0.1', '10.0.0.2']);
  const { tid } = await tunnel(a, b);
  for (let number = 0; number < 5; number++) a.ws.send(frame(tid, 60_000, number));
  await settle(200);
  a.ws.pause(); // from now on it answers no ping
  await until(() => relay.stats().devices === 1, 8_000);
});

test('devices at one address share its budget and its place in the lane; one that used up its own counts for itself', async (t) => {
  const relay = await start(t, { tunnelBytesPerDay: 300_000, slowBytesPerSecond: 60_000, slowBytesPerSecondTotal: 200_000, slowBurstBytes: 20_000 });
  const [big, one, two, target] = await group(t, relay.port, ['10.0.0.1', '10.0.0.1', '10.0.0.1', '10.0.0.2']);
  const tids = [];
  for (const each of [big, one, two]) tids.push((await tunnel(each, target)).tid);
  for (let number = 0; number < 31; number++) big.ws.send(frame(tids[0], 10_000, number));
  await until(() => target.binary.length === 31);
  for (const [index, each] of [big, one, two].entries()) for (let number = 0; number < 60; number++) each.ws.send(frame(tids[index], 10_000, number));
  await settle(700);
  const before = tids.map((tid) => bytesAt(target, tid));
  await settle(3_000);
  const [own, first, second] = tids.map((tid, index) => (bytesAt(target, tid) - before[index]) / 3);
  assert.ok(own > 60_000 * 0.7 && own < 60_000 * 1.3, `the one over its own budget ${Math.round(own)}`);
  assert.ok(first + second > 60_000 * 0.7 && first + second < 60_000 * 1.3, `the others together ${Math.round(first)} + ${Math.round(second)}`);
  assert.ok(first > 15_000 && second > 15_000, `in turns ${Math.round(first)}, ${Math.round(second)}`);
});

test('the total of the day stays the end: what the slow lane sends counts in it, and past it the tunnels close', async (t) => {
  const relay = await start(t, { tunnelBytesPerDay: 50_000, tunnelBytesPerDayTotal: 300_000, slowBytesPerSecond: 400_000, slowBytesPerSecondTotal: 400_000 });
  const [a, b] = await group(t, relay.port, ['10.0.0.1', '10.0.0.2']);
  const { tid } = await tunnel(a, b);
  for (let number = 0; number < 10; number++) { a.ws.send(frame(tid, 40_000, number)); await settle(20); }
  assert.equal((await a.next('closed')).code, 'quota');
  assert.ok(bytesAt(b) <= 300_000, `${bytesAt(b)} passed on`);
  assert.equal((await tunnel(a, b)).held, 'quota', 'then only a signalling tunnel, as before');
  assert.equal(relay.stats().slowHeldBytes, 0, 'nothing of the closed tunnel is kept');
});

test('what a device sent before it closed a tunnel still arrives, then the close; a tunnel the other end closes leaves nothing behind', async (t) => {
  const relay = await start(t, { tunnelBytesPerDay: 50_000, slowBytesPerSecond: 200_000, slowBytesPerSecondTotal: 200_000 });
  const [a, b] = await group(t, relay.port, ['10.0.0.1', '10.0.0.2']);
  const first = await tunnel(a, b);
  for (let number = 0; number < 6; number++) a.ws.send(frame(first.tid, 60_000, number));
  a.send({ t: 'close', tid: first.tid });
  await b.next('closed', (each) => each.tid === first.tid);
  assert.deepEqual(b.binary.map(numberOf), [0, 1, 2, 3, 4, 5]);

  const second = await tunnel(a, b);
  for (let number = 0; number < 10; number++) a.ws.send(frame(second.tid, 60_000, number));
  await until(() => relay.stats().slowHeldBytes > 0);
  b.send({ t: 'close', tid: second.tid });
  await a.next('closed', (each) => each.tid === second.tid);
  assert.deepEqual([relay.stats().slowHeldBytes, relay.stats().tunnels], [0, 0]);
});

test('at midnight the budgets are new: what waits goes out first and in order, and past the new budget the lane goes on', async (t) => {
  const { clock, relay } = await stopped(t, { tunnelBytesPerDay: 100_000 }, '2026-12-23T23:59:59.900Z');
  const [a, b] = await group(t, relay.port, ['10.0.0.1', '10.0.0.2']);
  const { tid } = await tunnel(a, b);
  for (let number = 0; number < 12; number++) a.ws.send(frame(tid, 30_000, number));
  await until(() => relay.stats().slowHeldBytes > 7 * 30_000);
  assert.equal(b.binary.length, 5, 'four in the budget, one in the lane');
  clock.at += 100; // midnight
  await until(() => b.binary.length >= 10);
  await settle(300); // three more looks of the lane
  assert.equal(b.binary.length, 10, 'four in the new budget, one in the lane');
  clock.at += 10_000;
  await until(() => b.binary.length === 12);
  assert.deepEqual(b.binary.map(numberOf), [...Array(12).keys()]);
  assert.equal(relay.stats().slowHeldBytes, 0);
});

test('the health page counts slow tunnels and budgets, and names nobody', async (t) => {
  const relay = await start(t, { tunnelBytesPerDay: 50_000 });
  const [a, b, c] = await group(t, relay.port, ['10.0.0.1', '10.0.0.2', '10.0.0.3']);
  const { tid } = await tunnel(a, b);
  await tunnel(b, c);
  const fresh = relay.stats();
  assert.deepEqual([fresh.slowTunnels, fresh.slowBytesToday, fresh.budgetsReachedToday], [0, 0, 0]);
  for (let number = 0; number < 2; number++) a.ws.send(frame(tid, 60_000, number));
  await until(() => b.binary.length === 2);
  const text = await (await fetch(`http://127.0.0.1:${relay.port}/healthz`)).text();
  const health = JSON.parse(text);
  assert.equal(health.slowTunnels, 1);
  assert.equal(health.slowBytesToday, 60_005);
  assert.equal(health.budgetsReachedToday, 2, 'its own and the one of its address');
  assert.equal(text.includes(a.fp) || text.includes('10.0.0.1'), false);
});

test('environment: the numbers of the slow lane have names too, and good values without any', () => {
  const limits = limitsFromEnv({ RELAY_SLOW_BYTES_PER_SECOND: '1000', RELAY_SLOW_BYTES_PER_SECOND_TOTAL: '2000', RELAY_SLOW_BURST_BYTES: '3000', RELAY_SLOW_HELD_BYTES: '4000' });
  assert.deepEqual([limits.slowBytesPerSecond, limits.slowBytesPerSecondTotal, limits.slowBurstBytes, limits.slowHeldBytes], [1000, 2000, 3000, 4000]);
  const usual = limitsFromEnv({});
  assert.deepEqual([usual.slowBytesPerSecond, usual.slowBytesPerSecondTotal, usual.slowBurstBytes, usual.slowHeldBytes], [16_000, 24_000, 512 * 1024, 64 * 1024 * 1024]);
});
