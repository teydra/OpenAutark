// 11.1.30: a request to join tells the person on every device that shows it (devices/join-notices.ts), over the real pairing
// flow between simulated PCs (rig.ts). Each PC has a notification service of its own and a phone on it: what its windows,
// its phones, the PC itself and the push services were told is written down here. One ring each, however often the list
// changes; the notice goes wherever the request is answered or its time is over; a device that may not show a request
// hears nothing of it.
// Owns: these assertions only. Never: a real notice, a push service or a phone.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createECDH, randomBytes } from 'node:crypto';
import type { EventMap } from '../../../src/shared/api/events.ts';
import type { RemoteIncoming } from '../../../src/shared/model/remote.ts';
import { joinTag, startJoinNotices } from '../../../src/runtime/devices/join-notices.ts';
import { b64url } from '../../../src/runtime/devices/keys.ts';
import { ownDevice } from '../../../src/runtime/devices/phones/whose.ts';
import { Notifications } from '../../../src/runtime/notify/service.ts';
import { VapidKeys } from '../../../src/runtime/pwa/vapid.ts';
import { decryptPayload } from '../../../src/runtime/pwa/webpush-crypto.ts';
import { DELIVERY_GRACE_MS, REQUEST_TTL_MS } from '../../../src/runtime/remote/request-limits.ts';
import { SettingsStore } from '../../../src/runtime/settings/service.ts';
import { ManualClock, fakeHost, memoryDb, recordingBus, silentLog } from '../devices/fakes.ts';
import { World, acceptOn, codeFor, HandTimers, settle, type Dev } from './rig.ts';

type Note = EventMap['notify'];

/** What one PC told: its windows, the phones on it, its own notices (shown and closed), web push here and to the other PCs. */
interface Ears { window: Note[]; phone: Note[]; pc: string[]; closed: string[]; web: string[]; relayed: string[] }

/** The PC's notifications and join notices, wired as devices/connect.ts wires them, with the person sitting at the PC. */
function ears(dev: Pick<Dev, 'db' | 'bus' | 'clock' | 'numbers' | 'tell'>, online: (id: string) => boolean, timers = new HandTimers()): Ears & { stop(): void } {
  const heard: Ears = { window: [], phone: [], pc: [], closed: [], web: [], relayed: [] };
  const { db, bus, clock } = dev;
  const host = {
    ...fakeHost(),
    notify: async (input: { tag?: string }) => { heard.pc.push(input.tag ?? ''); return true; },
    unnotify: async (tag: string) => { heard.closed.push(tag); },
  };
  const notifications = new Notifications({
    bus, host, clock, log: silentLog, atPc: async () => true, relay: (pushed) => { heard.relayed.push(pushed.tag ?? ''); },
    settings: new SettingsStore({ db, bus, clock, env: { locale: 'en-US', timezone: 'Europe/Berlin' } }),
  });
  notifications.addChannel((pushed) => { heard.web.push(pushed.tag ?? ''); });
  bus.on('notify', (note) => { // who hears it: rpc/server.ts
    if (note.to !== 'phone') heard.window.push(note);
    if (note.to !== 'pc') heard.phone.push(note);
  });
  const notices = startJoinNotices({ bus, clock, db, host, log: silentLog, notifications, numbers: dev.numbers }, {
    online, timers, mine: (id) => ownDevice({ db, numbers: () => dev.numbers }, id),
  });
  dev.tell = notices.tell;
  return Object.assign(heard, { stop: () => notices.stop() });
}
function earsOf(dev: Dev): Ears {
  const { window, phone, pc, closed, web, relayed } = ears(dev, (id) => dev.mesh.online(id));
  return { window, phone, pc, closed, web, relayed };
}

const tags = (notes: Note[], clear: boolean) => notes.filter((note) => Boolean(note.clear) === clear).map((note) => note.tag);
/** Rang and taken back, in the window, on the phone and at the PC itself. */
const rung = (heard: Ears) => [tags(heard.window, false), tags(heard.phone, false), heard.pc];
const gone = (heard: Ears) => [tags(heard.window, true), tags(heard.phone, true), heard.closed];
const thrice = (...list: string[]) => [list, list, list];

