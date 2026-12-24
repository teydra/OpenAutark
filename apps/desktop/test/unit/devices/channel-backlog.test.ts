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
