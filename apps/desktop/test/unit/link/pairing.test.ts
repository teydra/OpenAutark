// The committed ceremonies of a pairing (test/link-vectors/proof-v2.json) are what the code gives today. The script checks both sides
// of each against each other; here the file is read back as a device of the other side would meet it, with node:crypto where it can.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPrivateKey, createPublicKey, diffieHellman, verify as verifyRaw } from 'node:crypto';
import { b64url, utf8 } from '../../../src/shared/bytes.ts';
import { openGrant } from '../../../src/shared/company/index.ts';
import { readMessage, readWord } from '../../../src/shared/link/find/messages.ts';
import { codeParts, digitsSecret, proofHolds } from '../../../src/shared/link/typed/proof.ts';
import { ceremonies, PAIRING_VECTORS, saidTo } from '../../link-vectors/pairing.ts';
import { fromHex, oneBitOff } from './helpers.ts';

const file = JSON.parse(PAIRING_VECTORS.committed());
const keys = new Map<string, string>(file.keys.map((one: { name: string; pub: string }) => [one.name, one.pub]));
const raw = (text: string): Buffer => Buffer.from(text, 'hex');
const der = (head: string, bytes: Buffer): Buffer => Buffer.concat([raw(head), bytes]);
const signedBy = (by: string, text: string, signature: string): boolean =>
  verifyRaw(null, Buffer.from(text), createPublicKey({ key: der('302a300506032b6570032100', Buffer.from(keys.get(by)!, 'base64url')), format: 'der', type: 'spki' }), Buffer.from(signature, 'base64url'));

test('the committed file is what the code gives today, to the letter', async () => {
  assert.equal(await PAIRING_VECTORS.text(), PAIRING_VECTORS.committed(), 'run node test/link-vectors/pairing.ts and look at what changed');
});

test('one ceremony per want: the shared point, every signature and every word hold', () => {
  assert.deepEqual(file.ceremonies.map((one: { want: string }) => one.want).sort(), ['company', 'device', 'person']);
  for (const { want, steps, signed, words, asks, takes } of file.ceremonies) {
    for (const [scalar, y] of [[steps.askerScalar, steps.takerY], [steps.takerScalar, steps.askerY]]) {
      const shared = diffieHellman({
        privateKey: createPrivateKey({ key: der('302e020100300506032b656e04220420', raw(scalar)), format: 'der', type: 'pkcs8' }),
        publicKey: createPublicKey({ key: der('302a300506032b656e032100', raw(y)), format: 'der', type: 'spki' }),
      });
      assert.equal(shared.toString('hex'), steps.shared, want);
    }
    for (const [name, one] of Object.entries(signed as Record<string, { by: string; text: string; signature: string } | undefined>)) if (one) assert.ok(signedBy(one.by, one.text, one.signature), `${want}: ${name}`);
    for (const { word } of words) assert.deepEqual(readWord(utf8(JSON.stringify(word))), word, `${want}: ${word.w}`);
    for (const body of [asks, takes]) assert.ok('message' in readMessage(utf8(JSON.stringify({ v: 1, m: '0'.repeat(16), f: '1'.repeat(16), ts: 1, ...body }))), `${want}: ${body.t}`);
  }
});

test('each reason for a no stands in the file', () => {
  assert.deepEqual([...new Set(file.wrong.map((one: { no: string }) => one.no))].sort(), ['chain', 'dev', 'grant', 'id', 'joinSig', 'list', 'note', 'proof', 'sig']);
  assert.deepEqual(file.digits.map((one: { no: string }) => one.no), ['proof', 'point']);
});

test('one changed bit in a proof, key, signature, list or grant, and the word is not taken', async () => {
  const ran = await ceremonies();
  const free: string[] = [];
  let changed = 0;
  for (const { want, steps, asks, words } of file.ceremonies) {
    for (const { from, word } of words) {
      if (word.w === 'point' || (from === 'asker' && word.w === 'done')) continue;
      assert.equal(await saidTo(ran, want, word), undefined, `${want}: ${word.w}`);
      for (const { where, value } of oneBitOff(word)) {
        const said = await saidTo(ran, want, value);
        const proof = word.w !== 'who' || proofHolds(fromHex(steps.takerProof), value.proof);
        changed++;
        if (!said && proof) free.push(`${want} ${word.w}${where.replace(/ byte .*/, '')}`);
      }
      if (!word.grant) continue;
      const open = (grant: string) => openGrant(fromHex(steps.session), fromHex(asks.q), grant).then((read) => read ?? null, () => null);
      const sealed = Buffer.from(word.grant, 'base64url');
      assert.ok(await open(word.grant));
      for (let at = 0; at < sealed.length; at++) {
        const other = Buffer.from(sealed);
        other[at]! ^= 1 << (at % 8);
        assert.equal(await open(b64url(other)), null, `grant, byte ${at}`);
      }
    }
  }
  assert.ok(changed > 1000, `${changed} changes`);
  // `dev` only informs there; what counts is the key that signed.
  assert.deepEqual([...new Set(free)], ['device mine.dev.pub', 'device done.dev.pub', 'company done.dev.pub']);
});

test('digits and codes of another form are no secret', () => {
  for (const digits of ['', '407', '40711', '40a1', ' 4071']) assert.throws(() => digitsSecret(digits), digits);
  for (const code of ['', 'A'.repeat(42), 'A'.repeat(44), `${'A'.repeat(42)}!`]) assert.equal(codeParts(code), undefined, code);
});
