// W (19.11.2026): a phone wakes a PC whose app is closed by itself – no PC online. The PC's side of it: the wake file
// pins my own phones (wake.ts wakeFileFor), the helper's checkWake takes a wake signed with a pinned phone's key, and
// the signed text is pinned by a vector the phone apps check too (apps/android/test/relay/WakeTest.java,
// apps/ios/Tests/CoreTests/WakeTests.swift). The helper on the real meeting server: away-wake.test.ts.
// Owns: these assertions. Never: a real phone, Electron or the network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPrivateKey, sign as nodeSign, type KeyObject } from 'node:crypto';
import { b64url, exportPrivate, fingerprintOf, generateEd25519, rawPublic } from '../../../src/runtime/devices/keys.ts';
import type { DeviceRecord } from '../../../src/runtime/devices/repo.ts';
import { checkWake, signWake, wakeFpOf } from '../../../src/runtime/devices/wake-sign.ts';
import { wakeFileFor } from '../../../src/runtime/devices/wake.ts';
import { wakeText } from '../../../src/shared/model/wake.ts';

/** RFC 8032 7.1 TEST 1's seed, the box, time and nonce of the vector (relay/WakeTest.java uses the same). */
const SEED = '9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60';
const VECTOR = { wakeFp: 'a'.repeat(64), box: b64url(Buffer.alloc(32, 1)), at: 1_763_500_000_000, nonce: 'wakewakewakewake0001' };
const VECTOR_SIG = 'tSWuVIlhc3dU7NWSk-9BKhQAxIivuIUmDLX-XM71H6ZAX5bKyPsPkz6xzMlm_uvLzuGOrK1OlYPKof3Sv19DAA';
const PKCS8 = Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), Buffer.from(SEED, 'hex')]);

const record = (row: Partial<DeviceRecord> & Pick<DeviceRecord, 'id' | 'kind' | 'fingerprint'>): DeviceRecord => ({
  name: row.id, role: row.kind === 'pc' ? 'home' : 'client', addresses: [], caps: {}, status: 'offline', self: false, ...row,
});

interface Phone { privateKey: KeyObject; pub: string; fp: string }
function newPhone(): Phone {
  const pair = generateEd25519();
  const raw = rawPublic(pair.publicKey);
  return { privateKey: pair.privateKey, pub: b64url(raw), fp: fingerprintOf(raw) };
}
const phoneRecord = (phone: Phone, extra: Partial<DeviceRecord> = {}): DeviceRecord =>
  record({ id: `dev_${phone.fp.slice(0, 8)}`, kind: 'phone', fingerprint: phone.fp, publicKey: phone.pub, ...extra });

test('the wake text: the PC and the phone apps sign the same bytes', () => {
  const { wakeFp, box, at, nonce } = VECTOR;
  assert.equal(wakeText(wakeFp, box, at, nonce), `wf-wake-v1|${'a'.repeat(64)}|AQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQE|1763500000000|wakewakewakewake0001`);
  const key = createPrivateKey({ key: PKCS8, format: 'der', type: 'pkcs8' });
  assert.equal(signWake((data) => nodeSign(null, data, key), wakeFp, box, at, nonce).sig, VECTOR_SIG);
});

test('the helper\'s file pins my own PCs and phones – not an employee\'s phone, not a removed one', () => {
  const mine = newPhone();
  const pc = generateEd25519();
  const pcPub = b64url(rawPublic(pc.publicKey));
  const devices = [
    record({ id: 'dev_pc', kind: 'pc', fingerprint: wakeFpOf(pcPub), publicKey: pcPub }),
    phoneRecord(mine),
    phoneRecord(newPhone(), { personId: 'pe_1' }),
    phoneRecord(newPhone(), { status: 'revoked', revokedAt: 1 }),
  ];
  const helper = generateEd25519();
  const key = { pub: b64url(rawPublic(helper.publicKey)), pkcs8: exportPrivate(helper.privateKey) };
  const file = wakeFileFor({ relay: 'wss://meet.example', key, devices });
  assert.deepEqual(file?.pins, [{ fp: wakeFpOf(pcPub), pub: pcPub }, { fp: mine.fp, pub: mine.pub }]);
  const onlyPhone = wakeFileFor({ relay: 'wss://meet.example', key, devices: [phoneRecord(mine)] });
  assert.equal(onlyPhone?.pins.length, 1, 'a PC with only my phone linked can be woken too');
});

test('checkWake takes a phone-signed wake from a pinned phone only', () => {
  const phone = newPhone();
  const stranger = newPhone();
  const pins = [{ fp: phone.fp, pub: phone.pub }];
  const session = { wakeFp: 'f'.repeat(64), box: b64url(Buffer.alloc(32, 7)) };
  const now = 2_000_000;
  const seen = new Set<string>();
  const signed = (who: Phone, nonce: string) => signWake((data) => nodeSign(null, data, who.privateKey), session.wakeFp, session.box, now, nonce);
  const fromStranger = signed(stranger, 'strangerstranger01');
  assert.equal(checkWake(fromStranger, stranger.fp, pins, session, now, seen), false, 'an unpinned key');
  assert.equal(checkWake(fromStranger, phone.fp, pins, session, now, seen), false, 'a pinned name with another key\'s signature');
  const body = signed(phone, 'phonephonephone001');
  assert.equal(checkWake(body, phone.fp, pins, session, now, seen), true);
  assert.equal(checkWake(body, phone.fp, pins, session, now, seen), false, 'once');
});
