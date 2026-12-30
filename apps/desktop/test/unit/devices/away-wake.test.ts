// Sicher-Runde 19.11.2026 (D2): honest states and waking a PC whose app is closed.
// - device.bye (src/runtime/devices/away.ts, mesh.ts): a goodbye before a deliberate stop is Device.away on the other PC –
//   kept while the link is down, gone once it is back;
// - the wake (wake.ts, wake-sign.ts, sleeper.ts): a PC announces its wake key, its helper's file pins only my own PCs, and
//   a Wake from a linked own PC reaches the helper on a played direct channel, is checked (signer, freshness, once)
//   and starts the app; anything else is refused, and 4009 ends the helper. A wake a PC sends by itself is marked in its signed
//   text and starts only a company that rests, asked at that wake; one a person closed answers so and stays closed.
// Owns: these assertions only. Never: network, Electron, real timers for the helper.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, existsSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { awayOf, BYE_METHOD, sayBye, storedAway } from '../../../src/runtime/devices/away.ts';
import { DevicesRepo } from '../../../src/runtime/devices/repo.ts';
import { b64url, fromB64url, generateEd25519, rawPublic, signEd25519, verifyEd25519, fingerprintOf } from '../../../src/runtime/devices/keys.ts';
import { PAIR_INFO, TakenKeys, helloText, openJson, sealJson, toBox } from '../../../src/shared/link/index.ts';
import { RtcSocket } from '../../../src/runtime/devices/rendezvous/rtc-socket.ts';
import { Sleeper, type SleeperSocket } from '../../../src/runtime/devices/sleeper.ts';
import { helperWaits, sendWake, wakeFileFor, wakeKey, writeWakeFile, type Waker } from '../../../src/runtime/devices/wake.ts';
import { checkWake, parseWakeFile, signWake, wakeable, WAKE_FILE, WAKE_FRESH_MS, wakeFpOf, type WakeFile } from '../../../src/runtime/devices/wake-sign.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { idOf, linkedPair, settle, statusOf } from './mesh-nodes.ts';

const awayOn = (node: Awaited<ReturnType<typeof linkedPair>>['a'], other: Awaited<ReturnType<typeof linkedPair>>['a']) =>
  node.mesh.list().find((device) => device.id === idOf(other))?.away;

test('device.bye: the other PC keeps why this one went, with its own clock, until the link is back', async () => {
  const { low, high } = await linkedPair();
  high.clock.advance(5_000);
  await low.mesh.bye('quit');
  assert.deepEqual(awayOn(high, low), { reason: 'quit', at: high.clock.now() });
  (await high.mesh.connect(idOf(low))).channel.close(); // the app ends: its link closes
  await settle();
  assert.equal(statusOf(high, low), 'offline');
  assert.equal(awayOn(high, low)?.reason, 'quit', 'kept while the PC is away');
  low.timers.fire(); // the smaller id dials again: the app is back
  await settle();
  assert.equal(statusOf(high, low), 'online');
  assert.equal(awayOn(high, low), undefined, 'gone once the link is back');
});

test('device.bye: an employee\'s PC says goodbye too; a bad reason changes nothing', async () => {
  const { a, b } = await linkedPair({ personOfTower: 'pe_1' });
  await b.mesh.bye('update');
  assert.equal(awayOn(a, b)?.reason, 'update');
  assert.equal(awayOf({ reason: 'gone' }, 1), undefined);
  assert.equal(storedAway({ reason: 'quit', at: 'x' }), undefined);
  assert.deepEqual(storedAway({ reason: 'session-end', at: 7 }), { reason: 'session-end', at: 7 });
  const calls: string[] = [];
  await sayBye([{ call: async (method) => { calls.push(method); throw new Error('closed'); } }], 'quit'); // a failure is no error
  assert.deepEqual(calls, [BYE_METHOD]);
});

test('the wake key: made once, announced in the caps at start, sent to linked PCs', async () => {
  const { a, b } = await linkedPair();
  const key = wakeKey(a.db);
  assert.deepEqual(wakeKey(a.db), key, 'the same key every time');
  a.mesh.start();
  await settle();
  assert.equal(a.mesh.self().caps.wakeKey, key.pub);
  assert.equal(b.mesh.list().find((device) => device.id === idOf(a))?.caps.wakeKey, key.pub);
});

