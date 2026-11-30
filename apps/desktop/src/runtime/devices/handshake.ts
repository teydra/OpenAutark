// Peer handshake for linked runtimes: ephemeral X25519 key agreement, authenticated by the
// long-term Ed25519 device keys (both sides sign the transcript), then HKDF into one AES-256
// key per direction. Gives mutual authentication and forward secrecy over any WebSocket
// (LAN, cable, Tailscale – defence in depth on top of WireGuard).
// identity-sync P2 (30.11.2026): hello and welcome carry the link's protocol number `p` (LINK_PROTOCOL; a side without
// it is protocol 1) and the app version `app`; what a side below the floor may do is the mesh's (devices/floor.ts).
// An old side ignores both fields, so the handshake itself works across the floor in both directions.
// Owns: message shapes, transcript and key derivation. Never: sockets or trust decisions.
//
//   C → S  hello   { v, p, app?, id, pub, eph, n }
//   S → C  welcome { p, app?, id, pub, eph, sig = Ed25519_S("server" ‖ H) }
//   C → S  auth    { sig = Ed25519_C("client" ‖ H) }
//   H = SHA256("wf-peer-v1" ‖ pubC ‖ ephC ‖ n ‖ pubS ‖ ephS)
//   c2s ‖ s2c = HKDF-SHA256(X25519(eph, eph'), salt = H, info = "wf-peer-v1 keys", 64)

import { hkdfSync, randomBytes, type KeyObject } from 'node:crypto';
import { LINK_PROTOCOL } from '../../shared/api/protocol.ts';
import { b64url, fromB64url, generateX25519, rawPublic, sha256, verifyEd25519, x25519Shared } from './keys.ts';

export const PEER_PROTOCOL = 1;
export { LINK_PROTOCOL };

export interface HelloMessage { t: 'hello'; v: number; p?: number; app?: string; id: string; pub: string; eph: string; n: string }
export interface WelcomeMessage { t: 'welcome'; p?: number; app?: string; id: string; pub: string; eph: string; sig: string }
export interface AuthMessage { t: 'auth'; sig: string }
/** What the other side said of itself: its link protocol (1 when it sent none) and its app version (when it sent one). */
export interface PeerVersion { p: number; app?: string }

const APP_VERSION = /^v?\d{1,4}\.\d{1,4}\.\d{1,6}[0-9A-Za-z.+-]{0,40}$/;
/** The `p` and `app` of a hello or welcome (anything else in them is not read). */
export function peerVersionOf(message: { p?: unknown; app?: unknown } | undefined): PeerVersion {
  const p = Number.isInteger(message?.p) && (message!.p as number) > 0 && (message!.p as number) < 1_000 ? message!.p as number : 1;
  return { p, ...(typeof message?.app === 'string' && APP_VERSION.test(message.app) ? { app: message.app } : {}) };
}
const own = (self: Signer) => ({ p: LINK_PROTOCOL, ...(self.app && APP_VERSION.test(self.app) ? { app: self.app } : {}) });

export interface SessionKeys {
  send: Buffer; // 32-byte AES key for my outgoing frames
  receive: Buffer;
}

export interface Signer {
  deviceId: string;
  publicKey: Buffer;
  sign(data: Uint8Array): Buffer;
  /** This side's app version, sent as `app` (absent: none sent). */
  app?: string;
}

function transcript(pubC: Buffer, ephC: Buffer, nonce: Buffer, pubS: Buffer, ephS: Buffer): Buffer {
  return sha256(Buffer.concat([Buffer.from('wf-peer-v1'), pubC, ephC, nonce, pubS, ephS]));
}

function derive(shared: Buffer, hash: Buffer): { c2s: Buffer; s2c: Buffer } {
  const okm = Buffer.from(hkdfSync('sha256', shared, hash, Buffer.from('wf-peer-v1 keys'), 64));
  return { c2s: okm.subarray(0, 32), s2c: okm.subarray(32, 64) };
}

