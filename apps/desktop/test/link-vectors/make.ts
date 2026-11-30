// The link wire's test vectors (identity-sync P3, 30.11.2026): fixed keys and nonces in, the exact bytes out – the hello,
// welcome and auth of the peer handshake, channel frames both ways, the relay seal (pairing and tunnel keys, sealed
// messages, what a device signs for the meeting server), tunnel frames (text sealed, a long binary message in chunks),
// the connect request's SAS values and the Remote IDs. linkVectors() runs the desktop's own code; the X25519 keys and
// nonces it would draw at random come from fixed seeds (node:crypto's generateKeyPairSync/randomBytes answer from a queue
// while it runs). `node test/link-vectors/make.ts` writes link-v1.json (read by test/unit/link/vectors.test.ts and
// apps/android/test/relay/LinkVectorsTest.java) and apps/ios/Tests/CoreTests/DesktopVectors.swift (the same JSON for
// the Swift tests; the Swift port is not built here).
// Owns: the vector inputs and how they are run. Never: changes the code it runs.

import { createHash, createPrivateKey, createPublicKey, type KeyObject } from 'node:crypto';
import { createRequire, syncBuiltinESMExports } from 'node:module';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import * as hs from '../../src/runtime/devices/handshake.ts';
import * as chan from '../../src/runtime/devices/channel.ts';
import * as seal from '../../src/runtime/devices/rendezvous/seal.ts';
import { RelayTunnel } from '../../src/runtime/devices/rendezvous/tunnel.ts';
import * as keys from '../../src/runtime/devices/keys.ts';
import * as sas from '../../src/runtime/remote/sas.ts';
import { mac } from '../../src/runtime/devices/pair-proof.ts';
import { remoteIdOf } from '../../src/runtime/remote/id.ts';
import { stable } from '../../src/shared/text/stable-json.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
export const VECTORS_FILE = path.join(here, 'link-v1.json');
const SWIFT_FILE = path.resolve(here, '../../../ios/Tests/CoreTests/DesktopVectors.swift');

const fill = (n: number, v: number) => Buffer.alloc(n, v);
const hex = (b: Uint8Array) => Buffer.from(b).toString('hex');
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const ED_PKCS8 = Buffer.from('302e020100300506032b657004220420', 'hex');
const X_PKCS8 = Buffer.from('302e020100300506032b656e04220420', 'hex');
const edPrivate = (seed: Buffer) => createPrivateKey({ key: Buffer.concat([ED_PKCS8, seed]), format: 'der', type: 'pkcs8' });
const xPrivate = (seed: Buffer) => createPrivateKey({ key: Buffer.concat([X_PKCS8, seed]), format: 'der', type: 'pkcs8' });
const rawPub = (priv: KeyObject) => keys.rawPublic(createPublicKey(priv));

/** The fixed inputs (seeds of Ed25519 device keys and X25519 ephemeral keys, nonces, ids, payloads). */
export const INPUT = {
  phoneSeed: fill(32, 0x11), pcSeed: fill(32, 0x22), phoneEph: fill(32, 0x33), nonce: fill(16, 0x44),
  box: fill(32, 0x55), opener: fill(32, 0x66), pcEph: fill(32, 0x77), sessionA: fill(32, 0x08), sessionB: fill(32, 0x09),
  phoneId: 'dev_phone00000000000001', pcId: 'dev_pc0000000000000001', app: '0.3.24', tid: 7,
  fromPc: [{ t: 'd', s: 1, b: 'SFRUUC8xLjEgMjAwIE9LDQoNCg==' }, { t: 'e', s: 1 }],
  fromPhone: [{ t: 'o', s: 1 }, { id: 1, method: 'chat.send', params: { text: 'Grüße 😀', at: 1764500000000 } }],
  /** A binary tunnel message longer than two chunks: byte i is (i * 7) & 255. */
  bigLength: 130_000,
  sasA: { id: 'dev_pc00000000001', name: 'Büro-PC "Nord"\b\f', role: 'home', pub: 'A'.repeat(43), addresses: ['http://192.168.1.2:47812', 'relay:x'] },
  sasB: { id: 'dev_phone00000001', name: 'Pixel 8 😀', role: 'client', pub: 'B'.repeat(43), addresses: [] as string[] },
};
export const bigPayload = (): Buffer => Buffer.from(Array.from({ length: INPUT.bigLength }, (_, i) => (i * 7) & 255));

