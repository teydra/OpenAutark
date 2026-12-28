// The peer handshake of every link – PC ↔ PC, phone ↔ PC, over a socket, a meeting-server tunnel or a data channel
// (identity-sync P3, 30.11.2026: was runtime/devices/
// handshake.ts): ephemeral X25519 key agreement, authenticated by the long-term Ed25519 device
// keys (both sides sign the transcript), then HKDF into one AES-256 key per direction – mutual authentication and forward
// secrecy over any wire. Hello and welcome carry the link protocol `p` (LINK_PROTOCOL; none sent = 1) and the app
// version `app` (identity-sync P2); a side from before ignores both. The bytes: test/link-vectors/link-v1.json.
//
//   C → S  hello   { t, v, p, app?, id, pub, eph, n }
//   S → C  welcome { t, p, app?, id, pub, eph, sig = Ed25519_S("server" ‖ H) }
//   C → S  auth    { t, sig = Ed25519_C("client" ‖ H) }
//   H = SHA256("wf-peer-v1" ‖ pubC ‖ ephC ‖ n ‖ pubS ‖ ephS)
//   c2s ‖ s2c = HKDF-SHA256(X25519(eph, eph'), salt = H, info = "wf-peer-v1 keys", 64)
//
// Owns: message shapes, the transcript and the key derivation. Never: wires, timers or trust decisions (dial.ts runs it).

import { LINK_PROTOCOL } from '../api/protocol.ts';
import { b64url, concat, fromB64url, utf8, type Bytes } from '../bytes.ts';
import { FRESH, hkdf, sha256, verify, x25519, type Ephemeral, type Fresh } from './crypto.ts';

export { LINK_PROTOCOL };
export const PEER_PROTOCOL = 1;

/**
 * identity-sync P5 (30.11.2026): `rows` – the dialing device's own list rows, each signed by another device of the company
 * (shared/company/proofs.ts), so a device that has not heard of it yet can take it (runtime/company/trust.ts). Not part of
 * the transcript: a row names the key that then signs the transcript. A side from before ignores it; none sent: no field.
 * `removed` (28.12.2026): signed removals of devices, for a side that does not let this one in (runtime/company/state.ts hello).
 */
export interface HelloMessage { t: 'hello'; v: number; p?: number; app?: string; id: string; pub: string; eph: string; n: string; rows?: unknown[]; removed?: unknown[] }
export interface WelcomeMessage { t: 'welcome'; p?: number; app?: string; id: string; pub: string; eph: string; sig: string }
export interface AuthMessage { t: 'auth'; sig: string }
/** What the other side said of itself: its link protocol (1 when it sent none) and its app version (when it sent one). */
export interface PeerVersion { p: number; app?: string }
/** One AES-256 key per direction (raw). */
export interface SessionKeys { send: Bytes; receive: Bytes }

/** A device's side of the handshake: its id, raw Ed25519 public key and signature (the runtime's KeyObject signs at once). */
export interface Signer {
  deviceId: string;
  publicKey: Uint8Array;
  sign(data: Uint8Array): Uint8Array | Promise<Uint8Array>;
  /** This side's app version, sent as `app` (absent: none sent). */
  app?: string;
  /** P5: this device's signed list rows for the hello (at most MAX_HELLO_ROWS go; absent or empty: none sent). */
  rows?: readonly unknown[];
  /** Signed removals for the hello (at most MAX_HELLO_REMOVED go, and only as many as fit; absent or empty: none sent). */
  removed?: readonly unknown[];
}

/** Rows a hello carries at most (a hello is one text frame of at most 4 KiB). */
export const MAX_HELLO_ROWS = 3;
/** Removals a hello carries at most. */
export const MAX_HELLO_REMOVED = 3;
/** What a hello may take of its frame, with some room left. */
const HELLO_BYTES = 4000;

const APP_VERSION = /^v?\d{1,4}\.\d{1,4}\.\d{1,6}[0-9A-Za-z.+-]{0,40}$/;
/** The `p` and `app` of a hello or welcome (anything else in them is not read). */
export function peerVersionOf(message: { p?: unknown; app?: unknown } | undefined): PeerVersion {
  const p = Number.isInteger(message?.p) && (message!.p as number) > 0 && (message!.p as number) < 1_000 ? message!.p as number : 1;
  return { p, ...(typeof message?.app === 'string' && APP_VERSION.test(message.app) ? { app: message.app } : {}) };
}
const own = (self: Signer) => ({ p: LINK_PROTOCOL, ...(self.app && APP_VERSION.test(self.app) ? { app: self.app } : {}) });

const transcript = (pubC: Uint8Array, ephC: Uint8Array, n: Uint8Array, pubS: Uint8Array, ephS: Uint8Array): Promise<Bytes> =>
  sha256(concat(utf8('wf-peer-v1'), pubC, ephC, n, pubS, ephS));

async function derive(mine: Ephemeral, peerEph: Uint8Array, hash: Uint8Array): Promise<{ c2s: Bytes; s2c: Bytes }> {
  const okm = await hkdf(await x25519(mine.privateKey, peerEph), hash, 'wf-peer-v1 keys', 64);
  return { c2s: okm.slice(0, 32), s2c: okm.slice(32, 64) };
}

