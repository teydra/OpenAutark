// Floor hint 0.3.29 (task_vmdqwmrz): a phone app from before the frames (no `p` in its hello – Android 0.3.27) keeps its
// authenticated channel for the update hint only (rendezvous/legacy-phone.ts): /ws answers 101 with the RFC 6455 accept,
// system.info says version 0.0.0 and "this phone (app too old for this PC)" (the old page then reads "Update Autark on this
// phone (app too old for this PC)"), every other request is a 426 naming openautark.com, a fifth stream is refused, an
// over-long head ends its stream, the channel ends after its idle time; an unknown or revoked phone is still refused in the
// handshake (4003). The phone side here is the old app's handshake (a hello without `p`) and its stream messages.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DeviceIdentity } from '../../../src/runtime/devices/identity.ts';
import { SecureChannel } from '../../../src/runtime/devices/channel.ts';
import { clientFinish, clientHello, type WelcomeMessage } from '../../../src/shared/link/handshake.ts';
import { b64url } from '../../../src/runtime/devices/keys.ts';
import type { DeviceRecord } from '../../../src/runtime/devices/repo.ts';
import { PhoneBridge, relayPhone } from '../../../src/runtime/devices/rendezvous/phone.ts';
import { LEGACY_DEVICE_NAME, LEGACY_HEAD_MAX, readWsFrame, serveLegacyPhone, wsAccept } from '../../../src/runtime/devices/rendezvous/legacy-phone.ts';
import { systemClock } from '../../../src/runtime/system/clock.ts';
import { socketPair } from '../devices/socket-pair.ts';
import { fakeHost, memoryDb, silentLog } from '../devices/fakes.ts';

const identity = (name: string) => DeviceIdentity.load({ db: memoryDb(), host: fakeHost(), clock: systemClock, name });
const phoneRecord = (who: DeviceIdentity, extra: Partial<DeviceRecord> = {}): DeviceRecord =>
  ({ id: who.deviceId, name: 'Old phone', kind: 'phone', role: 'client', fingerprint: who.fingerprint, publicKey: b64url(who.publicKey), addresses: [], caps: {}, status: 'online', self: false, ...extra });
const settle = (ms = 30) => new Promise((resolve) => setTimeout(resolve, ms));
const RFC_KEY = 'dGhlIHNhbXBsZSBub25jZQ==';

/** The 0.3.27 app's side of the handshake: its hello names no `p` (protocol 1); its channel, or the close code. */
async function oldPhone(bridge: PhoneBridge, who: DeviceIdentity, record?: DeviceRecord) {
  const [phoneEnd, pcEnd] = socketPair();
  const accepted = relayPhone(record) ? bridge.accept(pcEnd, record) : bridge.acceptUnknown(pcEnd); // as the meeting service hands them (service.ts)
  accepted.catch(() => undefined);
  const closed = new Promise<number | undefined>((resolve) => phoneEnd.onClose((code) => resolve(code)));
  const { message, state } = await clientHello(who);
  const { p: _p, app: _app, ...hello } = message;
  const welcome = new Promise<WelcomeMessage>((resolve) => phoneEnd.onMessage((data, isText) => { if (isText) resolve(JSON.parse(data.toString())); }));
  phoneEnd.send(JSON.stringify(hello));
  const answer = await Promise.race([welcome, closed.then(() => null)]);
  if (!answer) return { channel: null, closed, accepted };
  const done = await clientFinish(who, state, answer);
  const channel = new SecureChannel(phoneEnd, done.keys, { id: done.peerId, pub: done.peerPub, version: done.peer });
  const heard: Array<{ t?: string; s?: number; b?: string; need?: number; app?: string }> = [];
  channel.onMessage((value) => heard.push(value as (typeof heard)[number]));
  phoneEnd.send(JSON.stringify(done.message));
  return { channel, closed, accepted, heard };
}

/** A masked client text frame (what the WebView sends). */
function masked(text: string): Buffer {
  const payload = Buffer.from(text);
  const mask = Buffer.from([0x12, 0x34, 0x56, 0x78]);
  const head = payload.length < 126 ? Buffer.from([0x81, 0x80 | payload.length]) : Buffer.from([0x81, 0x80 | 126, payload.length >> 8, payload.length & 0xff]);
  return Buffer.concat([head, mask, Buffer.from(payload.map((byte, i) => byte ^ mask[i % 4]!))]);
}

const bytesOf = (heard: Array<{ t?: string; s?: number; b?: string }>, s: number) => Buffer.concat(heard.filter((m) => m.t === 'd' && m.s === s).map((m) => Buffer.from(m.b!, 'base64')));

async function desk(t: { after(fn: () => unknown): void }) {
  const pc = await identity('Desk');
  let linked = 0;
  const records = new Map<string, DeviceRecord>();
  const bridge = new PhoneBridge({ identity: pc, log: silentLog, links: { add: () => { linked++; return true; } }, phone: (fp) => records.get(fp), version: () => '0.3.29' });
  t.after(() => bridge.closeAll());
  /** A phone of this PC's list (the meeting server pins its key: accept), or – absent or revoked – a key it does not take (acceptUnknown). */
  const known = (record: DeviceRecord) => { records.set(record.fingerprint, record); return record; };
  return { bridge, known, linked: () => linked };
}

test('RFC 6455: the sample key gives the sample accept', () => {
  assert.equal(wsAccept(RFC_KEY), 's3pPLMBiTxaQ9kYGzzhZRbK+xOo=');
});