// ---------------------------------------------------------------- fixed randomness for the code under test

const nodeCrypto = createRequire(import.meta.url)('node:crypto') as Record<string, unknown>;

/** Runs `fn` while node:crypto's X25519 key generation and randomBytes answer from the given queues (all must be used). */
function fixed<T>(x25519Seeds: Buffer[], randoms: Buffer[], fn: () => T): T {
  const generate = nodeCrypto.generateKeyPairSync as (type: string, options?: unknown) => unknown;
  const random = nodeCrypto.randomBytes as (n: number) => Buffer;
  const xs = [...x25519Seeds];
  const rs = [...randoms];
  nodeCrypto.generateKeyPairSync = (type: string, options?: unknown) => {
    if (type !== 'x25519' || !xs.length) return generate(type, options);
    const privateKey = xPrivate(xs.shift()!);
    return { privateKey, publicKey: createPublicKey(privateKey) };
  };
  nodeCrypto.randomBytes = (n: number) => {
    const next = rs.shift();
    if (!next || next.length !== n) throw new Error(`vectors: randomBytes(${n}) without a queued value`);
    return Buffer.from(next);
  };
  syncBuiltinESMExports();
  try {
    const out = fn();
    if (xs.length || rs.length) throw new Error('vectors: a queued key or nonce was not used');
    return out;
  } finally {
    nodeCrypto.generateKeyPairSync = generate;
    nodeCrypto.randomBytes = random;
    syncBuiltinESMExports();
  }
}

const signerOf = (seed: Buffer, deviceId: string, app?: string) => {
  const priv = edPrivate(seed);
  return { deviceId, publicKey: rawPub(priv), sign: (d: Uint8Array) => keys.signEd25519(priv, d), ...(app ? { app } : {}) };
};

/** The frames a SecureChannel with `keys` writes for `messages` (counters from 0). */
function framesOf(sessionKeys: { send: Buffer; receive: Buffer }, messages: unknown[]): Array<{ hex: string; plain: string }> {
  const sent: Buffer[] = [];
  const socket = { send: (d: Buffer | string) => { sent.push(Buffer.from(d)); }, close() {}, onMessage() {}, onClose() {} };
  const channel = new chan.SecureChannel(socket, sessionKeys, 'x', Buffer.alloc(32));
  for (const message of messages) channel.send(message);
  return sent.map((frame, i) => ({ hex: hex(frame), plain: JSON.stringify(messages[i]) }));
}

/** The relay frames a tunnel writes for `data` (text sealed, binary as is). */
function tunnelFrames(cipher: seal.CounterCipher, data: string | Buffer): Buffer[] {
  const out: Buffer[] = [];
  const tunnel = new RelayTunnel(INPUT.tid, 'peer', { send: (frame) => { out.push(Buffer.from(frame)); }, close() {} }, cipher);
  tunnel.send(data);
  return out;
}

// ---------------------------------------------------------------- the vectors