function bytes32(value: unknown, field: string): Buffer {
  if (typeof value !== 'string') throw new Error(`Handshake: missing ${field}`);
  const out = fromB64url(value);
  if (out.length !== 32) throw new Error(`Handshake: invalid ${field}`);
  return out;
}

/** Client side, step 1. */
export function clientHello(self: Signer): { message: HelloMessage; state: { eph: KeyObject; ephPub: Buffer; nonce: Buffer } } {
  const pair = generateX25519();
  const ephPub = rawPublic(pair.publicKey);
  const nonce = randomBytes(16);
  return {
    message: { t: 'hello', v: PEER_PROTOCOL, ...own(self), id: self.deviceId, pub: b64url(self.publicKey), eph: b64url(ephPub), n: b64url(nonce) },
    state: { eph: pair.privateKey, ephPub, nonce },
  };
}

/** Server side: answers a hello. `peerPub` is returned so the caller can check trust. */
export function serverWelcome(self: Signer, hello: HelloMessage): {
  message: WelcomeMessage;
  peerPub: Buffer;
  peerId: string;
  peer: PeerVersion;
  verifyAuth(auth: AuthMessage): SessionKeys | undefined;
} {
  if (hello?.t !== 'hello' || hello.v !== PEER_PROTOCOL || typeof hello.id !== 'string') throw new Error('Handshake: bad hello');
  const pubC = bytes32(hello.pub, 'pub');
  const ephC = bytes32(hello.eph, 'eph');
  const nonce = fromB64url(String(hello.n ?? ''));
  if (nonce.length !== 16) throw new Error('Handshake: bad nonce');
  const pair = generateX25519();
  const ephS = rawPublic(pair.publicKey);
  const hash = transcript(pubC, ephC, nonce, self.publicKey, ephS);
  const sig = self.sign(Buffer.concat([Buffer.from('server'), hash]));
  const keys = derive(x25519Shared(pair.privateKey, ephC), hash);
  return {
    message: { t: 'welcome', ...own(self), id: self.deviceId, pub: b64url(self.publicKey), eph: b64url(ephS), sig: b64url(sig) },
    peerPub: pubC,
    peerId: hello.id,
    peer: peerVersionOf(hello),
    verifyAuth(auth) {
      if (auth?.t !== 'auth' || typeof auth.sig !== 'string') return undefined;
      const ok = verifyEd25519(pubC, Buffer.concat([Buffer.from('client'), hash]), fromB64url(auth.sig));
      return ok ? { send: keys.s2c, receive: keys.c2s } : undefined;
    },
  };
}

/** Client side, step 2: verifies the server and produces the auth message + keys. */
export function clientFinish(
  self: Signer,
  state: { eph: KeyObject; ephPub: Buffer; nonce: Buffer },
  welcome: WelcomeMessage,
): { message: AuthMessage; keys: SessionKeys; peerPub: Buffer; peerId: string; peer: PeerVersion } {
  if (welcome?.t !== 'welcome' || typeof welcome.id !== 'string') throw new Error('Handshake: bad welcome');
  const pubS = bytes32(welcome.pub, 'pub');
  const ephS = bytes32(welcome.eph, 'eph');
  const hash = transcript(self.publicKey, state.ephPub, state.nonce, pubS, ephS);
  if (!verifyEd25519(pubS, Buffer.concat([Buffer.from('server'), hash]), fromB64url(String(welcome.sig ?? '')))) {
    throw new Error('Handshake: server signature invalid');
  }
  const keys = derive(x25519Shared(state.eph, ephS), hash);
  const sig = self.sign(Buffer.concat([Buffer.from('client'), hash]));
  return { message: { t: 'auth', sig: b64url(sig) }, keys: { send: keys.c2s, receive: keys.s2c }, peerPub: pubS, peerId: welcome.id, peer: peerVersionOf(welcome) };
}