test('the helper\'s file: only my own linked PCs are pinned; none or no meeting server – a file nobody could wake this PC by', async () => {
  const { a, b } = await linkedPair({ personOfTower: 'pe_1' }); // Tower is an employee's PC on Laptop
  const key = wakeKey(a.db);
  const nobody = wakeFileFor({ relay: 'wss://meet.example', key, devices: new DevicesRepo(a.db).list() });
  assert.deepEqual([nobody.pins, wakeable(nobody)], [[], false], 'an employee\'s PC does not wake mine');
  const own = wakeFileFor({ relay: 'wss://meet.example', key, devices: new DevicesRepo(b.db).list() });
  assert.deepEqual(own?.pins, [{ fp: a.identity.fingerprint, pub: b64url(a.identity.publicKey) }]);
  const noServer = wakeFileFor({ relay: undefined, key, devices: new DevicesRepo(b.db).list() });
  assert.deepEqual(['relay' in noServer, noServer.pins.length, wakeable(noServer), wakeable(own)], [false, own.pins.length, false, true]);
  for (const file of [nobody, noServer]) assert.deepEqual(parseWakeFile(JSON.stringify(file)), file, 'a file nobody could wake it by still counts');
  for (const relay of [null, '', 'https://meet.example', 7]) assert.equal(parseWakeFile(JSON.stringify({ ...own, relay })), undefined, 'a broken address is no missing one');
  const dir = mkdtempSync(path.join(os.tmpdir(), 'wake-'));
  try {
    assert.equal(writeWakeFile(dir, own), true);
    assert.deepEqual(parseWakeFile(readFileSync(path.join(dir, WAKE_FILE), 'utf8')), own);
    assert.equal(writeWakeFile(dir, undefined), false);
    assert.equal(existsSync(path.join(dir, WAKE_FILE)), false, 'removed');
  } finally { rmSync(dir, { recursive: true, force: true }); }
  assert.equal(parseWakeFile('{"v":1,"relay":"wss://x","key":{"pub":"a","pkcs8":"b"},"pins":[]}'), undefined);
});

test('checkWake: the pinned signer, this session, fresh and once', () => {
  const signer = generateEd25519();
  const pub = b64url(rawPublic(signer.publicKey));
  const fp = fingerprintOf(rawPublic(signer.publicKey));
  const pins = [{ fp, pub }];
  const session = { wakeFp: 'f'.repeat(64), box: b64url(randomBytes(32)) };
  const sign = (data: Uint8Array) => signEd25519(signer.privateKey, data);
  const body = signWake(sign, session.wakeFp, session.box, 1_000_000, b64url(randomBytes(18)));
  const seen = new Set<string>();
  assert.equal(checkWake(body, 'e'.repeat(64), pins, session, 1_000_000, seen), false, 'from a key that is not pinned');
  assert.equal(checkWake(body, fp, pins, { ...session, box: b64url(randomBytes(32)) }, 1_000_000, seen), false, 'another session');
  assert.equal(checkWake(body, fp, pins, session, 1_000_000 + WAKE_FRESH_MS + 1, seen), false, 'too old');
  assert.equal(checkWake({ ...body, at: body.at + 1 }, fp, pins, session, 1_000_000, seen), false, 'the time is signed');
  assert.equal(checkWake(body, fp, pins, session, 1_000_000, seen), true);
  assert.equal(checkWake(body, fp, pins, session, 1_000_000, seen), false, 'once');
});

test('checkWake: that a PC asks by itself is signed – nobody on the way adds or takes the mark', () => {
  const signer = generateEd25519();
  const pub = b64url(rawPublic(signer.publicKey));
  const fp = fingerprintOf(rawPublic(signer.publicKey));
  const session = { wakeFp: 'f'.repeat(64), box: b64url(randomBytes(32)) };
  const signed = (auto: boolean) => signWake((data) => signEd25519(signer.privateKey, data), session.wakeFp, session.box, 1_000_000, b64url(randomBytes(18)), auto);
  const check = (body: unknown) => checkWake(body, fp, [{ fp, pub }], session, 1_000_000, new Set());
  const marked = signed(true);
  const plain = signed(false);
  assert.equal(marked.auto, true);
  assert.equal('auto' in plain, false, 'a person\'s start goes out as every version knows it');
  assert.equal(check(marked), true);
  assert.equal(check(plain), true);
  const { auto: _mark, ...stripped } = marked;
  assert.equal(check(stripped), false, 'taken off – also what a helper from before the mark makes of it: it starts nothing');
  assert.equal(check({ ...plain, auto: true }), false, 'put on');
});

