// A phone app below FRAMES_PROTOCOL (rendezvous/phone.ts, 15.12.2026: the stream protocol of Android 0.3.27 and older is
// gone with legacy-phone.ts): it hears the floor frame ({t:'floor', need, app}) and then its channel ends – nothing reaches
// the phones' links; an unknown or revoked old phone is still refused in the handshake (4003). The phone side here is the
// old app's handshake (a hello without `p`). Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DeviceIdentity } from '../../../src/runtime/devices/identity.ts';
import { SecureChannel } from '../../../src/runtime/devices/channel.ts';
import { clientFinish, clientHello, type WelcomeMessage } from '../../../src/shared/link/handshake.ts';
import { b64url } from '../../../src/runtime/devices/keys.ts';
import type { DeviceRecord } from '../../../src/runtime/devices/repo.ts';
import { PhoneBridge, relayPhone } from '../../../src/runtime/devices/rendezvous/phone.ts';
import { systemClock } from '../../../src/runtime/system/clock.ts';
import { socketPair } from '../devices/socket-pair.ts';
import { fakeHost, memoryDb, silentLog } from '../devices/fakes.ts';

const identity = (name: string) => DeviceIdentity.load({ db: memoryDb(), host: fakeHost(), clock: systemClock, name });
const phoneRecord = (who: DeviceIdentity, extra: Partial<DeviceRecord> = {}): DeviceRecord =>
  ({ id: who.deviceId, name: 'Old phone', kind: 'phone', role: 'client', fingerprint: who.fingerprint, publicKey: b64url(who.publicKey), addresses: [], caps: {}, status: 'online', self: false, ...extra });
const settle = (ms = 30) => new Promise((resolve) => setTimeout(resolve, ms));

/** An old app's side of the handshake: its hello names no `p` (protocol 1); its channel, or the close code. */
async function oldPhone(bridge: PhoneBridge, who: DeviceIdentity, record?: DeviceRecord) {
  const [phoneEnd, pcEnd] = socketPair();
  const accepted = relayPhone(record) ? bridge.accept(pcEnd, record) : bridge.acceptUnknown(pcEnd);
  accepted.catch(() => undefined);
  const closed = new Promise<number | undefined>((resolve) => phoneEnd.onClose((code) => resolve(code)));
  const { message, state } = await clientHello(who);
  const { p: _p, app: _app, ...hello } = message;
  const welcome = new Promise<WelcomeMessage>((resolve) => phoneEnd.onMessage((data, isText) => { if (isText) resolve(JSON.parse(data.toString())); }));
  phoneEnd.send(JSON.stringify(hello));
  const answer = await Promise.race([welcome, closed.then(() => null)]);
  if (!answer) return { channel: null, closed, accepted };
  const done = await clientFinish(who, state, answer);
  // the frames as they came off the wire before its close, opened on a channel of their own (a close right after a frame
  // ends the live channel before its frame is opened – what reached the phone is what counts here)
  const frames: Uint8Array[] = [];
  phoneEnd.onMessage((data, isText) => { if (!isText) frames.push(new Uint8Array(data)); });
  const heard = async () => {
    const quiet = { send: () => undefined, close: () => undefined, onMessage: () => undefined, onClose: () => undefined };
    const reader = new SecureChannel(quiet, done.keys, { id: done.peerId, pub: done.peerPub, version: done.peer });
    const out: Array<{ t?: string; need?: number; app?: string }> = [];
    reader.onMessage((value) => out.push(value as (typeof out)[number]));
    reader.feed(frames);
    await settle();
    return out;
  };
  phoneEnd.send(JSON.stringify(done.message));
  return { channel: true, closed, accepted, heard };
}

async function desk(t: { after(fn: () => unknown): void }) {
  const pc = await identity('Desk');
  let linked = 0;
  const records = new Map<string, DeviceRecord>();
  const bridge = new PhoneBridge({ identity: pc, log: silentLog, links: { add: () => { linked++; return true; } }, phone: (fp) => records.get(fp), version: () => '0.3.61' });
  t.after(() => bridge.closeAll());
  const known = (record: DeviceRecord) => { records.set(record.fingerprint, record); return record; };
  return { bridge, known, linked: () => linked };
}

test('an old phone app (protocol 1) hears the floor first, then its channel ends – nothing reaches the links', async (t) => {
  const { bridge, known, linked } = await desk(t);
  const phone = await identity('Old phone');
  const { channel, heard, accepted, closed } = await oldPhone(bridge, phone, known(phoneRecord(phone)));
  assert.ok(channel && heard);
  await assert.rejects(accepted, /older than this PC/);
  assert.equal(await closed, 1000, 'then the channel ends');
  assert.deepEqual(await heard(), [{ t: 'floor', need: 3, app: '0.3.61' }], 'first and only: why (an app from 0.3.29 on shows it)');
  assert.equal(linked(), 0, 'nothing reaches the phones\' links');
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
