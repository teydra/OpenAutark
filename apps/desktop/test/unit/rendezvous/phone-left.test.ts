// {t:'left'} (21.12.2026, rendezvous/phone.ts): a phone whose person left the company on all their devices. Its live
// channel hears the frame, then ends (tellLeft) – another phone's stays; a named phone that links later – its row still
// giving it a scope, or removed – hears it once and is refused (4003), nothing reaches the phones' links; a removed phone
// no leave names is refused in the handshake as before and hears nothing. The phone side is the current app's handshake.
// Owns: these assertions only.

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
  ({ id: who.deviceId, name: 'Pixel', kind: 'phone', role: 'client', fingerprint: who.fingerprint, publicKey: b64url(who.publicKey), addresses: [], caps: {}, status: 'online', self: false, ...extra });
const settle = (ms = 30) => new Promise((resolve) => setTimeout(resolve, ms));

/** A phone app's side of the handshake; the frames that reached it before its close, and the close code. */
async function phone(bridge: PhoneBridge, who: DeviceIdentity, record: DeviceRecord) {
  const [phoneEnd, pcEnd] = socketPair();
  const accepted = relayPhone(record) ? bridge.accept(pcEnd, record) : bridge.acceptUnknown(pcEnd);
  accepted.catch(() => undefined);
  const closed = new Promise<number | undefined>((resolve) => phoneEnd.onClose((code) => resolve(code)));
  const { message, state } = await clientHello(who);
  const welcome = new Promise<WelcomeMessage>((resolve) => phoneEnd.onMessage((data, isText) => { if (isText) resolve(JSON.parse(data.toString())); }));
  phoneEnd.send(JSON.stringify(message));
  const answer = await Promise.race([welcome, closed.then(() => null)]);
  const frames: Uint8Array[] = [];
  const heard = async () => {
    if (!done) return [];
    const quiet = { send: () => undefined, close: () => undefined, onMessage: () => undefined, onClose: () => undefined };
    const reader = new SecureChannel(quiet, done.keys, { id: done.peerId, pub: done.peerPub, version: done.peer });
    const out: unknown[] = [];
    reader.onMessage((value) => out.push(value));
    reader.feed(frames);
    await settle();
    return out;
  };
  const done = answer ? await clientFinish(who, state, answer) : undefined;
  if (done) {
    phoneEnd.onMessage((data, isText) => { if (!isText) frames.push(new Uint8Array(data)); });
    phoneEnd.send(JSON.stringify(done.message));
  }
  return { handshake: Boolean(done), closed, accepted, heard };
}

async function desk(t: { after(fn: () => unknown): void }) {
  const pc = await identity('Desk');
  let linked = 0;
  const records = new Map<string, DeviceRecord>();
  const left = new Set<string>();
  const may = new Set<string>();
  const bridge = new PhoneBridge({
    identity: pc, log: silentLog, phone: (fp) => records.get(fp), left: (key) => left.has(key),
    links: { add: () => { linked++; return true; }, may: (id) => may.has(id) },
  });
  t.after(() => bridge.closeAll());
  const known = (record: DeviceRecord, scope = true) => { records.set(record.fingerprint, record); if (scope) may.add(record.id); return record; };
  return { bridge, known, left, linked: () => linked };
}

test('a live phone channel hears {t:\'left\'}, then ends; another phone\'s channel stays', async (t) => {
  const { bridge, known, linked } = await desk(t);
  const leaver = await identity('Leaver');
  const other = await identity('Other');
  const a = await phone(bridge, leaver, known(phoneRecord(leaver)));
  const b = await phone(bridge, other, known(phoneRecord(other)));
  await Promise.all([a.accepted, b.accepted]);
  await settle();
  assert.equal(linked(), 2);
  bridge.tellLeft([leaver.deviceId]);
  assert.equal(await a.closed, 1000, 'the leaver\'s channel ends');
  assert.deepEqual(await a.heard(), [{ t: 'left' }], 'after the one frame that says why');
  const still = await Promise.race([b.closed, settle(80).then(() => 'open')]);
  assert.equal(still, 'open', 'the other phone stays linked');
  bridge.tellLeft([leaver.deviceId]); // a second time: nothing left to tell
});

test('a named phone that links later hears {t:\'left\'} once and is refused (4003) – with its scope, or with its row removed', async (t) => {
  const { bridge, known, left, linked } = await desk(t);
  const kept = await identity('Kept row');
  left.add(b64url(kept.publicKey));
  const one = await phone(bridge, kept, known(phoneRecord(kept)));
  assert.equal(one.handshake, true);
  assert.equal(await one.closed, 4003, 'refused: an older phone app takes it as today\'s refusal');
  await assert.rejects(one.accepted, /left the company/);
  assert.deepEqual(await one.heard(), [{ t: 'left' }]);

  const removed = await identity('Removed row');
  left.add(b64url(removed.publicKey));
  const two = await phone(bridge, removed, known(phoneRecord(removed, { revokedAt: 1, status: 'revoked' }), false));
  assert.equal(two.handshake, true, 'the leave lets it through the handshake for this one frame');
  assert.equal(await two.closed, 4003);
  assert.deepEqual(await two.heard(), [{ t: 'left' }]);
  assert.equal(linked(), 0, 'nothing reaches the phones\' links');
});

test('a removed phone no leave names is refused in the handshake and hears nothing; a leave for another key changes nothing', async (t) => {
  const { bridge, known, left, linked } = await desk(t);
  const gone = await identity('Gone');
  const stranger = await identity('Stranger');
  left.add(b64url(stranger.publicKey));
  const refused = await phone(bridge, gone, known(phoneRecord(gone, { revokedAt: 1, status: 'revoked' }), false));
  assert.equal(refused.handshake, false);
  assert.equal(await refused.closed, 4003);
  assert.deepEqual(await refused.heard(), []);
  const fine = await identity('Fine');
  const linkedOne = await phone(bridge, fine, known(phoneRecord(fine)));
  await linkedOne.accepted;
  assert.equal(linked(), 1, 'a phone no leave names links as before');
  assert.deepEqual(await linkedOne.heard(), []);
});