/** A helper on a played meeting server: hello, ready, introduction. Only the data channel carries the sealed request. */
async function playedHelper(file: WakeFile, now: () => number, gone?: () => boolean, rests?: () => boolean) {
  const sent: Array<Record<string, unknown>> = [];
  let sockets = 0, closed = 0;
  const listeners = new Map<string, (...args: unknown[]) => void>();
  const socket: SleeperSocket = {
    on: ((event: string, listener: (...args: unknown[]) => void) => { listeners.set(event, listener); }) as SleeperSocket['on'],
    send: (data) => { sent.push(JSON.parse(data) as Record<string, unknown>); },
    close: () => { closed++; },
    terminate: () => { terminated++; },
  };
  let terminated = 0;
  const timers: Array<{ fn: () => void; ms: number }> = [];
  const started: number[] = [];
  let exited = 0;
  let receive!: (message: string | Buffer) => void;
  const replies: Array<Record<string, unknown>> = [];
  const sleeper = new Sleeper({
    rtc: {
      stop: () => {},
      answer: (_from, { reply, accept }) => {
        if (!reply('direct answer')) return;
        accept(new RtcSocket({
          bufferedAmount: 0, close() {}, stateChanged: { subscribe() {} },
          onMessage: { subscribe(listener) { receive = listener; } },
          send(data) { replies.push(JSON.parse(data.toString())); },
        }));
      },
    },
    file, socket: () => { sockets++; return socket; }, startApp: () => started.push(now()), exit: () => { exited++; }, now, gone, rests,
    timers: { set: (fn, ms) => { timers.push({ fn, ms }); return timers.length; }, clear: () => undefined },
  });
  sleeper.start();
  if (!sockets) return { sockets: () => sockets, exited: () => exited } as never; // ended before its first connection
  const frame = (value: Record<string, unknown>) => listeners.get('message')!(Buffer.from(JSON.stringify(value)), false);
  /** The next frame the helper sends (its box key and seal are asynchronous WebCrypto, identity-sync P3). */
  const next = async () => { for (let i = 0; i < 400 && !sent.length; i++) await new Promise((resolve) => setTimeout(resolve, 5)); return sent.shift()!; };
  frame({ t: 'challenge', n: 'n1' });
  const hello = await next();
  frame({ t: 'ready', directOnly: true, fp: wakeFpOf(file.key.pub), online: [] });
  const direct = (from: string, message: Record<string, unknown>) => {
    frame({ t: 'intro', op: 'offer', ref: 9, from, pub: file.pins.find((pin) => pin.fp === from)?.pub, sdp: 'direct offer' });
    const answer = sent.shift();
    assert.ok(answer);
    assert.equal(answer.t, 'intro');
    if (answer.op === 'no') return false;
    assert.deepEqual(answer, { t: 'intro', op: 'answer', ref: 9, sdp: 'direct answer' });
    receive(JSON.stringify(message));
    return true;
  };
  const received = async () => {
    for (let i = 0; i < 400 && !replies.length; i++) await new Promise((resolve) => setTimeout(resolve, 5));
    assert.equal(sent.length, 0, 'no reply on the meeting socket');
    return replies.shift()!;
  };
  const request = async (from: string, body: unknown): Promise<unknown> => {
    const { e, cipher } = await toBox(hello.box as string, PAIR_INFO);
    if (!direct(from, { t: 'pair', e, c: await sealJson(cipher, body) })) return undefined;
    return openJson(cipher, (await received()).c);
  };
  return { sleeper, next, direct, received, closed: () => closed, terminated: () => terminated, hello, request, started, exited: () => exited, sockets: () => sockets, timers, sent, frame, ping: () => listeners.get('ping')!(), close: (code: number) => listeners.get('close')!(code) };
}

test('identity-sync P1: the helper echoes the meeting server\'s beat; its watchdog is 60 s', async () => {
  const { a } = await linkedPair();
  const file = wakeFileFor({ relay: 'wss://meet.example', key: wakeKey(a.db), devices: new DevicesRepo(a.db).list() })!;
  const helper = await playedHelper(file, () => 1);
  helper.sent.length = 0;
  helper.frame({ t: 'beat' });
  assert.deepEqual(helper.sent, [{ t: 'beat' }], 'echoed as is');
  assert.ok(helper.timers.some((timer) => timer.ms === 60_000), 'a connection silent for 60 s ends');
  assert.ok(!helper.timers.some((timer) => timer.ms === 90_000));
});

