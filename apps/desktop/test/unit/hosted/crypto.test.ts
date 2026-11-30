// The link core's primitives on WebCrypto (src/shared/link/crypto.ts – the runtime's and the iPhone web app's one
// implementation, identity-sync P3): the RFC 8032 / 7748 / 5869 vectors, a device key made in WebCrypto signs what
// node:crypto verifies (and the other way round), and the ID the web app finds a wake helper under (hosted/wake.ts
// wakeIdOf, on shared/company codeOf) equals the runtime's remote/id.ts on random fingerprints. The link wire's own bytes:
// test/unit/link/vectors.test.ts.
// Owns: these assertions. Never: a network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, randomBytes, sign as nodeSign } from 'node:crypto';
import { b64url, hex, utf8 } from '../../../src/shared/bytes.ts';
import { fingerprint, hkdf, newDeviceKey, sign, verify, x25519 } from '../../../src/shared/link/crypto.ts';
import { sas } from '../../../src/shared/link/index.ts';
import { wakeIdOf } from '../../../src/ui/hosted/wake.ts';
import { validRemoteId } from '../../../src/shared/model/remote.ts';
import { remoteIdOf as runtimeRemoteId } from '../../../src/runtime/remote/id.ts';
import { verifyEd25519 } from '../../../src/runtime/devices/keys.ts';

const fill = (n: number, value: number) => new Uint8Array(n).fill(value);
const fromHex = (text: string): Uint8Array<ArrayBuffer> => Uint8Array.from(Buffer.from(text, 'hex'));

test('RFC vectors: Ed25519 verify (8032 test 1), X25519 (7748 §6.1), HKDF-SHA256 (5869 case 1)', async () => {
  const pub = fromHex('d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a');
  const sig = fromHex('e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e065224901555fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b');
  assert.equal(await verify(pub, new Uint8Array(0), sig), true);
  assert.equal(await verify(pub, utf8('x'), sig), false);
  const alice = await crypto.subtle.importKey('jwk', {
    kty: 'OKP', crv: 'X25519',
    d: b64url(fromHex('77076d0a7318a57d3c16c17251b26645df4c2f87ebc0992ab177fba51db92c2a')),
    x: b64url(fromHex('8520f0098930a754748b7ddcb43ef75a0dbf3a0d26381af4eba4a98eaa9b4e6a')),
  }, { name: 'X25519' }, false, ['deriveBits']);
  const shared = await x25519(alice, fromHex('de9edb7d7b7dc1b4d35b61c2ece435373f8343c85b78674dadfc7e146f882b4f'));
  assert.equal(hex(shared), '4a5d9d5ba4ce2de1728e3bf480350f25e07e21c947d19e3376f09b3c1e161742');
  await assert.rejects(x25519(alice, new Uint8Array(32)), 'a low-order key is refused');
  const okm = await hkdf(fill(22, 0x0b), fromHex('000102030405060708090a0b0c'), fromHex('f0f1f2f3f4f5f6f7f8f9'), 42);
  assert.equal(hex(okm), '3cb25f25faacd57a90434f64d0362f2a2d2d0a90cf1a5a4c5db02d56ecc4c5bf34007208d5b887185865');
});

test('the length-prefixed hash and the wake helper\'s ID agree with the runtime on random inputs', async () => {
  for (let round = 0; round < 25; round++) {
    const fp = createHash('sha256').update(randomBytes(32)).digest('hex');
    const id = await wakeIdOf(fp);
    assert.equal(id, runtimeRemoteId(fp));
    assert.equal(validRemoteId(id.slice(0, 8) + String((Number(id[8]) + 1) % 10)), false);
    const na = randomBytes(16);
    assert.equal(hex(await sas.lpHash('x', new Uint8Array(na))), createHash('sha256').update('1:x16:').update(na).digest('hex'));
  }
});

test('a device key made in WebCrypto is non-extractable and signs what node:crypto verifies, and the other way round', async () => {
  const key = await newDeviceKey();
  assert.equal(key.privateKey.extractable, false);
  const data = utf8('wf-relay-v1|hello|abc');
  const signature = await sign(key.privateKey, data);
  assert.equal(verifyEd25519(key.pub, data, signature), true);
  assert.equal(await fingerprint(key.pub), createHash('sha256').update(key.pub).digest('hex'));
  const node = generateKeyPairSync('ed25519');
  const raw = node.publicKey.export({ type: 'spki', format: 'der' }).subarray(-32);
  assert.equal(await verify(new Uint8Array(raw), data, new Uint8Array(nodeSign(null, data, node.privateKey))), true);
});
