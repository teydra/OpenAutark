// SecureChannel's backlog (devices/channel.ts, 18.11.2026): messages that arrive before anyone listens go, in order and
// before anything newer, to every listener registered in the same synchronous run – a phone's channel registers the
// enrol answer and then its link's frames (rendezvous/phone.ts), and a message sent right after the handshake must
// reach the second one (it went only to the first before). A listener added later gets only newer messages.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { acceptSecure, connectSecure } from '../../../src/runtime/devices/channel.ts';
import { socketPair } from './socket-pair.ts';
import { DeviceIdentity } from '../../../src/runtime/devices/identity.ts';
import { systemClock } from '../../../src/runtime/system/clock.ts';
import { fakeHost, memoryDb } from './fakes.ts';

const identity = (name: string) => DeviceIdentity.load({ db: memoryDb(), host: fakeHost(), clock: systemClock, name });
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
const until = async (done: () => boolean) => { for (let i = 0; i < 400 && !done(); i++) await new Promise((resolve) => setTimeout(resolve, 5)); };

test('the backlog reaches every listener of the same run, in order and before newer messages', async () => {
  const [pc, phone] = await Promise.all([identity('Desk'), identity('Phone')]);
  const [a, b] = socketPair();
  const [server, client] = await Promise.all([
    acceptSecure(a, pc, (pub) => (Buffer.compare(pub, phone.publicKey) === 0 ? phone.deviceId : undefined)),
    connectSecure(b, phone, pc.fingerprint),
  ]);
  void client.send({ n: 1 });
  await client.send({ t: 'rtc', op: 'hello' });
  await settle(); // both wait in the backlog: nobody listens yet (frames are opened asynchronously, identity-sync P3)
  const streams: unknown[] = [];
  const rtc: unknown[] = [];
  server.onMessage((message) => streams.push(message));
  server.onMessage((message) => rtc.push(message));
  await client.send({ n: 2 });
  await until(() => streams.length === 3 && rtc.length === 3);
  assert.deepEqual(streams, [{ n: 1 }, { t: 'rtc', op: 'hello' }, { n: 2 }]);
  assert.deepEqual(rtc, [{ n: 1 }, { t: 'rtc', op: 'hello' }, { n: 2 }], 'the second listener hears the early hello too');
  const late: unknown[] = [];
  server.onMessage((message) => late.push(message));
  await client.send({ n: 3 });
  await until(() => late.length === 1);
  assert.deepEqual(late, [{ n: 3 }], 'a later listener gets only newer messages');
  server.close();
});

test('a close listener added after the link ended still hears it', async () => {
  const [pc, phone] = await Promise.all([identity('Desk'), identity('Phone')]);
  const [a, b] = socketPair();
  const [server, client] = await Promise.all([acceptSecure(a, pc, () => phone.deviceId), connectSecure(b, phone, pc.fingerprint)]);
  client.close();
  await until(() => server.closed);
  const heard: Array<number | undefined> = [];
  server.onClose((code) => heard.push(code));
  await until(() => heard.length === 1);
  assert.deepEqual(heard, [1000]);
});

test('messages that arrived before the end are still handed out, and then the end', async () => {
  const [pc, phone] = await Promise.all([identity('Desk'), identity('Phone')]);
  const [a, b] = socketPair();
  const [server, client] = await Promise.all([acceptSecure(a, pc, () => phone.deviceId), connectSecure(b, phone, pc.fingerprint)]);
  const heard: unknown[] = [];
  server.onMessage((message) => heard.push(message));
  server.onClose((code) => heard.push(`ended ${code}`));
  void client.send({ id: 1, result: 'x'.repeat(200_000) });
  await client.send({ id: 2 }); // the last answer of a phone that hangs up right behind it (relay/Leaving.java)
  client.close();
  await until(() => heard.some((each) => typeof each === 'string'));
  await settle();
  assert.deepEqual(heard.map((each) => (typeof each === 'string' ? each : (each as { id: number }).id)), [1, 2, 'ended 1000']);
  assert.equal(server.closed, true);
});