const ALPHA = 'http://10.0.0.1:47812', BETA = 'http://10.0.0.2:47812';

/** Alpha's company and Beta, linked; from now on only `holder` answers codes, so it holds every request. */
async function pair(join: 'own' | 'member', holder: 'Alpha' | 'Beta') {
  const world = new World({ realNumbers: true });
  const a = await world.add('Alpha', ALPHA);
  await settle();
  const b = await world.add('Beta', BETA, { setUp: false });
  await world.ask(b, join === 'own' ? a.company.ids().myId! : a.company.ids().companyId!, join === 'own' ? undefined : 'Bea');
  void acceptOn(a, a.remote.state().incoming[0]!.id);
  await settle(20);
  assert.ok(a.mesh.online(b.identity.deviceId), 'linked');
  assert.equal(a.numbers.self()!.user === b.numbers.self()!.user, join === 'own', 'one person, or two');
  const quiet = holder === 'Alpha' ? b : a;
  quiet.findable = false;
  quiet.remote.refresh();
  return { world, a, b, onA: earsOf(a), onB: earsOf(b) };
}

let next = 3;
/** A new PC asks with this code; its request as `holder` holds it. */
async function newcomer(world: World, holder: Dev, code: string, name?: string): Promise<{ dev: Dev; row: RemoteIncoming }> {
  const before = new Set(holder.remote.state().incoming.map((row) => row.id));
  const dev = await world.add(`New ${next}`, `http://10.0.0.${next++}:47812`, { setUp: false });
  await world.ask(dev, code, name);
  await settle();
  const row = holder.remote.state().incoming.find((entry) => !before.has(entry.id) && !entry.via);
  assert.ok(row, 'the request is held there');
  return { dev, row };
}

/** A request's whole time passes at this PC: its clock moves on, then the timers set for that long fire. */
function runOut(dev: Dev): void {
  const { pending } = (dev.remote as unknown as { deps: { timers: HandTimers } }).deps.timers;
  dev.clock.advance(REQUEST_TTL_MS);
  for (const [id, { fn, ms }] of [...pending]) if (ms === REQUEST_TTL_MS && pending.delete(id)) fn();
}

/** A browser of this PC's person that takes its web push: the PC's push key and the subscription; `read` opens what came. */
async function browser(dev: Dev) {
  await VapidKeys.load({ db: dev.db, host: fakeHost(), clock: dev.clock });
  const keys = createECDH('prime256v1'), auth = randomBytes(16);
  keys.generateKeys();
  const endpoint = `https://fcm.googleapis.com/fcm/send/${dev.name}`;
  const data = { endpoint, keys: { p256dh: b64url(keys.getPublicKey()), auth: b64url(auth) } };
  dev.db.run('INSERT INTO push_subscriptions (id, device_id, endpoint, data, created_at) VALUES (?, NULL, ?, ?, 1)', [`ps_${dev.name}`, endpoint, JSON.stringify(data)]);
  return { name: dev.name, endpoint, read: (body: Uint8Array): unknown => JSON.parse(decryptPayload(body, keys.getPrivateKey(), auth).toString()) };
}

