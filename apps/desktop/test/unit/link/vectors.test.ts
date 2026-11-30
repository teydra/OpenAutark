// The link wire's vectors (test/link-vectors/link-v1.json, identity-sync P3): the desktop's link code run with the fixed
// inputs gives exactly the committed bytes, and the iPhone web app's WebCrypto code (src/ui/hosted) frames, seals and
// derives the same bytes from them. Android checks the same file (apps/android/test/relay/LinkVectorsTest.java).
// Owns: these assertions. Never: a network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { linkVectors, vectorsText, VECTORS_FILE, INPUT, bigPayload } from '../../link-vectors/make.ts';
import { fromB64url, utf8, fromUtf8, hex } from '../../../src/ui/hosted/bytes.ts';
import { CounterCipher, hkdf, verify, x25519 } from '../../../src/ui/hosted/crypto.ts';
import { SecureChannel, type Wire } from '../../../src/ui/hosted/channel.ts';
import { Tunnel } from '../../../src/ui/hosted/tunnel.ts';
import { commitment, mac, matchCode, sessionKey, signedBytes, transcript } from '../../../src/ui/hosted/sas.ts';

type Row = { hex: string; plain: string };
const committed = JSON.parse(readFileSync(VECTORS_FILE, 'utf8')) as Record<string, Record<string, unknown>>;
const h = committed.handshake;
const s = committed.seal;
const t = committed.tunnel;
const fromHex = (text: string) => Uint8Array.from(Buffer.from(text, 'hex'));
const X_PKCS8 = fromHex('302e020100300506032b656e04220420');
const xKey = (seed: string) => crypto.subtle.importKey('pkcs8', Uint8Array.from([...X_PKCS8, ...fromHex(seed)]), { name: 'X25519' }, false, ['deriveBits']);
/** Waits (a few event-loop turns – WebCrypto answers on the thread pool) until `done()`. */
async function until(done: () => boolean): Promise<void> {
  for (let i = 0; i < 200 && !done(); i++) await new Promise((resolve) => setTimeout(resolve, 5));
}

test('the desktop code gives exactly the committed vectors (regenerate with node test/link-vectors/make.ts)', () => {
  assert.equal(vectorsText(linkVectors()), readFileSync(VECTORS_FILE, 'utf8'));
});

test('the web app frames the channel byte for byte: its frames are the vectors, the PC\'s frames open', async () => {
  const sent: Uint8Array[] = [];
  const wire: Wire = { closed: false, sendText() {}, sendBinary: (data) => { sent.push(data); }, onMessage() {}, onClose() {}, close() {} };
  const channel = new SecureChannel(wire, fromHex(h.clientToServerKey as string), fromHex(h.serverToClientKey as string));
  const got: unknown[] = [];
  channel.onMessage((message) => got.push(message));
  for (const row of h.fromPhone as Row[]) await channel.send(JSON.parse(row.plain));
  assert.deepEqual(sent.map(hex), (h.fromPhone as Row[]).map((row) => row.hex));
  for (const row of h.fromPc as Row[]) channel.receive(fromHex(row.hex), false);
  await until(() => got.length === 2);
  assert.deepEqual(got.map((m) => JSON.stringify(m)), (h.fromPc as Row[]).map((row) => row.plain));
});

test('the web app derives the seal keys, seals the pairing request and opens the reply as the vectors say', async () => {
  const box = fromB64url(s.boxPublic as string);
  const opener = fromB64url(s.openerPublic as string);
  const okm = await hkdf(await x25519(await xKey(s.openerPrivate as string), box), Uint8Array.from([...opener, ...box]), s.info as string, 64);
  assert.equal(hex(okm.slice(0, 32)), s.toOwnerKey);
  assert.equal(hex(okm.slice(32)), s.toOpenerKey);
  const cipher = new CounterCipher(okm.slice(0, 32), okm.slice(32));
  assert.equal(Buffer.from(await cipher.seal(utf8(s.requestPlain as string))).toString('base64url'), s.requestSealed);
  assert.equal(fromUtf8((await cipher.open(fromB64url(s.replySealed as string)))!), s.replyPlain);
  const tk = await hkdf(await x25519(await xKey(s.openerPrivate as string), box), Uint8Array.from([...opener, ...box]), t.info as string, 64);
  assert.equal(hex(tk.slice(0, 32)), t.toOwnerKey);
  assert.equal(hex(tk.slice(32)), t.toOpenerKey);
  const phonePub = fromHex(h.phonePublic as string);
  assert.equal(await verify(phonePub, utf8(s.helloText as string), fromB64url(s.helloSig as string)), true);
  assert.equal(await verify(phonePub, utf8(s.tunnelText as string), fromB64url(s.tunnelSig as string)), true);
  assert.equal(await verify(fromHex(h.pcPublic as string), utf8(s.boxText as string), fromB64url(s.boxSig as string)), true);
});

test('the web app\'s tunnel writes the vectors\' frames and opens the PC\'s', async () => {
  const frames: Uint8Array[] = [];
  const tunnel = new Tunnel(t.tid as number, 'pc', { send: (frame) => { frames.push(frame); }, close() {} }, new CounterCipher(fromHex(t.toOwnerKey as string), fromHex(t.toOpenerKey as string)));
  await tunnel.sendText(t.textFromPhonePlain as string);
  assert.deepEqual(frames.map(hex), t.fromPhoneFrames);
  const got: string[] = [];
  tunnel.onMessage((data, isText) => { if (isText) got.push(fromUtf8(data)); });
  for (const frame of t.fromPcFrames as string[]) tunnel.receive(fromHex(frame));
  await until(() => got.length === 1);
  assert.deepEqual(got, [t.textFromPcPlain]);
  frames.length = 0;
  await tunnel.sendBinary(Uint8Array.from(bigPayload()));
  assert.deepEqual(frames.map((frame) => ({ head: hex(frame.subarray(0, 5)), length: frame.length, sha256: createHash('sha256').update(frame).digest('hex') })), t.bigFrames);
});

test('the web app\'s SAS values are the vectors\'', async () => {
  const v = committed.sas;
  const [ephA, ephB, na, nb] = [new Uint8Array(32).fill(1), new Uint8Array(32).fill(2), new Uint8Array(16).fill(3), new Uint8Array(16).fill(4)];
  const commit = await commitment(ephA, ephB, na);
  assert.equal(commit, v.commit);
  const tr = await transcript(INPUT.sasA, INPUT.sasB, ephA, ephB, commit, 'phone');
  assert.equal(hex(tr), v.transcript);
  assert.equal(await matchCode(tr, na, nb), v.code);
  assert.equal(await mac(new Uint8Array(32).fill(5), 'remote-accept', INPUT.sasA, Buffer.from(tr).toString('base64url')), v.macAccept);
  assert.equal(hex(signedBytes('A', tr)), v.signedA);
  assert.equal(hex(await sessionKey(await xKey(v.sessionPrivate as string), fromHex(v.sessionPeerPublic as string), tr)), v.sessionKey);
});
