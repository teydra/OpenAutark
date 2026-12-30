// A pair of in-memory ordered channels, real seal/open and the production RTC framing. No service or network.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomBytes } from 'node:crypto';
import { setImmediate } from 'node:timers/promises';
import { PAIR_INFO, TakenKeys, answerTalk, newBox, openJson, openTalk, sealJson, toBox } from '../../../src/shared/link/index.ts';
import { fingerprintOf } from '../../../src/runtime/devices/keys.ts';
import { DirectExchanges } from '../../../src/runtime/devices/rendezvous/direct-exchanges.ts';
import type { RelayEvents } from '../../../src/runtime/devices/rendezvous/relay-shapes.ts';
import { RtcSocket } from '../../../src/runtime/devices/rendezvous/rtc-socket.ts';
import type { Timers } from '../../../src/runtime/flow/timers.ts';

const noop = () => {};
const meta = (src = '0123456789abcdef') => {
  const key = randomBytes(32);
  return { src, from: fingerprintOf(key), pub: key.toString('base64url') };
};
const remote = meta();
const peer = { fp: remote.from, pub: remote.pub };
interface FakeChannel { socket: RtcSocket; frames: string[]; give(data: string | Buffer): void; end(): void; connect(other: FakeChannel): void }
function channel(): FakeChannel {
  let receive = (_data: string | Buffer) => {};
  let end = (_state: string) => {};
  const frames: string[] = [];
  const socket = new RtcSocket({
    bufferedAmount: 0,
    onMessage: { subscribe(fn) { receive = fn; } },
    stateChanged: { subscribe(fn) { end = fn; } },
    send(data) {
      assert.equal(typeof data, 'string');
      frames.push(String(data));
      queueMicrotask(() => peer?.give(data));
    },
    close() { queueMicrotask(() => peer?.end()); },
  });
  let peer: FakeChannel | undefined;
  return { socket, frames, give: (data: string | Buffer) => receive(data), end: () => end('closed'),
    connect(other: FakeChannel) { peer = other; } };
}
function fixture(events: Partial<RelayEvents> = {}) {
  const timers = new Map<() => void, number>();
  const clock: Timers = { set(fn, ms) { timers.set(fn, ms); return fn; }, clear(handle) { timers.delete(handle as () => void); } };
  const box = newBox();
  const taken = new TakenKeys();
  const opened: FakeChannel[] = [];
  let who = meta();
  const deps = {
    timers: clock, box: () => box, take: (e: string) => taken.take(e) === 'first',
    log: { info: noop, warn: noop, debug: noop, error: noop },
    events: { changed: noop, presence: noop, incoming: noop, pair: async () => ({ ok: true }), ...events },
  };
  const owner = new DirectExchanges({ ...deps, dial: async () => { throw Error('unexpected'); } });
  const caller = new DirectExchanges({ ...deps, dial: async (fp, key) => {
    assert.equal(fp, remote.from);
    assert.equal(key, remote.pub);
    const a = channel(), b = channel();
    opened.push(a, b);
    a.connect(b); b.connect(a);
    const sender = who;
    let first = true;
    b.socket.onMessage((data, text) => {
      if (!first) return;
      assert.ok(text);
      first = false;
      owner.incoming(b.socket, JSON.parse(data.toString()), sender);
    });
    return a.socket;
  } });
  return { owner, caller, box, opened, timers, as: (sender: typeof who) => { who = sender; },
    stop() { owner.stop(); caller.stop(); assert.equal(timers.size, 0); },
    async ask(scanned = false, pub = who.pub) {
      const { cipher, e } = await openTalk((await box).pub);
      const c = await sealJson(cipher, { v: 1, kind: 'phone', ask: { key: pub, ...(scanned ? { mark: 'desk-checks' } : {}) } });
      const talk = await caller.askPerson(peer, { e, c, ...(scanned ? { scanned: true } : {}) });
      return { talk, cipher };
    } };
}

test('one pair, only sealed text; sender and source come from the introduction; replay refused', async () => {
  const sender = meta();
  let calls = 0;
  const f = fixture({ pair: async (from, body, src) => {
    calls++;
    assert.equal(from, sender.from); assert.equal(src, sender.src);
    assert.deepEqual(body, { secret: 42 });
    return { secret: 7 };
  } });
  f.as(sender);
  const reply = await f.caller.request(peer, (await f.box).pub, { secret: 42 }, { timeoutMs: 2000 });
  assert.deepEqual(reply, { secret: 7 });
  const first = JSON.parse(f.opened[0]!.frames[0]!);
  assert.deepEqual(Object.keys(first).sort(), ['c', 'e', 't']);
  assert.deepEqual(Object.keys(JSON.parse(f.opened[1]!.frames[0]!)).sort(), ['c', 't']);
  const replay = channel();
  const done = Promise.withResolvers<void>();
  replay.connect({ ...channel(), give: () => done.resolve() });
  f.owner.incoming(replay.socket, first, sender);
  await done.promise;
  assert.equal(JSON.parse(replay.frames[0]!).error, 'stale');
  assert.equal(calls, 1);
  f.stop();
});

