// The committed bytes of how two devices find each other (test/link-vectors/find-v1.json) are what the code gives today, and what is
// read back from the file is what was written. The roots, topics, orders and one seal are worked out here a second time with nothing
// but node:crypto, by the text of the design: a mistake of the PC must not reach Android and iPhone by way of the file. The sizes of
// the design stand here as numbers, so that a longer field shows here and not on a relay.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDecipheriv, createHash, createHmac, createPrivateKey, createPublicKey, diffieHellman, hkdfSync } from 'node:crypto';
import { b64url, fromUtf8, hex, utf8 } from '../../../src/shared/bytes.ts';
import { placeKind, turnKind } from '../../../src/shared/link/find/address.ts';
import { LINK_START, linkText, qrText, readLink, readQr } from '../../../src/shared/link/find/links.ts';
import { cutWord, joinWord, MAX_PIECES, PIECE, readMessage, readWord, writeMessage, writeWord, type Say } from '../../../src/shared/link/find/messages.ts';
import { CHARS, findPub, MAX_JSON, openMessage, relayOrder, sealKey, sealMessage, SIZES, topics } from '../../../src/shared/link/find/roots.ts';
import { checkSdp } from '../../../src/shared/link/sdp-check.ts';
import { FIND_VECTORS } from '../../link-vectors/find.ts';
import { add, key, open } from '../person/people.ts';
import { fromHex } from './helpers.ts';

const file = JSON.parse(FIND_VECTORS.committed());
const raw = (text: string): Buffer => Buffer.from(text, 'hex');
const sha = (bytes: Uint8Array): Buffer => createHash('sha256').update(bytes).digest();
const hkdf = (ikm: Uint8Array, salt: Uint8Array, info: string): Buffer => Buffer.from(hkdfSync('sha256', ikm, salt, info, 32));
const derive = (ikm: Uint8Array, label: string): Buffer => hkdf(ikm, Buffer.alloc(0), `no-server/find/1/${label}`);
const mac = (secret: Uint8Array, text: string): string => createHmac('sha256', secret).update(text).digest('hex');
const x25519 = (secret: Uint8Array, pub: Uint8Array): Buffer => diffieHellman({
  privateKey: createPrivateKey({ key: Buffer.concat([raw('302e020100300506032b656e04220420'), secret]), format: 'der', type: 'pkcs8' }),
  publicKey: createPublicKey({ key: Buffer.concat([raw('302a300506032b656e032100'), pub]), format: 'der', type: 'spki' }),
});

test('the committed file is what the code gives today, to the letter', async () => {
  assert.equal(await FIND_VECTORS.text(), FIND_VECTORS.committed(), 'run node test/link-vectors/find.ts and look at what changed');
});

test('pair root, topics and orders, worked out a second time', async () => {
  const [one, two] = file.devices.each;
  for (const device of [one, two]) {
    assert.equal(device.findSecret, createHash('sha512').update(raw(device.seed)).digest().subarray(0, 32).toString('hex'));
    assert.equal(device.fingerprint, sha(raw(device.key)).toString('hex'));
  }
  const pair = file.roots.find((root: { kind: string }) => root.kind === 'pair');
  const shared = x25519(raw(one.findSecret), raw(two.findPublic));
  assert.deepEqual(x25519(raw(two.findSecret), raw(one.findPublic)), shared, 'the public key from the device key belongs to the secret from its seed');
  const salt = Buffer.concat([raw(one.fingerprint), raw(two.fingerprint)].sort(Buffer.compare));
  assert.equal(pair.root, hkdf(shared, salt, 'wf-root-pair-v1').toString('hex'));
  for (const root of file.roots) {
    assert.deepEqual(root.keys, { topic: derive(raw(root.root), 'topic').toString('hex'), seal: derive(raw(root.root), 'seal').toString('hex'), rank: derive(raw(root.place), 'rank').toString('hex') }, root.kind);
    assert.equal(root.topic, mac(raw(root.keys.topic), `t${Math.floor(file.now / 3600)}`), root.kind);
    const value = (relay: string): string => mac(raw(root.keys.rank), relay);
    assert.deepEqual(root.order, [...root.order].sort((a, b) => (value(a) < value(b) ? -1 : 1)), root.kind);
    assert.deepEqual(await relayOrder(fromHex(root.place), [...root.order].reverse()), root.order);
  }
  for (const at of file.topics.at) assert.deepEqual(at.listener, await topics(fromHex(file.topics.root), at.ts));
  for (const odd of file.devices.odd) assert.equal(hex(findPub(fromHex(odd.key))), odd.findPublic, odd.why);
});

