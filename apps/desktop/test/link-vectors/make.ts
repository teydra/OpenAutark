// The link wire's test vectors (identity-sync P3, 30.11.2026): fixed keys and nonces in, the exact bytes out – the hello,
// welcome and auth of the peer handshake, channel frames both ways, the relay seal (pairing and tunnel keys, sealed
// messages, what a device signs for the meeting server), tunnel frames (text sealed, a long binary message in chunks),
// the connect request's SAS values and the Remote IDs. The file was first written from the desktop code before the link
// core (node:crypto, 2a8b9dfe); linkVectors() now runs the link core (shared/link) with the same inputs – its ephemeral
// keys and nonces come from fixed seeds through the core's `Fresh` – and must give the same bytes.
// `node test/link-vectors/make.ts` writes link-v1.json (read by test/unit/link/vectors.test.ts and
// apps/android/test/relay/LinkVectorsTest.java) and apps/ios/Tests/CoreTests/DesktopVectors.swift (the same JSON for the
// Swift tests; the Swift port is not built here).
// Owns: the vector inputs and how they are run. Never: changes the code it runs.

import { createHash, createPrivateKey, createPublicKey, type KeyObject } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { clientFinish, clientHello, serverWelcome, type SessionKeys } from '../../src/shared/link/handshake.ts';
import { SecureChannel, type Wire } from '../../src/shared/link/channel.ts';
import * as seal from '../../src/shared/link/seal.ts';
import { Tunnel } from '../../src/shared/link/tunnel.ts';
import * as sas from '../../src/shared/link/sas.ts';
import { hkdf, x25519, x25519FromSeed, type Fresh } from '../../src/shared/link/crypto.ts';
import * as keys from '../../src/runtime/devices/keys.ts';
import { remoteIdOf } from '../../src/runtime/remote/id.ts';
import { stable } from '../../src/shared/text/stable-json.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
export const VECTORS_FILE = path.join(here, 'link-v1.json');
const SWIFT_FILE = path.resolve(here, '../../../ios/Tests/CoreTests/DesktopVectors.swift');

const fill = (n: number, v: number) => Buffer.alloc(n, v);
const hex = (b: Uint8Array) => Buffer.from(b).toString('hex');
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const ED_PKCS8 = Buffer.from('302e020100300506032b657004220420', 'hex');
const edPrivate = (seed: Buffer) => createPrivateKey({ key: Buffer.concat([ED_PKCS8, seed]), format: 'der', type: 'pkcs8' });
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

/** The core's ephemeral keys and nonces from fixed seeds, in the order it draws them (all must be used). */
export function fixed(x25519Seeds: Uint8Array[], nonces: Uint8Array[] = []): Fresh & { used(): boolean } {
  const xs = [...x25519Seeds];
  const ns = [...nonces];
  return {
    x25519: () => { const seed = xs.shift(); if (!seed) throw new Error('vectors: no seed queued'); return x25519FromSeed(seed); },
    bytes: (length) => { const next = ns.shift(); if (next?.length !== length) throw new Error(`vectors: no ${length}-byte nonce queued`); return new Uint8Array(next); },
    used: () => !xs.length && !ns.length,
  };
}

/**
 * The link protocol both sides of the vectors name. The vectors pin the wire, not the number: 3 is what the phone apps send
 * and read (apps/android PeerChannel.PROTOCOL, FrameVectorsTest; apps/ios), so a PC's own protocol rising (4 since A2A, Felix
 * #441 – shared/api/protocol.ts) changes no vector and no phone test. The PC's protocol itself: test/unit/devices/floor.test.ts.
 */
export const VECTOR_PROTOCOL = 3;

/** A runtime-style signer (node:crypto Ed25519 – deterministic, the same bytes as WebCrypto's and Android's). */
export const signerOf = (seed: Buffer, deviceId: string, app?: string) => {
  const priv = edPrivate(seed);
  return { deviceId, publicKey: rawPub(priv), sign: (d: Uint8Array) => keys.signEd25519(priv, d), protocol: VECTOR_PROTOCOL, ...(app ? { app } : {}) };
};