test('a meeting server without direct introductions cannot register the helper or deliver a wake', async () => {
  const { a } = await linkedPair();
  const file = wakeFileFor({ relay: 'wss://meet.example', key: wakeKey(a.db), devices: new DevicesRepo(a.db).list() });
  const helper = await playedHelper(file, Date.now);
  helper.close(1006);
  helper.timers.find((timer) => timer.ms >= 800 && timer.ms <= 1_200)!.fn();
  helper.frame({ t: 'challenge', n: 'n2' });
  assert.equal((await helper.next()).directOnly, true);
  helper.frame({ t: 'ready' });
  assert.equal(helper.closed(), 1);
  const { fp: from, pub } = file.pins[0];
  helper.frame({ t: 'intro', op: 'offer', ref: 9, from, pub, sdp: 'direct offer' });
  assert.deepEqual(helper.sent, []);
});

test('Wake from a linked own PC: found under the helper\'s key, checked, the app starts and the helper ends', async () => {
  const { a, b } = await linkedPair();
  a.mesh.start(); // Laptop announces its wake key; Tower hears it
  await settle();
  const file = wakeFileFor({ relay: 'wss://meet.example', key: wakeKey(a.db), devices: new DevicesRepo(a.db).list() })!;
  const helper = await playedHelper(file, () => b.clock.now());
  assert.equal(helper.hello.directOnly, true);
  assert.equal(helper.hello.findable, true);
  assert.deepEqual(helper.hello.peers, [], 'pins nobody at the meeting server');
  assert.ok(verifyEd25519(fromB64url(file.key.pub), Buffer.from(helloText('n1'), 'utf8'), fromB64url(helper.hello.sig as string)), 'registered under the helper key');
  const waker: Waker = {
    find: async () => [{ fp: wakeFpOf(file.key.pub), pub: file.key.pub, box: helper.hello.box as string }],
    request: async (_fp, _box, body) => helper.request(b.identity.fingerprint, body),
  };
  b.mesh.setWaker(waker);
  assert.equal(await b.mesh.waiting(idOf(a)), true, 'on, with only its app closed');
  assert.equal(helper.started.length, 0, 'the question starts nothing');
  await b.mesh.wake(idOf(a));
  assert.equal(helper.started.length, 1, 'the app starts');
  assert.equal(helper.exited(), 0, 'the answer goes out first');
  helper.timers.find((timer) => timer.ms === 1_000)!.fn();
  assert.equal(helper.exited(), 1);
});

test('a start another PC asks for by itself: only a resting company takes it, one a person closed answers so and waits on for a person', async () => {
  const { a, b } = await linkedPair();
  a.mesh.start();
  await settle();
  const file = wakeFileFor({ relay: 'wss://meet.example', key: wakeKey(a.db), devices: new DevicesRepo(a.db).list() })!;
  (await b.mesh.connect(idOf(a))).channel.close();
  await settle();
  let rests = true;
  const helper = await playedHelper(file, () => b.clock.now(), undefined, () => rests);
  b.mesh.setWaker({
    find: async () => [{ fp: wakeFpOf(file.key.pub), pub: file.key.pub, box: helper.hello.box as string }],
    request: async (_fp, _box, body) => helper.request(b.identity.fingerprint, body),
  });
  rests = false; // the rest turned into the person's quit while the helper already waited
  assert.equal(await b.mesh.startResting(idOf(a)), 'left');
  assert.equal(helper.started.length, 0, 'it stays closed');
  assert.ok(!helper.timers.some((timer) => timer.ms === 1_000), 'and its helper waits on');
  await b.mesh.wake(idOf(a));
  assert.equal(helper.started.length, 1, 'a person\'s start right after it counts');

  rests = true;
  const resting = await playedHelper(file, () => b.clock.now(), undefined, () => rests);
  b.mesh.setWaker({
    find: async () => [{ fp: wakeFpOf(file.key.pub), pub: file.key.pub, box: resting.hello.box as string }],
    request: async (_fp, _box, body) => resting.request(b.identity.fingerprint, body),
  });
  assert.equal(await b.mesh.startResting(idOf(a)), 'taken');
  assert.equal(resting.started.length, 1);
});