test('a request at one PC rings once on it, on the other PC and on the phone of each – at once, with the person at both', async () => {
  const { world, a, b, onA, onB } = await pair('own', 'Alpha');
  const { dev, row } = await newcomer(world, a, a.company.ids().companyId!, 'Cid');
  const tag = joinTag(row.id);
  assert.deepEqual(rung(onA), thrice(tag), 'the PC that holds it, and its phone');
  assert.deepEqual(rung(onB), thrice(tag), 'the other PC, and its phone');
  assert.deepEqual([onA.web, onA.relayed], [[tag], [tag]], 'browsers: the holder pushes to its own and to those of the other PC');
  assert.deepEqual([onB.web, onB.relayed], [[], []], 'so the other PC pushes to none of them a second time');
  const code = codeFor(a, row.id);
  assert.equal(code, dev.remote.state().outgoing!.code);
  for (const note of [onA.phone[0]!, onB.phone[0]!]) {
    assert.ok(!JSON.stringify(note).includes(code), 'the code stands on the new device alone, no notice names it');
    assert.deepEqual([note.kind, note.toast, note.push, note.route], ['important', true, true, '#/settings/devices']);
    assert.ok(note.closeAfterMs! > 0 && note.closeAfterMs! <= REQUEST_TTL_MS + DELIVERY_GRACE_MS, 'it stands as long as the request');
  }

  const before = JSON.stringify(b.remote.state().incoming);
  await dev.remote.joinAs('Cid C.');
  await settle();
  assert.notEqual(JSON.stringify(b.remote.state().incoming), before, 'the list changed and went out again');
  assert.deepEqual([rung(onA), rung(onB)], [thrice(tag), thrice(tag)], 'no second ring');
  assert.deepEqual([gone(onA), gone(onB)], [thrice(), thrice()], 'and nothing taken back while it is open');
});

test('answered on one device, the notice goes on every device; the next request rings again', async () => {
  const { world, a, b, onA, onB } = await pair('own', 'Alpha');
  const first = await newcomer(world, a, a.company.ids().companyId!, 'Cid');
  a.remote.decide(first.row.id, false);
  await settle(20);
  const one = joinTag(first.row.id);
  assert.deepEqual([gone(onA), gone(onB)], [thrice(one), thrice(one)], 'declined at the holder');
  const back = onB.phone.find((note) => note.clear)!;
  assert.deepEqual([back.taskId, back.toast, back.title], [first.row.id, false, ''], 'the phone app closes it by its id and shows nothing');

  const second = await newcomer(world, a, a.company.ids().companyId!, 'Dora');
  await acceptOn(b, second.row.id);
  await settle(20);
  assert.equal(second.dev.remote.state().outgoing?.status, 'accepted');
  const two = joinTag(second.row.id);
  assert.deepEqual([rung(onA), rung(onB)], [thrice(one, two), thrice(one, two)], 'one ring per request');
  assert.deepEqual([gone(onA), gone(onB)], [thrice(one, two), thrice(one, two)], 'accepted on the other PC');
});

test('a device that may not show a request gets neither its row nor its notice', async () => {
  const { world, a, b, onA, onB } = await pair('member', 'Beta');
  const own = await newcomer(world, b, b.company.ids().myId!);
  assert.equal(own.row.kind, 'personal');
  assert.deepEqual(rung(onB), thrice(joinTag(own.row.id)), 'Bea hears of her new device');
  assert.equal(a.remote.state().incoming.length, 0, 'no row at another person\'s PC');
  b.remote.decide(own.row.id, false);
  await settle(20);
  assert.deepEqual(onA, { window: [], phone: [], pc: [], closed: [], web: [], relayed: [] }, 'and not a word of it, neither its ring nor its end');

  const joins = await newcomer(world, b, a.company.ids().companyId!, 'Cid');
  const tag = joinTag(joins.row.id);
  assert.deepEqual(rung(onA), thrice(tag), 'a request every device of the company shows does ring there');
  assert.deepEqual([onA.web, onA.relayed], [[tag], []], 'also in the browsers of that PC: Bea\'s PC does not reach them');
});

test('two PCs of a member: each pushes to its own browsers itself', async () => {
  const { world, a, b, onB } = await pair('member', 'Beta');
  const { dev: c, row } = await newcomer(world, b, b.company.ids().myId!);
  await acceptOn(b, row.id);
  await settle(20);
  assert.ok(c.mesh.online(b.identity.deviceId), 'Bea\'s second PC is linked');
  assert.equal(c.numbers.self()!.user, b.numbers.self()!.user, 'as hers');
  assert.ok(ownDevice({ db: c.db, numbers: () => c.numbers }, b.identity.deviceId), 'and knows her first one as hers');
  c.findable = false;
  c.remote.refresh();
  const onC = earsOf(c);

  const joins = await newcomer(world, b, a.company.ids().companyId!, 'Cid');
  const tag = joinTag(joins.row.id);
  assert.deepEqual(rung(onC), thrice(tag), 'it rings at the second PC too');
  assert.deepEqual(onB.web.filter((entry) => entry === tag), [tag], 'the holder pushes to its own browsers');
  assert.deepEqual([onC.web, onC.relayed], [[tag], []], 'and the second PC to its own: the holder does not reach a member\'s');
});