function bytesOf(value: unknown, field: string, length: number): Bytes {
  if (typeof value !== 'string' || value.length > 100) throw new Error(`Handshake: missing ${field}`);
  let out: Bytes;
  try { out = fromB64url(value); } catch { throw new Error(`Handshake: invalid ${field}`); }
  if (out.length !== length) throw new Error(`Handshake: invalid ${field}`);
  return out;
}

const signed = async (self: Signer, label: string, hash: Uint8Array): Promise<string> => b64url(await self.sign(concat(utf8(label), hash)));

export interface ClientState { eph: Ephemeral; nonce: Bytes }

/** Client side, step 1. */
export async function clientHello(self: Signer, fresh: Fresh = FRESH): Promise<{ message: HelloMessage; state: ClientState }> {
  const eph = await fresh.x25519();
  const nonce = fresh.bytes(16);
  const rows = self.rows?.slice(0, MAX_HELLO_ROWS) ?? [];
  const message: HelloMessage = { t: 'hello', v: PEER_PROTOCOL, ...own(self), id: self.deviceId, pub: b64url(self.publicKey), eph: b64url(eph.pub), n: b64url(nonce), ...(rows.length ? { rows: [...rows] } : {}) };
  // the rows let it in, so they come first: a frame that is too long is no hello at all
  for (let removed = [...(self.removed ?? [])].slice(0, MAX_HELLO_REMOVED); removed.length; removed = removed.slice(0, -1)) {
    const more = { ...message, removed };
    if (utf8(JSON.stringify(more)).length <= HELLO_BYTES) return { message: more, state: { eph, nonce } };
  }
  return { message, state: { eph, nonce } };
}

/** Server side: answers a hello. `peerPub` comes back so the caller can check trust before it sends the welcome. */
export async function serverWelcome(self: Signer, hello: HelloMessage, fresh: Fresh = FRESH): Promise<{
  message: WelcomeMessage;
  peerPub: Bytes;
  peerId: string;
  peer: PeerVersion;
  /** P5: the rows the hello carried (unchecked – runtime/company/trust.ts checks them). */
  rows: unknown[];
  /** The removals the hello showed (unchecked). */
  removed: unknown[];
  verifyAuth(auth: AuthMessage): Promise<SessionKeys | undefined>;
}> {
  if (hello?.t !== 'hello' || hello.v !== PEER_PROTOCOL || typeof hello.id !== 'string') throw new Error('Handshake: bad hello');
  const pubC = bytesOf(hello.pub, 'pub', 32);
  const ephC = bytesOf(hello.eph, 'eph', 32);
  const nonce = bytesOf(hello.n, 'nonce', 16);
  const eph = await fresh.x25519();
  const hash = await transcript(pubC, ephC, nonce, self.publicKey, eph.pub);
  const keys = await derive(eph, ephC, hash);
  return {
    message: { t: 'welcome', ...own(self), id: self.deviceId, pub: b64url(self.publicKey), eph: b64url(eph.pub), sig: await signed(self, 'server', hash) },
    peerPub: pubC,
    peerId: hello.id,
    peer: peerVersionOf(hello),
    rows: Array.isArray(hello.rows) ? hello.rows.slice(0, MAX_HELLO_ROWS) : [],
    removed: Array.isArray(hello.removed) ? hello.removed.slice(0, MAX_HELLO_REMOVED) : [],
    async verifyAuth(auth) {
      if (auth?.t !== 'auth' || typeof auth.sig !== 'string' || auth.sig.length > 200) return undefined;
      let sig: Bytes;
      try { sig = fromB64url(auth.sig); } catch { return undefined; }
      return (await verify(pubC, concat(utf8('client'), hash), sig)) ? { send: keys.s2c, receive: keys.c2s } : undefined;
    },
  };
}

/** Client side, step 2: checks the server's signature and gives the auth message and the keys. */
export async function clientFinish(self: Signer, state: ClientState, welcome: WelcomeMessage): Promise<{
  message: AuthMessage; keys: SessionKeys; peerPub: Bytes; peerId: string; peer: PeerVersion;
}> {
  if (welcome?.t !== 'welcome' || typeof welcome.id !== 'string') throw new Error('Handshake: bad welcome');
  const pubS = bytesOf(welcome.pub, 'pub', 32);
  const ephS = bytesOf(welcome.eph, 'eph', 32);
  const sig = bytesOf(welcome.sig, 'sig', 64);
  const hash = await transcript(self.publicKey, state.eph.pub, state.nonce, pubS, ephS);
  if (!(await verify(pubS, concat(utf8('server'), hash), sig))) throw new Error('Handshake: the other device\'s signature is not valid');
  const keys = await derive(state.eph, ephS, hash);
  return { message: { t: 'auth', sig: await signed(self, 'client', hash) }, keys: { send: keys.c2s, receive: keys.s2c }, peerPub: pubS, peerId: welcome.id, peer: peerVersionOf(welcome) };
}
