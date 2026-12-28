// The committed ceremonies of a pairing (test/link-vectors/proof-v2.json) are what the code gives today. The script checks both sides
// of each against each other; here the file is read back as a device of the other side would meet it, with node:crypto where it can.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPrivateKey, createPublicKey, diffieHellman, verify as verifyRaw } from 'node:crypto';
import { utf8 } from '../../../src/shared/bytes.ts';
import { readMessage, readWord } from '../../../src/shared/link/find/messages.ts';
import { codeParts, digitsSecret } from '../../../src/shared/link/typed/proof.ts';
import { PAIRING_VECTORS } from '../../link-vectors/pairing.ts';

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

test('digits and codes of another form are no secret', () => {
  for (const digits of ['', '407', '40711', '40a1', ' 4071']) assert.throws(() => digitsSecret(digits), digits);
  for (const code of ['', 'A'.repeat(42), 'A'.repeat(44), `${'A'.repeat(42)}!`]) assert.equal(codeParts(code), undefined, code);
});