test('answered, the web push is taken back once, by the PC that sent it; past the request\'s time there is nothing to take back', async () => {
  const { world, a, b, onA, onB } = await pair('own', 'Alpha');
  const browsers = [await browser(a), await browser(b)];
  const sent: unknown[] = [];
  const real = globalThis.fetch;
  globalThis.fetch = (async (url: string, init: { body: Uint8Array }) => {
    const to = browsers.find((entry) => entry.endpoint === url)!;
    sent.push([to.name, to.read(init.body)]);
    return { ok: true, status: 201 };
  }) as unknown as typeof fetch;
  try {
    const answered = await newcomer(world, a, a.company.ids().companyId!, 'Cid');
    const one = joinTag(answered.row.id);
    assert.deepEqual([onA.web, onB.web], [[one], []], 'the holder pushed, the other PC did not');
    assert.deepEqual(sent, [], 'nothing taken back while it is open');
    a.remote.decide(answered.row.id, false);
    await settle(20);
    assert.deepEqual(sent, [['Alpha', { clear: one }]], 'one push takes it back, from the PC that pushed');

    const late = await newcomer(world, a, a.company.ids().companyId!, 'Dora');
    const two = joinTag(late.row.id);
    assert.deepEqual([onA.web, onB.web], [[one, two], []]);
    runOut(a);
    await settle(20);
    assert.deepEqual(gone(onA), thrice(one, two), 'its time is over and the notice is gone');
    assert.deepEqual(sent.slice(1), [], 'a push closes by itself then: no second one');
  } finally {
    globalThis.fetch = real;
  }
});

test('a request nobody answers takes its notice back when its time is over, once on each PC', async () => {
  const { world, a, b, onA, onB } = await pair('own', 'Alpha');
  const { row } = await newcomer(world, a, a.company.ids().companyId!, 'Cid');
  const tag = joinTag(row.id);
  runOut(b);
  assert.deepEqual(gone(onB), thrice(tag), 'the other PC goes by its own clock');
  assert.deepEqual(gone(onA), thrice(), 'which says nothing about the holder\'s');
  runOut(a);
  assert.deepEqual(gone(onA), thrice(tag), 'the holder');
  await settle(20);
  assert.deepEqual([gone(onA), gone(onB)], [thrice(tag), thrice(tag)], 'once each, also when the holder\'s list has gone out');
  assert.deepEqual([rung(onA), rung(onB)], [thrice(tag), thrice(tag)], 'and no second ring');
});

test('a link that goes is no answer: the notice stays, does not ring again when the link is back, and goes with the answer', async () => {
  const { world, a, b, onB } = await pair('own', 'Alpha');
  const { row } = await newcomer(world, a, a.company.ids().companyId!, 'Cid');
  const tag = joinTag(row.id);
  (await b.mesh.connect(a.identity.deviceId)).channel.close();
  await settle();
  assert.equal(b.mesh.online(a.identity.deviceId), false);
  assert.equal(b.remote.state().incoming.length, 0, 'the row went with the link');
  assert.deepEqual([rung(onB), gone(onB)], [thrice(tag), thrice()], 'its notice did not');
  for (const pc of [a, b]) pc.mesh.reconnect();
  await settle(20);
  assert.deepEqual(b.remote.state().incoming.map((entry) => entry.id), [row.id], 'the row is back');
  assert.deepEqual([rung(onB), gone(onB)], [thrice(tag), thrice()], 'without a second ring');
  a.remote.decide(row.id, false);
  await settle(20);
  assert.deepEqual(gone(onB), thrice(tag));
});

