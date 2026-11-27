// The connect request vectors the phone apps check byte for byte (apps/android/test/RemotePairTest.java,
// apps/ios/Tests/CoreTests/VectorTests.swift): the PC's own stable JSON, commitment, transcript, match code and MACs
// (shared/text/stable-json.ts, remote/sas.ts, devices/pair-proof.ts) print exactly these values.
// Owns: these assertions. Never: a network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stable } from '../../../src/shared/text/stable-json.ts';
import { commitment, matchCode, signedBytes, transcript } from '../../../src/runtime/remote/sas.ts';
import { mac } from '../../../src/runtime/devices/pair-proof.ts';
import type { PeerInfo } from '../../../src/runtime/devices/pair-proof.ts';

const fill = (n: number, value: number) => Buffer.alloc(n, value);

test('the connect request vectors shared with the phone apps', () => {
  const a = { id: 'dev_pc00000000001', name: 'Büro-PC "Nord"\b\f', role: 'home', pub: 'A'.repeat(43), addresses: ['http://192.168.1.2:47812', 'relay:x'] };
  const b = { id: 'dev_phone00000001', name: 'Pixel 8 😀', role: 'client', pub: 'B'.repeat(43), addresses: [] };
  const [ephA, ephB, na, nb] = [fill(32, 1), fill(32, 2), fill(16, 3), fill(16, 4)];
  assert.equal(stable(a), `{"addresses":["http://192.168.1.2:47812","relay:x"],"id":"dev_pc00000000001","name":"Büro-PC \\"Nord\\"\\b\\f","pub":"${'A'.repeat(43)}","role":"home"}`);
  const commit = commitment(ephA, ephB, na);
  assert.equal(commit, 'n3COWC9UlCCqDOpIne6s5D01wBTN6IurBDoqNCHoGm4');
  const t = transcript({ a: a as unknown as PeerInfo, b: b as unknown as PeerInfo, ephA, ephB, commit, role: 'phone' });
  assert.equal(t.toString('hex'), '1db4ffb7d7e36cbf29572f5eb12ae9df9a2940aaf41059658ddc538c1c783001');
  assert.equal(matchCode(t, na, nb), '8629');
  assert.equal(mac(fill(32, 5), 'remote-accept', a, t.toString('base64url')), '30e2N-SIxf7uJVX2uehSOYY4OYeC8rTIEb9xP9Dn_xY');
  assert.equal(mac(fill(32, 5), 'remote-wait', 'sess'), 'PTqd7ef_lYKBJOEU4Edkrk2Gi6e3T9SYRT8MwDY96NI');
  assert.equal(signedBytes('B', t).toString('hex').slice(0, 40), '77662d72656d6f74652d763120427c1db4ffb7d7');
});
