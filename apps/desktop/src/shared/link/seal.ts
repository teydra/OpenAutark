// End-to-end sealing for what passes the meeting server (identity-sync P3, 30.11.2026: one implementation for the runtime
// and its wake helper, was runtime/devices/rendezvous/seal.ts). Every device
// publishes a per-session X25519 "box" key there, signed with its Ed25519 device key. A sender derives two AES-256-GCM
// keys from a fresh ephemeral key `e` and the receiver's box (HKDF-SHA256, salt = e ‖ box, info = PAIR_INFO or
// TUNNEL_INFO): one per direction, the nonces are message counters. Used for pairing messages to a device known only by
// an ID and for the text (handshake) frames of a relay tunnel – the relay sees ciphertext only; the channel's own
// encryption protects everything after. A tunnel's `e` is signed by the opener's device key (tunnelText), so an active
// relay cannot stand in for a pinned device. The bytes: test/link-vectors/link-v1.json. Joining (My ID) starts from the same
// two keys and goes on from there: talk-seal.ts.
// Owns: box keys, which sender keys a box has taken, the texts a device signs for the meeting server, the key derivation and the counter cipher. Never:
// sockets, storage, or trusting a box key whose signature does not match the pinned or registered key.

import { b64url, fromB64url, fromUtf8, utf8, type Bytes } from '../bytes.ts';
import { aesKey, FRESH, hkdf, open, seal, verify, x25519, type Fresh, type Key } from './crypto.ts';

export const PAIR_INFO = 'wf-relay-pair-v1';
export const TUNNEL_INFO = 'wf-relay-tunnel-v1';

/** What the relay protocol has a device sign (services/remote-relay/src/protocol.ts). */
export const helloText = (challenge: string): string => `wf-relay-v1|hello|${challenge}`;
export const boxText = (box: string): string => `wf-relay-v1|box|${box}`;
/** What the opener of a tunnel signs with its device key: its ephemeral key `e` for the receiver's box. */
export const tunnelText = (e: string, box: string): string => `wf-relay-v1|tunnel|${e}|${box}`;

/** A per-session box key pair (memory only); `pub` base64url. */
export interface Box { privateKey: Key; pub: string }

export async function newBox(fresh: Fresh = FRESH): Promise<Box> {
  const pair = await fresh.x25519();
  return { privateKey: pair.privateKey, pub: b64url(pair.pub) };
}

/** True when `boxSig` is the device key `pub` (raw or base64url) signing `box`. */
export async function boxSigned(pub: string | Uint8Array, box: unknown, boxSig: unknown): Promise<boolean> {
  if (typeof box !== 'string' || typeof boxSig !== 'string' || box.length > 64 || boxSig.length > 128) return false;
  try {
    const raw = typeof pub === 'string' ? fromB64url(pub) : pub;
    return fromB64url(box).length === 32 && (await verify(raw, utf8(boxText(box)), fromB64url(boxSig)));
  } catch {
    return false;
  }
}

/** What the words of one exchange are sealed and opened with. */
export interface Cipher { seal(plain: Uint8Array): Promise<Bytes>; open(frame: Uint8Array): Promise<Bytes | undefined> }

/**
 * AES-256-GCM with implicit counters, one key per direction (frames arrive in order over one relay connection). Each
 * seal or open takes its counter when it is called; a frame that does not open answers undefined (the caller ends
 * what it was on: the counters no longer match). The key to receive with may still be on its way.
 */
export class CounterCipher implements Cipher {
  private readonly sendKey: Promise<Key>;
  private readonly receiveKey: Promise<Key>;
  private sent = 0n;
  private received = 0n;

  constructor(sendKey: Uint8Array, receiveKey: Uint8Array | Promise<Uint8Array>) {
    this.sendKey = aesKey(sendKey);
    this.receiveKey = receiveKey instanceof Promise ? receiveKey.then(aesKey) : aesKey(receiveKey);
    for (const key of [this.sendKey, this.receiveKey]) key.catch(() => undefined);
  }

  seal(plain: Uint8Array): Promise<Bytes> {
    const counter = this.sent++;
    return this.sendKey.then((key) => seal(key, counter, plain));
  }