test('the seal opens with nothing but AES-GCM, and what is not whole stays shut', async () => {
  const { whole } = file.seal;
  const content = Buffer.from(whole.content, 'base64');
  const shut = createDecipheriv('aes-256-gcm', raw(file.seal.key), content.subarray(0, 12)).setAuthTag(content.subarray(-16));
  const plain = Buffer.concat([shut.update(content.subarray(12, -16)), shut.final()]);
  assert.equal(plain.toString('hex'), whole.plain);
  assert.equal(plain.subarray(4, 4 + plain.readUInt32BE(0)).toString(), whole.json);
  const root = file.roots[0];
  const seal = await sealKey(fromHex(root.root));
  const sealed = await sealMessage(seal, utf8('{"v":1}'), fromHex(file.seal.iv));
  assert.equal(fromUtf8((await openMessage(seal, sealed))!), '{"v":1}');
  assert.equal(await openMessage(seal, whole.content.slice(4)), undefined);
  for (const { why, content: closed } of file.seal.closed) assert.equal(await openMessage(seal, closed), undefined, why);
  for (let at = 0; at < content.length; at++) {
    const changed = Buffer.from(content);
    changed[at]! ^= 1 << (at % 8);
    assert.equal(await openMessage(seal, changed.toString('base64')), undefined, `one bit of byte ${at} is changed`);
  }
  assert.deepEqual(file.seal.sizes, SIZES.map((size, at) => ({ size, characters: CHARS[at] })));
  assert.deepEqual(CHARS, [720, 1404, 2768, 5500, 8192]);
});

test('every message at its largest fits, and is read back as it was written', () => {
  const sizes = Object.fromEntries(file.messages.largest.map((one: { name: string; bytes: number; characters: number }) => [one.name, [one.bytes, one.characters]]));
  assert.deepEqual(Object.values(sizes), [[310, 720], [717, 1404], [6054, 8192], [5455, 8192], [132, 720], [201, 720], [170, 720], [5993, 8192], [104, 720], [79, 720]]);
  const kinds = new Set<string>();
  for (const { name, json, bytes } of file.messages.largest) {
    const read = readMessage(utf8(json), file.now);
    assert.ok('message' in read, name);
    assert.equal(fromUtf8(writeMessage(read.message)), json, name);
    assert.ok(bytes <= MAX_JSON);
    kinds.add(read.message.t);
  }
  assert.deepEqual([...kinds].sort(), ['answer', 'ask', 'got', 'hello', 'meet', 'offer', 'old', 'say', 'take']);
});

test('other ways to write a message are taken, wrong ones refused for the reason given', () => {
  for (const { why, now, json, written } of file.messages.ways) {
    const read = readMessage(utf8(json), now ?? undefined);
    assert.ok('message' in read, why);
    if (written) assert.equal(fromUtf8(writeMessage(read.message)), written, why); // `old` of another version is only read
  }
  for (const { why, now, json, refused } of file.messages.refused) assert.deepEqual(readMessage(utf8(json), now ?? undefined), { refused }, why);
});

