// {t:'left'} (21.12.2026, rendezvous/phone.ts): a phone whose person left the company on all their devices. Its live
// channel hears the frame, then ends (tellLeft) – another phone's stays; a named phone that links later – its row still
// giving it a scope, or removed – hears it once and is refused (4003), nothing reaches the phones' links; a removed phone
// no leave names is refused in the handshake as before and hears nothing. A linked phone that asks for its companies hears
// which others its person left (parcels.ts), and says when it has one. The phone side is the current app's handshake.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DeviceIdentity } from '../../../src/runtime/devices/identity.ts';
import { SecureChannel } from '../../../src/runtime/devices/channel.ts';
import { clientFinish, clientHello, type WelcomeMessage } from '../../../src/shared/link/handshake.ts';
import { dial } from '../../../src/shared/link/index.ts';
import { b64url } from '../../../src/runtime/devices/keys.ts';
import type { DeviceRecord } from '../../../src/runtime/devices/repo.ts';
import { PhoneBridge, relayPhone } from '../../../src/runtime/devices/rendezvous/phone.ts';
import type { Leave } from '../../../src/shared/company/index.ts';
import { systemClock } from '../../../src/runtime/system/clock.ts';
import { socketPair } from '../devices/socket-pair.ts';
import { fakeHost, memoryDb, silentLog } from '../devices/fakes.ts';

const identity = (name: string) => DeviceIdentity.load({ db: memoryDb(), host: fakeHost(), clock: systemClock, name });
const phoneRecord = (who: DeviceIdentity, extra: Partial<DeviceRecord> = {}): DeviceRecord =>
  ({ id: who.deviceId, name: 'Pixel', kind: 'phone', role: 'client', fingerprint: who.fingerprint, publicKey: b64url(who.publicKey), addresses: [], caps: {}, status: 'online', self: false, ...extra });
const settle = (ms = 30) => new Promise((resolve) => setTimeout(resolve, ms));
/** Waits for what has to come, however long a busy machine takes; settle() is only for what must not come (25.12.2026: 30 ms were too short there). */
const until = async (check: () => boolean) => { for (const end = Date.now() + 5_000; !check() && Date.now() < end;) await settle(5); };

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
  const heard = async (frame = false) => {
    if (!done) return [];
    const quiet = { send: () => undefined, close: () => undefined, onMessage: () => undefined, onClose: () => undefined };
    const reader = new SecureChannel(quiet, done.keys, { id: done.peerId, pub: done.peerPub, version: done.peer });
    const out: unknown[] = [];
    reader.onMessage((value) => out.push(value));
    reader.feed(frames);
    if (frame) await until(() => out.length > 0);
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
  const carried = new Map<string, Array<Leave & { company: string }>>();
  const heard: unknown[] = [];
  const leave = { user: 'human', keys: ['A'.repeat(43)], at: 1, by: 'B'.repeat(43), sig: 'C'.repeat(86) };
  const bridge = new PhoneBridge({
    identity: pc, log: silentLog, phone: (fp) => records.get(fp), left: (key) => (left.has(key) ? leave : undefined),
    links: { add: () => { linked++; return true; }, may: (id) => may.has(id) },
    carried: (key) => carried.get(key) ?? [], carriedHeard: (key, { user, at, by }) => { heard.push([key, user, at, by]); },
  });
  t.after(() => bridge.closeAll());
  const known = (record: DeviceRecord, scope = true) => { records.set(record.fingerprint, record); if (scope) may.add(record.id); return record; };
  return { bridge, known, left, leave, carried, heard, linked: () => linked };
}

test('a live phone channel hears {t:\'left\'} with the leave, then ends; another phone\'s channel stays', async (t) => {
  const { bridge, known, leave, linked } = await desk(t);
  const leaver = await identity('Leaver');
  const other = await identity('Other');
  const a = await phone(bridge, leaver, known(phoneRecord(leaver)));
  const b = await phone(bridge, other, known(phoneRecord(other)));
  await Promise.all([a.accepted, b.accepted]);
  await settle();
  assert.equal(linked(), 2);
  const told = bridge.tellLeft([leaver.deviceId], leave);
  assert.equal(await a.closed, 1000, 'the leaver\'s channel ends');
  assert.deepEqual(await a.heard(true), [{ t: 'left', left: leave }], 'after the one frame that says why');
  assert.deepEqual(await told, [], 'an older app does not answer: nobody counts it as told');
  const still = await Promise.race([b.closed, settle(80).then(() => 'open')]);
  assert.equal(still, 'open', 'the other phone stays linked');
  assert.deepEqual(await bridge.tellLeft([leaver.deviceId], leave), []); // a second time: nothing left to tell
});