/** The frames a SecureChannel with `sessionKeys` writes for `messages` (counters from 0). */
export async function framesOf(sessionKeys: SessionKeys, messages: unknown[]): Promise<Array<{ hex: string; plain: string }>> {
  const sent: Uint8Array[] = [];
  const wire: Wire = { send: (d) => { sent.push(typeof d === 'string' ? Buffer.from(d) : d); }, close() {}, onMessage() {}, onClose() {} };
  const channel = new SecureChannel(wire, sessionKeys, { id: 'x', pub: new Uint8Array(32), version: { p: 2 } });
  for (const message of messages) await channel.send(message);
  return sent.map((frame, i) => ({ hex: hex(frame), plain: JSON.stringify(messages[i]) }));
}

/** The relay frames a tunnel writes for `data` (text sealed, binary as is). */
async function tunnelFrames(cipher: seal.CounterCipher, data: string | Buffer): Promise<Uint8Array[]> {
  const out: Uint8Array[] = [];
  const tunnel = new Tunnel(INPUT.tid, 'peer', { send: (frame) => { out.push(frame); }, close() {} }, cipher);
  tunnel.send(data);
  await (tunnel as unknown as { sending: Promise<void> }).sending;
  return out;
}

/** toOwner ‖ toOpener of a sealed message to `box` from the ephemeral seed `opener` (seal.ts's derivation, from its parts). */
async function boxKeys(opener: Uint8Array, box: string, info: string): Promise<{ toOwner: string; toOpener: string }> {
  const eph = await x25519FromSeed(opener);
  const boxRaw = Buffer.from(box, 'base64url');
  const okm = await hkdf(await x25519(eph.privateKey, boxRaw), Buffer.concat([eph.pub, boxRaw]), info, 64);
  return { toOwner: hex(okm.subarray(0, 32)), toOpener: hex(okm.subarray(32)) };
}

// ---------------------------------------------------------------- the vectors

