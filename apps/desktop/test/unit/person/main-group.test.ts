// Which points and signatures count beside a library's answer (shared/person/main-group.ts, keys.ts signedBy): never one with a
// small part, always an ordinary one. The odd ones come from other curve code (link-vectors/odd-signatures.ts) than the rule's.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fromB64url } from '../../../src/runtime/devices/keys.ts';
import { entryOk, idOf, isKey, isSig, type Leave } from '../../../src/shared/person/index.ts';
import { signedBy } from '../../../src/shared/person/keys.ts';
import { inMainGroup, numberIn, ORDER } from '../../../src/shared/person/main-group.ts';
import { besideThePoint, mixedKey, withOrder } from '../../link-vectors/odd-signatures.ts';
import { key, leave, verify } from './people.ts';

const takesAll = (): boolean => true;
const ORDERS = [2, 4, 8] as const;
const point = (text: string): Uint8Array => fromB64url(text).subarray(0, 32);
const R = key('R');

test('no ordinary key and no ordinary signature is refused', () => {
  for (let i = 0; i < 150; i++) {
    const one = key(`ordinary ${i}`);
    const sig = one.sign(`text ${i}`);
    assert.ok(isKey(one.pub) && isSig(sig));
    assert.deepEqual([inMainGroup(point(one.pub)), inMainGroup(point(sig))], [true, true], one.pub);
    assert.equal(signedBy(verify, one.pub, `text ${i}`, sig), true);
    assert.equal(signedBy(verify, one.pub, `text ${i + 1}`, sig), false);
  }
});

test('a point with a part of order 2, 4 or 8 is refused in a key and in a signature, also by a library that takes everything', () => {
  for (const order of ORDERS) for (const name of ['A', 'B', 'C']) {
    const by = key(name);
    const said = leave(R, by);
    const sig = besideThePoint(by, idOf(said), order);
    assert.deepEqual([isSig(sig), inMainGroup(point(sig))], [true, false], `${name} ${order}`);
    assert.equal(entryOk({ ...said, sig }, takesAll), undefined, `signature, ${name} ${order}`);
    for (const fits of [true, false]) {
      const odd = mixedKey(by, (pub) => idOf({ ...said, by: pub }), fits, order);
      assert.deepEqual([isKey(odd.key), inMainGroup(point(odd.key)), inMainGroup(point(odd.sig))], [true, false, true], `${name} ${order}`);
      const entry: Leave = { ...said, by: odd.key, sig: odd.sig };
      for (let again = 0; again < 2; again++) assert.equal(entryOk(entry, takesAll), undefined, `key, ${name} ${order}`);
      if (fits) assert.equal(verify(fromB64url(odd.key), odd.text, fromB64url(odd.sig)), true, 'the library alone would take it');
    }
  }
});

test('the second half of a signature is below the group order, also for a library that takes everything', () => {
  const said = leave(R, key('A'));
  assert.ok(numberIn(fromB64url(said.sig).subarray(32)) < ORDER);
  assert.ok(entryOk(said, takesAll));
  assert.equal(entryOk({ ...said, sig: withOrder(said.sig) }, takesAll), undefined);
  const from = (s: bigint): string => Buffer.concat([point(said.sig), Buffer.from(Array.from({ length: 32 }, (_, i) => Number((s >> BigInt(8 * i)) & 255n)))]).toString('base64url');
  assert.deepEqual([ORDER - 1n, ORDER].map((s) => Boolean(entryOk({ ...said, sig: from(s) }, takesAll))), [true, false]);
});

test('bytes that are no point are refused, and of the others only the one in eight without a small part', () => {
  const count = { inside: 0, none: 0 };
  for (let y = 2; y < 402; y++) {
    const raw = new Uint8Array(32);
    [raw[0], raw[1]] = [y & 255, y >> 8];
    const plain = inMainGroup(raw);
    raw[31] = 0x80;
    assert.equal(inMainGroup(raw), plain, 'a point and its mirror image');
    if (plain) count.inside++; else count.none++;
  }
  assert.ok(count.inside >= 10 && count.inside <= 45, `${count.inside} of 400, about 25 expected`);
  const P = 2n ** 255n - 19n;
  const bytes = (v: bigint): Uint8Array => Uint8Array.from({ length: 32 }, (_, i) => Number((v >> BigInt(8 * i)) & 255n));
  for (let more = 0n; more < 19n; more++) assert.equal(inMainGroup(bytes(P + more)), false, 'a second spelling');
});