test('an old phone app (protocol 1) hears the floor and its /ws says "this phone (app too old for this PC)" – nothing reaches the links', async (t) => {
  const { bridge, known, linked } = await desk(t);
  const phone = await identity('Old phone');
  const { channel, heard } = await oldPhone(bridge, phone, known(phoneRecord(phone)));
  assert.ok(channel && heard);
  await settle();
  assert.equal(channel.closed, false, 'the channel stays open for the hint');
  assert.deepEqual(heard[0], { t: 'floor', need: 3, app: '0.3.29' }, 'first: why (an app from 0.3.29 on shows it)');
  void channel.send({ t: 'o', s: 1 });
  void channel.send({ t: 'd', s: 1, b: Buffer.from(`GET /ws HTTP/1.1\r\nHost: 127.0.0.1:41234\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: ${RFC_KEY}\r\nSec-WebSocket-Version: 13\r\nCookie: g=1\r\n\r\n`).toString('base64') });
  await settle();
  const head = bytesOf(heard, 1).toString('latin1');
  assert.match(head, /^HTTP\/1\.1 101 Switching Protocols\r\n/);
  assert.match(head, /\r\nSec-WebSocket-Accept: s3pPLMBiTxaQ9kYGzzhZRbK\+xOo=\r\n/);
  assert.ok(heard.some((m) => m.t === 'a' && m.s === 1), 'its bytes are acknowledged (the app keeps a window)');
  void channel.send({ t: 'd', s: 1, b: Buffer.concat([masked(JSON.stringify({ protocol: 1, token: '', client: 'pwa', deviceName: 'Android' })), masked(JSON.stringify({ id: 7, method: 'system.info' }))]).toString('base64') });
  await settle();
  const after = bytesOf(heard, 1).subarray(Buffer.byteLength(head, 'latin1'));
  const frame = readWsFrame(after);
  assert.ok(frame && frame !== 'bad');
  assert.equal(after[1]! & 0x80, 0, 'the answer is unmasked');
  assert.equal(frame.opcode, 1);
  assert.deepEqual(JSON.parse(frame.payload.toString()), { id: 7, result: { version: '0.0.0', deviceName: LEGACY_DEVICE_NAME } });
  assert.ok(`Update Autark on ${LEGACY_DEVICE_NAME}`.length <= 'Update Autark on '.length + 40, 'the old page keeps 40 characters of the name');
  const close = readWsFrame(after.subarray(frame.size));
  assert.ok(close && close !== 'bad' && close.opcode === 8, 'then a WebSocket close');
  assert.ok(heard.some((m) => m.t === 'e' && m.s === 1), 'and the stream ends');
  assert.equal(linked(), 0, 'nothing reaches the phones\' links');
});

test('every other request is a 426 that says where the app updates; a fifth stream and an over-long head are refused', async (t) => {
  const { bridge, known } = await desk(t);
  const phone = await identity('Old phone');
  const { channel, heard } = await oldPhone(bridge, phone, known(phoneRecord(phone)));
  assert.ok(channel && heard);
  void channel.send({ t: 'o', s: 2 });
  void channel.send({ t: 'd', s: 2, b: Buffer.from('GET /api/files/x HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n').toString('base64') });
  await settle();
  const reply = bytesOf(heard, 2).toString('utf8');
  assert.match(reply, /^HTTP\/1\.1 426 Upgrade Required\r\n/);
  assert.match(reply, /This Autark app is older than your PC \(Autark 0\.3\.29\)\. Update the app: .*openautark\.com\.$/);
  assert.ok(heard.some((m) => m.t === 'e' && m.s === 2));
  for (const s of [10, 11, 12, 13, 14]) void channel.send({ t: 'o', s });
  await settle();
  assert.deepEqual(heard.filter((m) => m.t === 'e' && m.s! >= 10).map((m) => m.s), [14], 'the fifth open stream is refused');
  void channel.send({ t: 'd', s: 10, b: Buffer.alloc(LEGACY_HEAD_MAX + 1, 0x61).toString('base64') });
  await settle();
  assert.ok(heard.some((m) => m.t === 'e' && m.s === 10), 'a head over 32 KiB ends its stream');
  assert.equal(bytesOf(heard, 10).length, 0, 'unanswered');
});

test('an unknown or revoked old phone is still refused in the handshake (4003)', async (t) => {
  const { bridge, known } = await desk(t);
  const stranger = await identity('Stranger');
  const unknown = await oldPhone(bridge, stranger);
  assert.equal(unknown.channel, null);
  assert.equal(await unknown.closed, 4003);
  await assert.rejects(unknown.accepted);
  const revoked = await identity('Revoked phone');
  const gone = await oldPhone(bridge, revoked, known(phoneRecord(revoked, { revokedAt: 1, status: 'revoked' })));
  assert.equal(gone.channel, null);
  assert.equal(await gone.closed, 4003);
  await assert.rejects(gone.accepted);
});

test('the channel ends after its idle time without a stream, never while one is open', async () => {
  let closed = 0;
  const listeners: Array<(m: unknown) => void> = [];
  const fake = { closed: false, send: async () => undefined, onMessage: (l: (m: unknown) => void) => { listeners.push(l); }, onClose: () => undefined, close() { closed++; this.closed = true; } };
  serveLegacyPhone(fake, { idleMs: 40 });
  listeners[0]!({ t: 'o', s: 1 });
  await settle(80);
  assert.equal(closed, 0, 'a stream is open');
  listeners[0]!({ t: 'e', s: 1 });
  await settle(80);
  assert.equal(closed, 1, 'idle: the channel ends');
});