test('the helper refuses a stranger, a stale or replayed wake; 4009 ends it; another close reconnects', async () => {
  const { a, b } = await linkedPair();
  const file = wakeFileFor({ relay: 'wss://meet.example', key: wakeKey(a.db), devices: new DevicesRepo(a.db).list() })!;
  let now = 5_000_000;
  const helper = await playedHelper(file, () => now);
  const box = helper.hello.box as string;
  const fp = wakeFpOf(file.key.pub);
  const stranger = generateEd25519();
  const strangerBody = signWake((data) => signEd25519(stranger.privateKey, data), fp, box, now, b64url(randomBytes(18)));
  assert.equal(await helper.request(fingerprintOf(rawPublic(stranger.publicKey)), strangerBody), undefined, 'no introduction');
  assert.deepEqual((await helper.request(b.identity.fingerprint, strangerBody) as { ok: boolean }).ok, false, 'wrong signature');
  const body = signWake((data) => b.identity.sign(data), fp, box, now - WAKE_FRESH_MS - 1, b64url(randomBytes(18)));
  assert.equal(((await helper.request(b.identity.fingerprint, body)) as { ok: boolean }).ok, false, 'stale');
  assert.deepEqual(helper.started, []);
  const fresh = signWake((data) => b.identity.sign(data), fp, box, now, b64url(randomBytes(18)));
  assert.equal(((await helper.request(b.identity.fingerprint, fresh)) as { ok: boolean }).ok, true);
  now += 10;
  assert.equal(((await helper.request(b.identity.fingerprint, fresh)) as { ok: boolean }).ok, true, 'the same wake again (it comes both ways) gets its answer again');
  assert.equal(helper.started.length, 1, 'and starts nothing');

  const other = await playedHelper(file, () => now);
  other.close(1006);
  const retry = other.timers.find((timer) => timer.ms >= 800 && timer.ms <= 1_200); // 1 s spread ±20 % (17.12.2026)
  assert.ok(retry, 'a lost connection reconnects after its backoff');
  retry.fn(); // the new connection
  other.close(4009);
  assert.equal(other.exited(), 1, 'another helper holds the key now');
});

// 21.12.2026: helpers that outlived "Remove company" made its folder again; the helper ends once its company is gone (sleeper-life.ts)
test('a removed company ends the helper: at its start, at a server ping, and instead of a reconnect – it never connects again', async () => {
  const { a } = await linkedPair();
  const file = wakeFileFor({ relay: 'wss://meet.example', key: wakeKey(a.db), devices: new DevicesRepo(a.db).list() })!;
  const atStart = await playedHelper(file, () => 1, () => true);
  assert.equal(atStart.sockets(), 0, 'no connection for a company that is gone');
  assert.equal(atStart.exited(), 1);
  let gone = false;
  const pinged = await playedHelper(file, () => 1, () => gone);
  pinged.ping();
  assert.equal(pinged.exited(), 0, 'a real company waits on');
  gone = true;
  pinged.ping();
  assert.equal(pinged.exited(), 1, 'its folder went while it waited');
  gone = false;
  const dropped = await playedHelper(file, () => 1, () => gone);
  gone = true;
  dropped.close(1006);
  assert.equal(dropped.exited(), 1, 'a lost connection is not made again');
  assert.equal(dropped.sockets(), 1);
});

test('sendWake: only my own linked PC with a wake key, found at the meeting server', async () => {
  const { a, b } = await linkedPair({ personOfTower: 'pe_1' });
  const unavailable = (error: unknown) => error instanceof WorkforceError && error.code === 'unavailable';
  const notFound = (error: unknown) => error instanceof WorkforceError && error.code === 'not_found';
  const sign = (data: Uint8Array) => a.identity.sign(data);
  const repo = new DevicesRepo(a.db);
  await assert.rejects(sendWake(undefined, repo.get(idOf(b)), sign, 1), notFound, 'an employee\'s PC');
  await assert.rejects(sendWake(undefined, repo.get('dev_nobody'), sign, 1), notFound);
  const own = await linkedPair();
  const record = new DevicesRepo(own.b.db).get(idOf(own.a))!;
  await assert.rejects(sendWake(undefined, record, sign, 1), (error: unknown) => unavailable(error) && /cannot be started from here yet/.test((error as Error).message));
  const withKey = { ...record, caps: { wakeKey: wakeKey(own.a.db).pub } };
  await assert.rejects(sendWake(undefined, withKey, sign, 1), (error: unknown) => unavailable(error) && /meeting server/.test((error as Error).message));
  const nobody: Waker = { find: async () => [], request: async () => ({ ok: true }) };
  await assert.rejects(sendWake(nobody, withKey, sign, 1), (error: unknown) => unavailable(error) && /does not answer/.test((error as Error).message));
  const refusing: Waker = { find: async () => [{ fp: wakeFpOf(withKey.caps.wakeKey), pub: withKey.caps.wakeKey, box: b64url(randomBytes(32)) }], request: async () => ({ ok: false }) };
  await assert.rejects(sendWake(refusing, withKey, sign, 1), (error: unknown) => unavailable(error) && /did not accept/.test((error as Error).message) && !(error as WorkforceError).details?.closed);
  const closed: Waker = { ...refusing, request: async () => ({ ok: false, error: { code: 'closed' } }) };
  await assert.rejects(sendWake(closed, withKey, sign, 1, true), (error: unknown) => unavailable(error) && (error as WorkforceError).details?.closed === true, 'a person closed it there');
});