export async function linkVectors(): Promise<Record<string, unknown>> {
  const phone = signerOf(INPUT.phoneSeed, INPUT.phoneId);
  const pc = signerOf(INPUT.pcSeed, INPUT.pcId, INPUT.app);
  const once = <T>(fresh: ReturnType<typeof fixed>, value: T): T => { if (!fresh.used()) throw new Error('vectors: a queued key or nonce was not used'); return value; };

  // ---- the peer handshake and the channel's frames (handshake.ts, channel.ts)
  const helloFresh = fixed([INPUT.phoneEph], [INPUT.nonce]);
  const hello = once(helloFresh, await clientHello(phone, helloFresh));
  const helloWithApp = await clientHello(pc, fixed([INPUT.phoneEph], [INPUT.nonce]));
  const server = await serverWelcome(pc, hello.message, fixed([INPUT.pcEph]));
  const finished = await clientFinish(phone, hello.state, server.message);
  const serverKeys = await server.verifyAuth(finished.message);
  if (!serverKeys || hex(serverKeys.send) !== hex(finished.keys.receive)) throw new Error('vectors: the handshake does not agree with itself');
  const pcEph = await x25519FromSeed(INPUT.pcEph);
  const transcript = sha(Buffer.concat([Buffer.from('wf-peer-v1'), phone.publicKey, hello.state.eph.pub, INPUT.nonce, pc.publicKey, pcEph.pub]));

  // ---- the relay seal (seal.ts) and its texts
  const box = await seal.newBox(fixed([INPUT.box]));
  const pairOpener = await seal.toBox(box.pub, seal.PAIR_INFO, fixed([INPUT.opener]));
  const pairOwner = (await seal.fromSender(box, pairOpener.e, seal.PAIR_INFO))!;
  const tunnelOpener = await seal.toBox(box.pub, seal.TUNNEL_INFO, fixed([INPUT.opener]));
  const pairKeys = await boxKeys(INPUT.opener, box.pub, seal.PAIR_INFO);
  const tunnelKeys = await boxKeys(INPUT.opener, box.pub, seal.TUNNEL_INFO);
  const request = { op: 'pair', body: { kind: 'remote1', v: 1 } };
  const reply = { ok: true, status: 'pending' };
  const sign = (seed: Buffer, text: string) => keys.b64url(keys.signEd25519(edPrivate(seed), Buffer.from(text, 'utf8')));
  const welcomeText = JSON.stringify(server.message);

  // ---- tunnel frames (tunnel.ts): the phone's hello sealed to the PC, the PC's welcome, a long binary message
  const helloFrames = await tunnelFrames(tunnelOpener.cipher, JSON.stringify(hello.message));
  const welcomeOwner = (await seal.fromSender(box, tunnelOpener.e, seal.TUNNEL_INFO))!;
  const welcomeFrames = await tunnelFrames(welcomeOwner, welcomeText);
  const bigFrames = await tunnelFrames(welcomeOwner, bigPayload());

  // ---- the connect request (sas.ts)
  const [ephA, ephB, na, nb] = [fill(32, 1), fill(32, 2), fill(16, 3), fill(16, 4)];
  const commit = await sas.commitment(ephA, ephB, na);
  const t = await sas.transcript(INPUT.sasA, INPUT.sasB, ephA, ephB, commit, 'phone');
  const sessionB = await x25519FromSeed(INPUT.sessionB);

  return {
    about: 'Link wire v1 as the desktop code makes it (generated by apps/desktop/test/link-vectors/make.ts; do not edit by hand). Keys and seeds hex, keys on the wire base64url as sent.',
    sas: {
      a: INPUT.sasA, b: INPUT.sasB, ephA: hex(ephA), ephB: hex(ephB), na: hex(na), nb: hex(nb), role: 'phone', macKey: hex(fill(32, 5)),
      stableA: stable(INPUT.sasA),
      commit,
      transcript: hex(t),
      code: await sas.matchCode(t, na, nb),
      macAccept: await sas.mac(fill(32, 5), 'remote-accept', INPUT.sasA, keys.b64url(t)),
      macWait: await sas.mac(fill(32, 5), 'remote-wait', 'sess'),
      signedBPrefix: hex(sas.signedBytes('B', t)).slice(0, 40),
      signedA: hex(sas.signedBytes('A', t)),
      sigA: keys.b64url(keys.signEd25519(edPrivate(INPUT.pcSeed), sas.signedBytes('A', t))),
      sigB: keys.b64url(keys.signEd25519(edPrivate(INPUT.phoneSeed), sas.signedBytes('B', t))),
      sessionPrivate: hex(INPUT.sessionA),
      sessionPeerPublic: hex(sessionB.pub),
      sessionKey: hex(await sas.sessionKey((await x25519FromSeed(INPUT.sessionA)).privateKey, sessionB.pub, t)),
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
      fromPc: await framesOf(serverKeys, INPUT.fromPc),
      fromPhone: await framesOf(finished.keys, INPUT.fromPhone),
    },
    seal: {
      boxPrivate: hex(INPUT.box), boxPublic: box.pub, openerPrivate: hex(INPUT.opener), openerPublic: pairOpener.e,
      info: seal.PAIR_INFO,
      toOwnerKey: pairKeys.toOwner, toOpenerKey: pairKeys.toOpener,
      requestPlain: JSON.stringify(request), requestSealed: await seal.sealJson(pairOpener.cipher, request),
      replyPlain: JSON.stringify(reply), replySealed: await seal.sealJson(pairOwner, reply),
      tunnelText: seal.tunnelText(tunnelOpener.e, box.pub), helloText: seal.helloText('CHALLENGE'), boxText: seal.boxText(box.pub),
      helloSig: sign(INPUT.phoneSeed, seal.helloText('CHALLENGE')),
      boxSig: sign(INPUT.pcSeed, seal.boxText(box.pub)),
      tunnelSig: sign(INPUT.phoneSeed, seal.tunnelText(tunnelOpener.e, box.pub)),
    },
    tunnel: {
      info: seal.TUNNEL_INFO, tid: INPUT.tid,
      toOwnerKey: tunnelKeys.toOwner, toOpenerKey: tunnelKeys.toOpener,
      textFromPcPlain: welcomeText,
      textFromPcSealed0: hex(welcomeFrames.length === 1 ? welcomeFrames[0].subarray(5) : new Uint8Array(0)),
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
  const json = vectorsText(await linkVectors());
  writeFileSync(VECTORS_FILE, json);
  writeFileSync(SWIFT_FILE, swiftSource(json));
  console.log(`wrote ${VECTORS_FILE} and ${SWIFT_FILE}`);
}