  /** The plain bytes, or undefined (tampered, replayed or out of order). */
  open(frame: Uint8Array): Promise<Bytes | undefined> {
    if (frame.length < 16) return Promise.resolve(undefined);
    const counter = this.received++;
    return this.receiveKey.then((key) => open(key, counter, frame), () => undefined);
  }
}

/** One key per direction, 32 bytes each: towards the owner of the box and towards the one who made `e`. */
export interface BoxKeys { toOwner: Bytes; toOpener: Bytes }

async function derive(shared: Uint8Array, e: Uint8Array, box: Uint8Array, info: string): Promise<BoxKeys> {
  const salt = new Uint8Array(e.length + box.length);
  salt.set(e);
  salt.set(box, e.length);
  const okm = await hkdf(shared, salt, info, 64);
  return { toOwner: okm.slice(0, 32), toOpener: okm.slice(32, 64) };
}

/** Sender side: a fresh ephemeral key `e` (sent along) and the keys with the owner of `box` (base64url). */
export async function keysToBox(box: string, info: string, fresh: Fresh): Promise<BoxKeys & { e: string }> {
  const boxRaw = fromB64url(box);
  const eph = await fresh.x25519();
  return { e: b64url(eph.pub), ...(await derive(await x25519(eph.privateKey, boxRaw), eph.pub, boxRaw, info)) };
}

/** Owner side: the keys with a sender by its ephemeral key `e`, or undefined when `e` is malformed. */
export async function keysFromSender(mine: Box, e: unknown, info: string): Promise<BoxKeys | undefined> {
  if (typeof e !== 'string' || e.length > 64) return undefined;
  try {
    const eRaw = fromB64url(e);
    if (eRaw.length !== 32) return undefined;
    return await derive(await x25519(mine.privateKey, eRaw), eRaw, fromB64url(mine.pub), info);
  } catch {
    return undefined;
  }
}

/** Sender side: `e` and the cipher towards the owner of `box`. */
export async function toBox(box: string, info: string, fresh: Fresh = FRESH): Promise<{ e: string; cipher: CounterCipher }> {
  const { e, toOwner, toOpener } = await keysToBox(box, info, fresh);
  return { e, cipher: new CounterCipher(toOwner, toOpener) };
}

/** Owner side: the cipher for a sender's `e`, or undefined when `e` is malformed. */
export async function fromSender(mine: Box, e: unknown, info: string): Promise<CounterCipher | undefined> {
  const keys = await keysFromSender(mine, e, info);
  return keys && new CounterCipher(keys.toOpener, keys.toOwner);
}

/** Sender keys one box takes before its owner makes a new box (about 2 MB). */
const MAX_TAKEN = 20_000;

/**
 * The senders' ephemeral keys a box has taken: each counts once, because a second cipher from the same key would use its
 * counters again. Lives and ends with its box; nothing is forgotten before that.
 */
export class TakenKeys {
  private readonly keys = new Set<string>();
  private readonly max: number;

  constructor(max = MAX_TAKEN) { this.max = max; }

  /** Takes `e` (one that fromSender accepted; every spelling of a key is the same key). 'full': not taken, the box needs a successor. */
  take(e: string): 'first' | 'again' | 'full' {
    const key = b64url(fromB64url(e));
    if (this.keys.has(key)) return 'again';
    if (this.keys.size >= this.max) return 'full';
    this.keys.add(key);
    return 'first';
  }
}

/** JSON ↔ sealed base64url with one cipher (one message each way for pairing). */
export const sealJson = async (cipher: Cipher, value: unknown): Promise<string> => b64url(await cipher.seal(utf8(JSON.stringify(value))));

export async function openJson(cipher: Cipher, sealed: unknown): Promise<unknown> {
  if (typeof sealed !== 'string' || sealed.length > 22_000) return undefined;
  let frame: Bytes;
  try { frame = fromB64url(sealed); } catch { return undefined; }
  const plain = await cipher.open(frame);
  if (!plain) return undefined;
  try { return JSON.parse(fromUtf8(plain)); } catch { return undefined; }
}