test('words, their pieces, and the largest of them', () => {
  for (const { json } of file.words.good) assert.equal(fromUtf8(writeWord(readWord(utf8(json))!)), json);
  for (const { why, json, written } of file.words.ways) assert.equal(fromUtf8(writeWord(readWord(utf8(json))!)), written, why);
  for (const { why, json } of file.words.bad) assert.equal(readWord(utf8(json)), undefined, why);
  const { cut } = file.words;
  assert.deepEqual(cutWord(utf8(cut.json), cut.doc), cut.pieces);
  assert.equal(fromUtf8(joinWord([...cut.pieces].reverse() as Say[])!), cut.json, 'in any order');
  assert.equal(joinWord(cut.pieces.slice(1)), undefined, 'one is missing');
  assert.equal(PIECE * MAX_PIECES, 88_000);
  assert.equal(cutWord(new Uint8Array(PIECE * MAX_PIECES), cut.doc).length, MAX_PIECES);
  assert.throws(() => cutWord(new Uint8Array(PIECE * MAX_PIECES + 1), cut.doc));
});

test('sizes the design counts with: My ID entries, the word `who`, link, QR code and topics', () => {
  const [root, pc, phone] = ['root', 'pc', 'phone'].map(key) as [ReturnType<typeof key>, ReturnType<typeof key>, ReturnType<typeof key>];
  const length = (value: object): number => JSON.stringify(value).length;
  const [first, next] = [open(root, pc), add(root, pc, phone, b64url(new Uint8Array(16)))];
  assert.deepEqual([length(first), length(next)], [307, 389]);
  const letters = (bytes: number): string => b64url(new Uint8Array(bytes));
  const who = (adds: number): number => length({ w: 'who', y: letters(32), proof: letters(32), id: letters(32), key: letters(32), sig: letters(64), chain: [first, ...Array(adds).fill(next)] });
  assert.deepEqual([who(0), who(5), who(20)], [631, 2581, 8431]);
  assert.ok(58n ** 33n > 2n ** 192n && 58n ** 32n < 2n ** 192n, '33 characters are the fewest that hold 24 bytes');
  for (const { bytes, text } of file.qr.good) assert.deepEqual([bytes.length / 2, /#id2\.(.*)\.id$/.exec(text)![1]!.length], [68, 91]);
  assert.deepEqual([200 * 3, 100 * (64 + 3)], [600, 6700], 'topics of 200 pairs; one filter of 100');
});

test('addresses, SDP, QR code and guest link', () => {
  for (const place of file.places.good) assert.ok(placeKind(place), place);
  for (const place of file.places.bad) assert.equal(placeKind(place), undefined, place);
  for (const url of file.places.turn.good) assert.ok(turnKind(url), url);
  for (const url of file.places.turn.bad) assert.equal(turnKind(url), undefined, url);
  for (const one of file.sdp) assert.equal(checkSdp(one.in, one.op, one.try), one.out ?? undefined, one.why);
  for (const { want, fingerprint, value, at, text } of file.qr.good) {
    assert.equal(qrText({ want, fingerprint: fromHex(fingerprint), value: fromHex(value), at }), text);
    assert.deepEqual(readQr(text), { want, fingerprint: fromHex(fingerprint), value: fromHex(value), at });
  }
  for (const { why, text, as } of file.qr.also) assert.equal(qrText(readQr(text)!), as, why);
  for (const { why, text } of file.qr.bad) assert.equal(readQr(text), undefined, why);
  assert.equal(file.link.hostText, `autark-meet-v3|${Buffer.from(raw(file.link.hostKey)).toString('base64url')}`);
  for (const { host, secret, last33, link } of file.link.good) {
    assert.equal(LINK_START + linkText(fromHex(host), fromHex(secret)), link);
    assert.deepEqual(readLink(last33), { text: last33, host: fromHex(host), secret: fromHex(secret) });
  }
  for (const { why, last33 } of file.link.bad) assert.equal(readLink(last33), undefined, why);
});