export function linkVectors(): Record<string, unknown> {
  const phone = signerOf(INPUT.phoneSeed, INPUT.phoneId);
  const pc = signerOf(INPUT.pcSeed, INPUT.pcId, INPUT.app);
  const pcAsClient = signerOf(INPUT.pcSeed, INPUT.pcId, INPUT.app);

  // ---- the peer handshake and the channel's frames (devices/handshake.ts, devices/channel.ts)
  const hello = fixed([INPUT.phoneEph], [INPUT.nonce], () => hs.clientHello(phone));
  const helloWithApp = fixed([INPUT.phoneEph], [INPUT.nonce], () => hs.clientHello(pcAsClient));
  const server = fixed([INPUT.pcEph], [], () => hs.serverWelcome(pc, hello.message));
  const finished = hs.clientFinish(phone, hello.state, server.message);
  const serverKeys = server.verifyAuth(finished.message);
  if (!serverKeys || !serverKeys.send.equals(finished.keys.receive)) throw new Error('vectors: the handshake does not agree with itself');
  const transcript = sha(Buffer.concat([Buffer.from('wf-peer-v1'), phone.publicKey, hello.state.ephPub, INPUT.nonce, pc.publicKey, rawPub(xPrivate(INPUT.pcEph))]));

  // ---- the relay seal (rendezvous/seal.ts) and its texts
  const box = fixed([INPUT.box], [], () => seal.newBox());
  const pairOpener = fixed([INPUT.opener], [], () => seal.toBox(box.pub, seal.PAIR_INFO));
  const pairOwner = seal.fromSender(box, pairOpener.e, seal.PAIR_INFO)!;
  const tunnelOpener = fixed([INPUT.opener], [], () => seal.toBox(box.pub, seal.TUNNEL_INFO));
  const tunnelOwner = seal.fromSender(box, tunnelOpener.e, seal.TUNNEL_INFO)!;
  const keysOf = (c: seal.CounterCipher) => c as unknown as { sendKey: Buffer; receiveKey: Buffer };
  const request = { op: 'pair', body: { kind: 'remote1', v: 1 } };
  const reply = { ok: true, status: 'pending' };
  const sign = (seed: Buffer, text: string) => keys.b64url(keys.signEd25519(edPrivate(seed), Buffer.from(text, 'utf8')));
  const welcomeText = JSON.stringify(server.message);

  // ---- tunnel frames (rendezvous/tunnel.ts): the phone's hello sealed to the PC, the PC's welcome, a long binary message
  const helloFrames = tunnelFrames(tunnelOpener.cipher, JSON.stringify(hello.message));
  const welcomeOwner = seal.fromSender(box, tunnelOpener.e, seal.TUNNEL_INFO)!;
  const welcomeFrames = tunnelFrames(welcomeOwner, welcomeText);
  const bigFrames = tunnelFrames(welcomeOwner, bigPayload());

  // ---- the connect request (remote/sas.ts, devices/pair-proof.ts)
  const [ephA, ephB, na, nb] = [fill(32, 1), fill(32, 2), fill(16, 3), fill(16, 4)];
  const commit = sas.commitment(ephA, ephB, na);
  const t = sas.transcript({ a: INPUT.sasA as never, b: INPUT.sasB as never, ephA, ephB, commit, role: 'phone' });
  const sessionBPub = rawPub(xPrivate(INPUT.sessionB));

  return {
    about: 'Link wire v1 as the desktop code makes it (generated by apps/desktop/test/link-vectors/make.ts; do not edit by hand). Keys and seeds hex, keys on the wire base64url as sent.',
    sas: {
      a: INPUT.sasA, b: INPUT.sasB, ephA: hex(ephA), ephB: hex(ephB), na: hex(na), nb: hex(nb), role: 'phone', macKey: hex(fill(32, 5)),
      stableA: stable(INPUT.sasA),
      commit,
      transcript: hex(t),
      code: sas.matchCode(t, na, nb),
      macAccept: mac(fill(32, 5), 'remote-accept', INPUT.sasA, keys.b64url(t)),
      macWait: mac(fill(32, 5), 'remote-wait', 'sess'),
      signedBPrefix: hex(sas.signedBytes('B', t)).slice(0, 40),
      signedA: hex(sas.signedBytes('A', t)),
      sigA: keys.b64url(keys.signEd25519(edPrivate(INPUT.pcSeed), sas.signedBytes('A', t))),
      sigB: keys.b64url(keys.signEd25519(edPrivate(INPUT.phoneSeed), sas.signedBytes('B', t))),
      sessionPrivate: hex(INPUT.sessionA),
      sessionPeerPublic: hex(sessionBPub),
      sessionKey: hex(sas.sessionKey(xPrivate(INPUT.sessionA), sessionBPub, t)),
    },
    handshake: {
      phoneSeed: hex(INPUT.phoneSeed), pcSeed: hex(INPUT.pcSeed),
      phonePublic: hex(phone.publicKey), pcPublic: hex(pc.publicKey),
      phoneDeviceId: INPUT.phoneId, pcDeviceId: INPUT.pcId, pcApp: INPUT.app,
      ephPrivate: hex(INPUT.phoneEph), pcEphPrivate: hex(INPUT.pcEph), nonce: hex(INPUT.nonce),
      hello: JSON.stringify(hello.message), helloWithApp: JSON.stringify(helloWithApp.message),
      welcome: welcomeText, auth: JSON.stringify(finished.message),
      transcript,
      clientToServerKey: hex(finished.keys.send), serverToClientKey: hex(finished.keys.receive),
      fromPc: framesOf(serverKeys, INPUT.fromPc),
      fromPhone: framesOf(finished.keys, INPUT.fromPhone),
    },
    seal: {
      boxPrivate: hex(INPUT.box), boxPublic: box.pub, openerPrivate: hex(INPUT.opener), openerPublic: pairOpener.e,
      info: seal.PAIR_INFO,
      toOwnerKey: hex(keysOf(pairOwner).receiveKey), toOpenerKey: hex(keysOf(pairOwner).sendKey),
      requestPlain: JSON.stringify(request), requestSealed: seal.sealJson(pairOpener.cipher, request),
      replyPlain: JSON.stringify(reply), replySealed: seal.sealJson(pairOwner, reply),
      tunnelText: seal.tunnelText(tunnelOpener.e, box.pub), helloText: seal.helloText('CHALLENGE'), boxText: seal.boxText(box.pub),
      helloSig: sign(INPUT.phoneSeed, seal.helloText('CHALLENGE')),
      boxSig: sign(INPUT.pcSeed, seal.boxText(box.pub)),
      tunnelSig: sign(INPUT.phoneSeed, seal.tunnelText(tunnelOpener.e, box.pub)),
    },
    tunnel: {
      info: seal.TUNNEL_INFO, tid: INPUT.tid,
      toOwnerKey: hex(keysOf(tunnelOwner).receiveKey), toOpenerKey: hex(keysOf(tunnelOwner).sendKey),
      textFromPcPlain: welcomeText,
      textFromPcSealed0: hex(welcomeFrames.length === 1 ? welcomeFrames[0].subarray(5) : Buffer.alloc(0)),
      textFromPhonePlain: JSON.stringify(hello.message),
      fromPhoneFrames: helloFrames.map(hex),
      fromPcFrames: welcomeFrames.map(hex),
      bigLength: INPUT.bigLength,
      bigFrames: bigFrames.map((frame) => ({ head: hex(frame.subarray(0, 5)), length: frame.length, sha256: sha(frame) })),
    },
    ids: {
      zero: remoteIdOf('0'.repeat(64)),
      other: remoteIdOf('81f39bf2061bf1c90aa791641ecf949f794ec5eae41a1185ab04e58ca2e6e9a5'),
      phone: remoteIdOf(keys.fingerprintOf(phone.publicKey)),
      phoneFingerprint: keys.fingerprintOf(phone.publicKey),
    },
  };
}

/** The JSON text of the vectors file (2-space indent, trailing newline). */
export const vectorsText = (vectors: Record<string, unknown>): string => `${JSON.stringify(vectors, null, 2)}\n`;

function swiftSource(json: string): string {
  const literal = json.trimEnd().replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n');
  return '// Generated by apps/desktop/test/link-vectors/make.ts from the desktop\'s link code (the same JSON as\n'
    + `// apps/desktop/test/link-vectors/link-v1.json). Do not edit by hand. sha256 of the JSON: ${sha(Buffer.from(json))}\n`
    + 'import Foundation\n\nenum DesktopVectors {\n    static let json = "' + literal + '"\n}\n';
}

if (import.meta.main) {
  const json = vectorsText(linkVectors());
  writeFileSync(VECTORS_FILE, json);
  writeFileSync(SWIFT_FILE, swiftSource(json));
  console.log(`wrote ${VECTORS_FILE} and ${SWIFT_FILE}`);
}