/** A PC that only hears lists of requests held by another one. */
function listener(online: () => boolean) {
  const clock = new ManualClock();
  const timers = new HandTimers();
  const dev = { db: memoryDb(), bus: recordingBus().bus, clock, numbers: undefined } as unknown as Dev;
  const heard = ears(dev, online, timers);
  const row = (id: string, left: number): RemoteIncoming => ({ id, kind: 'company', deviceKind: 'pc', deviceId: 'dev_new', name: 'New', fingerprint: 'f'.repeat(64), expiresAt: clock.now() + left, via: { deviceId: 'dev_other', name: 'Other' } });
  const say = (...incoming: RemoteIncoming[]) => dev.bus.emit('remote.updated', { incoming } as unknown as EventMap['remote.updated']);
  /** So much time passes, and what was set for it happens. */
  const pass = (ms: number) => { clock.advance(ms); for (const [id, timer] of [...timers.pending]) if ((timer.ms -= ms) <= 0 && timers.pending.delete(id)) timer.fn(); };
  return { heard, row, say, pass, timers, clock };
}

test('the link goes and does not come back: the notice goes when the request is over, also at the PC itself, which closes none by its own', () => {
  let linked = true;
  const { heard, row, say, pass, timers } = listener(() => linked);
  const [tag, open] = [joinTag('rr_1'), row('rr_1', 60_000)];
  say(open);
  linked = false;
  say();
  pass(20_000);
  linked = true;
  say(open);
  assert.equal(timers.pending.size, 0, 'the row is back: it goes with the answer again');
  linked = false;
  say();
  say();
  assert.equal(timers.pending.size, 1);
  pass(39_999);
  assert.deepEqual([rung(heard), gone(heard)], [thrice(tag), thrice()], 'the request can still be answered');
  pass(1);
  assert.deepEqual([gone(heard), timers.pending.size], [thrice(tag), 0]);
  say();
  assert.deepEqual(gone(heard), thrice(tag), 'once');
});

for (const [what, left] of [['earlier', 10_000], ['later', 90_000]] as const) {
  test(`the request comes back with ${what === 'earlier' ? 'an earlier' : 'a later'} end and its link goes again: the notice goes at that end, once`, () => {
    let linked = true;
    const { heard, row, say, pass, timers } = listener(() => linked);
    const tag = joinTag('rr_1');
    say(row('rr_1', 60_000));
    linked = false;
    say();
    pass(20_000);
    linked = true;
    say(row('rr_1', left));
    linked = false;
    say();
    pass(left - 1);
    assert.deepEqual(gone(heard), thrice(), 'it can still be answered');
    pass(1);
    assert.deepEqual([gone(heard), timers.pending.size], [thrice(tag), 0]);
    pass(100_000);
    say();
    assert.deepEqual([rung(heard), gone(heard)], [thrice(tag), thrice(tag)]);
  });
}

test('the PC slept through the end: the next list takes the notice back, and no timer is left for after the stop', () => {
  let linked = true;
  const { heard, row, say, timers, clock } = listener(() => linked);
  say(row('rr_1', 60_000));
  linked = false;
  say();
  clock.advance(60_000 + REQUEST_TTL_MS + 1); // no timer ran
  say();
  assert.deepEqual([gone(heard), timers.pending.size], [thrice(joinTag('rr_1')), 0]);
  heard.stop();
  assert.deepEqual([gone(heard), timers.pending.size], [thrice(joinTag('rr_1')), 0]);
});

test('Autark stops while a request waits for its end: no timer is left, and nothing more is told', () => {
  let linked = true;
  const { heard, row, say, pass, timers } = listener(() => linked);
  say(row('rr_1', 60_000));
  linked = false;
  say();
  assert.equal(timers.pending.size, 1);
  heard.stop();
  assert.equal(timers.pending.size, 0);
  pass(60_000);
  assert.deepEqual(gone(heard), thrice());
});

test('a request whose time is over does not ring', () => {
  const { heard, row, say } = listener(() => true);
  say(row('rr_1', 0));
  assert.deepEqual(rung(heard), thrice(), 'too late to answer');
  say(row('rr_2', 1000), row('rr_2', 1000));
  assert.deepEqual(rung(heard), thrice(joinTag('rr_2')));
});