test('ask then asked, early words and more than 16 KiB of sealed list parts; both directions, end once', async () => {
  let receiver: Parameters<NonNullable<RelayEvents['ask']>>[0] | undefined;
  const f = fixture({ ask: (knock) => { receiver = knock; } });
  const { talk, cipher } = await f.ask(true);
  assert.ok(receiver?.scanned);
  assert.deepEqual(JSON.parse(f.opened[1]!.frames[0]!), { t: 'asked' });
  const theirs = await answerTalk(await f.box, receiver.e);
  assert.ok(theirs);
  assert.ok(await openJson(theirs, receiver.c));
  const large = 'x'.repeat(7000);
  for (let i = 0; i < 3; i++) receiver.talk.say(await sealJson(theirs, large));
  await setImmediate();
  const words: string[] = [], ends: unknown[] = [];
  talk.hear({ word: (c) => words.push(c), end: (code) => ends.push(code) });
  assert.equal(words.length, 3);
  for (const c of words) assert.equal(await openJson(cipher, c), large);
  const got: string[] = [];
  receiver.talk.hear({ word: (c) => got.push(c), end: noop });
  talk.say(await sealJson(cipher, 'ack'));
  await setImmediate();
  assert.equal(await openJson(theirs, got[0]), 'ack');
  receiver.talk.end('done');
  await setImmediate();
  assert.deepEqual(ends, ['done']);
  f.stop();
});

test('typed places count only sources from introductions; full and same_address precede asked', async () => {
  let full = 0, accepted = 0;
  const f = fixture({ ask: () => { accepted++; }, full: () => { full++; } });
  await f.ask();
  f.as(meta());
  await assert.rejects(f.ask(), { details: { code: 'same_address' } });
  assert.equal(full, 0);
  f.as(meta('1'.repeat(16)));
  await f.ask();
  f.as(meta('2'.repeat(16)));
  await assert.rejects(f.ask(), { details: { code: 'full' } });
  assert.equal(full, 1);
  assert.equal(accepted, 2);
  f.stop();
});

test('bad metadata, unsolicited second message, tampered seal or mismatched inner key: no dispatch', async () => {
  let calls = 0;
  const f = fixture({ pair: async () => ++calls, ask: () => { calls++; } });
  const { e, cipher } = await toBox((await f.box).pub, PAIR_INFO);
  const first = { t: 'pair', e, c: await sealJson(cipher, { x: 1 }) };
  for (const bad of [{ ...remote, from: meta().from }, { ...remote, src: 'bad' }, { ...remote, src: undefined }]) {
    const socket = channel().socket;
    f.owner.incoming(socket, first, bad);
    assert.ok(socket.closed);
  }
  for (const bad of [{ ...first, src: remote.src }, { ...first, from: remote.from }, { ...first, c: 'x'.repeat(16_384) }]) {
    const socket = channel().socket;
    f.owner.incoming(socket, bad, remote);
    assert.ok(socket.closed);
  }
  const early = channel();
  f.owner.incoming(early.socket, first, remote);
  early.give('{"t":"say","c":"extra"}');
  assert.ok(early.socket.closed);
  const bad = channel();
  f.owner.incoming(bad.socket, { ...first, c: first.c.slice(2) }, remote);
  await assert.rejects(f.ask(false, remote.pub));
  assert.equal(calls, 0);
  f.stop();
});

test('binary, excess early words, excess total words and an oversized envelope all close the channel', async () => {
  for (const misuse of ['binary', 'early', 'total', 'oversize']) {
    const f = fixture({ ask: noop });
    const { talk } = await f.ask();
    const [caller, owner] = f.opened;
    if (misuse === 'binary') caller!.give(Buffer.of(0, 1));
    if (misuse === 'early') for (let i = 0; i < 5; i++) owner!.give('{"t":"say","c":"abcd"}');
    if (misuse === 'total') for (let i = 0; i < 65; i++) caller!.give('{"t":"say","c":"abcd"}');
    if (misuse === 'oversize') caller!.give(JSON.stringify({ t: 'say', c: 'x'.repeat(16_384) }));
    await setImmediate();
    assert.ok(talk.over);
    f.stop();
  }
});

test('bounded approval and shutdown: timeout or abort ends the wait, late replies cannot reopen it', async () => {
  for (const action of ['timeout', 'abort', 'stop']) {
    const started = Promise.withResolvers<void>(), finish = Promise.withResolvers<unknown>();
    const f = fixture({ pair: () => { started.resolve(); return finish.promise; } });
    const controller = new AbortController();
    const result = f.caller.request(peer, (await f.box).pub, { ask: true }, { timeoutMs: 2000, signal: controller.signal });
    await started.promise;
    if (action === 'timeout') [...f.timers].find(([, ms]) => ms === 2000)![0]();
    if (action === 'abort') controller.abort();
    if (action === 'stop') f.caller.stop();
    await assert.rejects(result, { code: action === 'abort' ? 'cancelled' : action === 'timeout' ? 'timeout' : 'unavailable' });
    finish.resolve({ ok: true });
    await setImmediate();
    assert.ok(f.opened.every(({ socket }) => socket.closed));
    assert.deepEqual(f.opened[1]!.frames, []);
    f.stop();
  }
});

test('a live talk expires and stop also aborts a pending dial, closing its late socket', async () => {
  const f = fixture({ ask: noop });
  const { talk } = await f.ask();
  for (const [expire, ms] of [...f.timers]) if (ms === 300_000) expire();
  assert.ok(talk.over);
  f.stop();

  const late = Promise.withResolvers<RtcSocket>();
  const socket = channel().socket;
  let signal: AbortSignal | undefined;
  const client = new DirectExchanges({
    events: { changed: noop, presence: noop, incoming: noop, pair: async () => undefined },
    log: { info: noop, warn: noop, debug: noop, error: noop },
    box: () => f.box, take: () => false, dial: (_fp, _box, cancel) => { signal = cancel; return late.promise; },
  });
  const request = client.askPerson(peer, { e: 'a', c: 'b' });
  client.stop();
  await assert.rejects(request);
  assert.ok(signal?.aborted);
  late.resolve(socket);
  await setImmediate();
  assert.ok(socket.closed);
});
