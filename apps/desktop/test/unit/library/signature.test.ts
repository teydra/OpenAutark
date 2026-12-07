// The signature contract of the public library (library/key.ts; DESIGN-2 §4 "Signature"), against the one fixture both sides read
// (services/library/test/fixtures/signal.json): the key pair gives the fixture's pub and key16, the three texts are byte for byte
// the fixture's and their signatures are the fixture's (Ed25519 is deterministic); this installation's key is made once in
// kv library/key.
// Owns: these assertions. Never: the network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPublicKey, verify } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { key16Of, keyOf, libraryKey, shareText, signalText } from '../../../src/runtime/library/key.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate } from '../../../src/runtime/db/migrate.ts';

const FIXTURE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../../services/library/test/fixtures/signal.json');

interface Fixture {
  jwk: { d: string; x: string };
  pub: string;
  key16: string;
  rate: { row: { t: 'rate'; entry: string; stars: number; note: string; ts: number; sig: string }; text: string };
  use: { row: { t: 'use'; entry: string; ts: number; sig: string }; text: string };
  share: { row: { kind: string; name: string; description: string; body: string; files: Record<string, string>; ts: number; sig: string }; text: string };
}

const fixture = JSON.parse(readFileSync(FIXTURE, 'utf8')) as Fixture;

test('the fixture key gives its pub and key16', () => {
  const key = keyOf(fixture.jwk);
  assert.equal(key.pub, fixture.pub);
  assert.equal(key.pub.length, 44);
  assert.equal(key.key16, fixture.key16);
  assert.equal(key16Of(fixture.pub), fixture.key16);
});

test('rate, use and share: the signed text and its signature are the fixture\'s', () => {
  const key = keyOf(fixture.jwk);
  const { rate, use, share } = fixture;
  assert.equal(signalText(rate.row), rate.text);
  assert.equal(signalText(use.row), use.text, 'a use signs stars 0 and the hash of an empty note');
  assert.equal(shareText(share.row), share.text, 'the files are hashed sorted by name');
  for (const [text, sig] of [[rate.text, rate.row.sig], [use.text, use.row.sig], [share.text, share.row.sig]]) {
    assert.equal(key.sign(text), sig);
    assert.equal(sig.length, 88);
  }
  const pub = createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: fixture.jwk.x }, format: 'jwk' });
  assert.ok(verify(null, Buffer.from(rate.text, 'utf8'), pub, Buffer.from(rate.row.sig, 'base64')));
  assert.notEqual(signalText({ ...rate.row, stars: 5 }), rate.text, 'another star count is another text');
});

test('this installation\'s key is made once and kept in kv library/key', () => {
  const db = new Db(':memory:');
  migrate(db);
  const first = libraryKey(db, 1);
  const second = libraryKey(db, 2);
  assert.equal(first.pub, second.pub);
  assert.equal(first.key16, key16Of(first.pub));
  assert.match(first.key16, /^[0-9a-f]{16}$/);
  const stored = new KvRepo(db).get<{ d: string; x: string }>('library', 'key');
  assert.equal(Buffer.from(stored?.x ?? '', 'base64url').toString('base64'), first.pub);
  assert.equal(first.sign('x').length, 88);
  db.close();
});