/** A server that listens, and its phone's frames held back: `frames` are the phone's messages {n: 1}, {n: 2}, {n: 3} as sent; `arrive` hands one to the channel at once. */
async function held() {
  const [pc, phone] = await Promise.all([identity('Desk'), identity('Phone')]);
  const [a, b] = socketPair();
  const frames: Buffer[] = [];
  let hold = false;
  let arrive: (data: Buffer, isText: boolean) => void = () => undefined;
  const [server, client] = await Promise.all([
    acceptSecure({ ...a, onMessage: (listener) => { arrive = listener; a.onMessage(listener); } }, pc, () => phone.deviceId),
    connectSecure({ ...b, send: (data) => { if (hold) frames.push(Buffer.from(data)); else b.send(data); } }, phone, pc.fingerprint),
  ]);
  const heard: unknown[] = [];
  server.onMessage((message) => heard.push((message as { n: number }).n));
  server.onClose((code) => heard.push(`ended ${code}`));
  hold = true;
  for (const n of [1, 2, 3]) await client.send({ n });
  return { a, b, server, heard, frames, arrive: (frame: Buffer) => arrive(frame, false) };
}

test('a frame that came before, or one that does not open, ends the channel at once: nothing behind it is handed out, also when the wire ends then', async () => {
  const changed = (frame: Buffer) => { const copy = Buffer.from(frame); copy[copy.length - 1] ^= 1; return copy; };
  for (const [what, sent] of [
    ['a replay', (f: Buffer[]) => [f[0], f[0], f[1]]],
    ['a lower counter', (f: Buffer[]) => [f[1], f[0], f[2]]],
    ['a changed frame', (f: Buffer[]) => [changed(f[0]), f[1], f[2]]],
  ] as const) {
    const { b, server, heard, frames, arrive } = await held();
    for (const frame of sent(frames)) arrive(frame);
    b.close(1006);
    await until(() => heard.length > 0);
    await settle();
    assert.deepEqual(heard, ['ended 1000'], what);
  }
});

test('close() while the last frames are being opened ends the channel at once; a frame after the end of the wire is not handed out', async () => {
  const own = await held();
  own.a.onClose(() => { own.server.close(); own.heard.push(`closed ${own.server.closed}`); }); // right behind the channel's own listener
  own.arrive(own.frames[0]);
  own.b.close(1006);
  await until(() => own.heard.length === 2);
  await settle();
  assert.deepEqual(own.heard, ['ended 1000', 'closed true']);

  const late = await held();
  late.a.onClose(() => late.arrive(late.frames[1]));
  late.arrive(late.frames[0]);
  late.b.close(1006);
  await until(() => late.heard.length === 2);
  await settle();
  assert.deepEqual(late.heard, [1, 'ended 1006']);
});

test('a channel whose wire ended is closed at once and takes no send, although its last frame is still handed out', async () => {
  const { a, b, server, heard, frames, arrive } = await held();
  a.onClose(() => { // right behind the channel's own listener: the frame is still being opened
    heard.push(`closed ${server.closed}`);
    try { void server.send({ lost: true }); } catch { heard.push('send refused'); }
    server.onClose(() => heard.push('told a later listener'));
  });
  arrive(frames[0]);
  b.close(1006);
  await until(() => heard.length >= 5);
  await settle();
  assert.deepEqual(heard, ['closed true', 'send refused', 1, 'ended 1006', 'told a later listener']);
});

test('a count that fails (onFrame) neither closes the channel nor loses a message', async () => {
  const [pc, phone] = await Promise.all([identity('Desk'), identity('Phone')]);
  const [a, b] = socketPair();
  const [server, client] = await Promise.all([acceptSecure(a, pc, () => phone.deviceId), connectSecure(b, phone, pc.fingerprint)]);
  const counted: string[] = [];
  server.onFrame = (_message, _bytes, way) => { counted.push(way); throw new Error('the counter broke'); };
  const got: unknown[] = [];
  server.onMessage((message) => got.push(message));
  client.onMessage((message) => got.push(message));
  await client.send({ n: 1 });
  await until(() => got.length === 1);
  await server.send({ n: 2 });
  await until(() => got.length === 2);
  assert.deepEqual(got, [{ n: 1 }, { n: 2 }]);
  assert.deepEqual(counted, ['in', 'out']);
  assert.equal(server.closed, false);
  server.close();
});