test('helperWaits: the same PCs as a wake; true or false from the meeting server, an error when nobody can tell, never a request', async () => {
  const code = (expected: string) => (error: unknown) => error instanceof WorkforceError && error.code === expected;
  const { a, b } = await linkedPair({ personOfTower: 'pe_1' });
  let requests = 0;
  const waker = (find: Waker['find']): Waker => ({ find, request: async () => { requests++; return { ok: true }; } });
  await assert.rejects(helperWaits(waker(async () => []), new DevicesRepo(a.db).get(idOf(b))), code('not_found'), 'an employee\'s PC');
  await assert.rejects(helperWaits(waker(async () => []), undefined), code('not_found'));
  const own = await linkedPair();
  const record = new DevicesRepo(own.b.db).get(idOf(own.a))!;
  await assert.rejects(helperWaits(waker(async () => []), record), code('unavailable'), 'an Autark without a wake key');
  const withKey = { ...record, caps: { wakeKey: wakeKey(own.a.db).pub } };
  await assert.rejects(helperWaits(undefined, withKey), code('unavailable'), 'no meeting server');
  const entry = { fp: wakeFpOf(withKey.caps.wakeKey), pub: withKey.caps.wakeKey, box: b64url(randomBytes(32)) };
  assert.equal(await helperWaits(waker(async () => [entry]), withKey), true);
  assert.equal(await helperWaits(waker(async () => []), withKey), false);
  assert.equal(await helperWaits(waker(async () => [{ ...entry, pub: 'another key' }]), withKey), false, 'an entry under another key is not its helper');
  // The timer below keeps the process alive: AbortSignal.timeout alone does not.
  const alive = setTimeout(() => undefined, 5_000);
  const silent = waker((_id, signal) => new Promise((_resolve, reject) => { signal?.addEventListener('abort', () => reject(new WorkforceError('timeout', 'no answer'))); }));
  await assert.rejects(helperWaits(silent, withKey, 20), code('timeout'), 'a silent meeting server does not hold the view');
  clearTimeout(alive);
  assert.equal(requests, 0);
});

test('the helper answers each request once; a box that took its fill gets a successor with the next hello', async () => {
  const { a } = await linkedPair();
  const file = wakeFileFor({ relay: 'wss://meet.example', key: wakeKey(a.db), devices: new DevicesRepo(a.db).list() })!;
  const helper = await playedHelper(file, () => 1);
  const box = helper.hello.box as string;
  const from = file.pins[0]!.fp;
  const message = async (to: string) => {
    const { e, cipher } = await toBox(to, PAIR_INFO);
    return { t: 'pair', e, c: await sealJson(cipher, { op: 'other' }) };
  };
  const one = await message(box);
  helper.frame({ ...one, from, ref: 1 });
  helper.frame({ t: 'beat' });
  assert.deepEqual(await helper.next(), { t: 'beat' });
  helper.direct(from, one);
  assert.equal(typeof (await helper.received()).c, 'string', 'only the direct channel consumed the request');
  helper.direct(from, one);
  assert.deepEqual(await helper.received(), { t: 'pairReply', error: 'stale' });
  (helper.sleeper as unknown as { taken: TakenKeys }).taken = new TakenKeys(0);
  helper.direct(from, await message(box));
  assert.deepEqual(await helper.received(), { t: 'pairReply', error: 'stale' });
  assert.equal(helper.terminated(), 1, 'a full box ends its connection');
  helper.frame({ t: 'challenge', n: 'n2' });
  const hello = await helper.next();
  assert.equal(hello.t, 'hello');
  assert.notEqual(hello.box, box);
  helper.direct(from, await message(hello.box as string));
  assert.equal(typeof (await helper.received()).c, 'string');
});