test('a phone that answers {t:\'leftHeard\'} counts as told, and its channel ends at once', async (t) => {
  const { bridge, known, leave } = await desk(t);
  const who = await identity('Pixel');
  const [phoneEnd, pcEnd] = socketPair();
  const accepted = bridge.accept(pcEnd, known(phoneRecord(who)));
  const channel = await dial(phoneEnd, who, { expect: () => true, signal: AbortSignal.timeout(5_000) });
  const closed = new Promise((resolve) => channel.onClose(resolve));
  channel.onMessage((value) => { if ((value as { t?: string }).t === 'left') void channel.send({ t: 'leftHeard' }); });
  await accepted;
  const from = Date.now();
  assert.deepEqual(await bridge.tellLeft([who.deviceId], leave), [who.deviceId]);
  await closed;
  assert.ok(Date.now() - from < 2_000, 'without the wait for one that does not answer');
});

test('a named phone that links later hears {t:\'left\'} once and is refused (4003) – with its scope, or with its row removed', async (t) => {
  const { bridge, known, left, leave, linked } = await desk(t);
  const kept = await identity('Kept row');
  left.add(b64url(kept.publicKey));
  const one = await phone(bridge, kept, known(phoneRecord(kept)));
  assert.equal(one.handshake, true);
  assert.equal(await one.closed, 4003, 'refused: an older phone app takes it as today\'s refusal');
  await assert.rejects(one.accepted, /left the company/);
  assert.deepEqual(await one.heard(true), [{ t: 'left', left: leave }], 'with the leave, for a phone that does not know this PC');

  const removed = await identity('Removed row');
  left.add(b64url(removed.publicKey));
  const two = await phone(bridge, removed, known(phoneRecord(removed, { revokedAt: 1, status: 'revoked' }), false));
  assert.equal(two.handshake, true, 'the leave lets it through the handshake for this one frame');
  assert.equal(await two.closed, 4003);
  assert.deepEqual(await two.heard(true), [{ t: 'left', left: leave }]);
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

test('a linked phone that asks for its companies hears which others its person left, and says when it has one', async (t) => {
  const { bridge, known, carried, heard, leave } = await desk(t);
  const who = await identity('Pixel');
  const other = await identity('Tablet');
  const link = async (dev: DeviceIdentity) => {
    const [phoneEnd, pcEnd] = socketPair();
    const accepted = bridge.accept(pcEnd, known(phoneRecord(dev)));
    const channel = await dial(phoneEnd, dev, { expect: () => true, signal: AbortSignal.timeout(5_000) });
    const got: unknown[] = [];
    channel.onMessage((value) => { got.push(value); });
    await accepted;
    return { channel, got };
  };
  const one = { ...leave, company: 'D'.repeat(43) };
  carried.set(b64url(who.publicKey), [one]);
  const phoneOne = await link(who);
  const phoneTwo = await link(other);
  void phoneOne.channel.send({ t: 'companies', have: [] });
  void phoneTwo.channel.send({ t: 'companies', have: [] });
  await until(() => phoneOne.got.length > 0 && phoneTwo.got.length > 0);
  await settle();
  assert.deepEqual(phoneOne.got, [{ t: 'companies', companies: [], left: [one] }]);
  assert.deepEqual(phoneTwo.got, [{ t: 'companies', companies: [] }], 'another phone: the answer as before');
  void phoneOne.channel.send({ t: 'carriedHeard', user: one.user, at: one.at, by: one.by });
  await until(() => heard.length > 0);
  await settle();
  assert.deepEqual(heard, [[b64url(who.publicKey), one.user, one.at, one.by]], 'under the key of the channel, not one the phone names');
  assert.equal(phoneOne.channel.closed, false, 'the company on screen stays linked');
});
