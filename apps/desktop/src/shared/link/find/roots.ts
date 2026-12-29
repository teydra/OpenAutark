// Where two devices meet on public relays (28.12.2026): every way to know each other - paired, a door, a typed number, a QR, a
// join code, a guest link, a running pairing - gives one root of 32 bytes that both sides know. From it come the topic of
// the hour, the key that seals, and the order in which both walk the same relays. The relay sees random text on a random topic.
//   listener's place: `place`, the bytes the relay order is worked out from (its fingerprint, the root, or a link's host bytes)
// The find key is the X25519 form of the Ed25519 device key every signed list already holds, so two devices that never met
// know their root as soon as they have each other's entry.
// A sealed message: base64 of iv (12) | AES-256-GCM of (length, 4 bytes big-endian | JSON | zeros up to one of SIZES) and its tag.
// Bytes: test/link-vectors/find-v1.json.
// Owns: these roots and what is worked out from them. Never: what a message says (messages.ts), relays, sockets or time.

import { b64std, concat, fromB64std, hex, own, readU32, utf8, writeU32, type Bytes } from '../../bytes.ts';
import { numberIn, P, power } from '../../person/main-group.ts';
import { aesKey, hkdf, hmac, openWith, sealWith, sha256, sha512, x25519, x25519FromSeed, type Ephemeral, type Key } from '../crypto.ts';

/** A root and the bytes its relays are ordered by. */
export interface Meeting { root: Bytes; place: Bytes }

const NONE = new Uint8Array(0);
const HOUR = 3600;
const IV = 12;
const TAG = 16;
const HEAD = 4;
/** The plain sizes a message is filled up to, and the characters each of them gives. */
export const SIZES = [512, 1024, 2048, 4096, 6116] as const;
export const CHARS = SIZES.map((size) => Math.ceil((IV + size + TAG) / 3) * 4);
/** The longest JSON a message can hold, in bytes. */
export const MAX_JSON = SIZES[SIZES.length - 1]! - HEAD;

const derive = (ikm: Uint8Array, label: 'topic' | 'seal' | 'rank'): Promise<Bytes> => hkdf(ikm, NONE, `no-server/find/1/${label}`, 32);
const need = (bytes: Uint8Array, length: number, what: string): void => { if (bytes.length !== length) throw new Error(`${what}: ${length} bytes are needed`); };
const needDigits = (number: string): void => { if (!/^[0-9]{9}$/.test(number)) throw new Error('nine digits are needed'); };

// ------------------------------------------------------------------ the find key

/** The X25519 public key of an Ed25519 one: u = (1 + y) / (1 - y), y without the sign bit. */
export function findPub(devicePub: Uint8Array): Bytes {
  need(devicePub, 32, 'device key');
  const y = (numberIn(devicePub) & ((1n << 255n) - 1n)) % P;
  let u = (1n + y) * power(P + 1n - y, P - 2n) % P;
  const out = new Uint8Array(32);
  for (let i = 0; i < 32; i++, u >>= 8n) out[i] = Number(u & 255n);
  return out;
}

/** The find key of the device whose Ed25519 seed this is. Only the keeper of the device key calls it. */
export async function findKey(deviceSeed: Uint8Array): Promise<Ephemeral> {
  need(deviceSeed, 32, 'seed');
  return x25519FromSeed((await sha512(deviceSeed)).slice(0, 32));
}

// ------------------------------------------------------------------ the roots

const smallerFirst = (a: Bytes, b: Bytes): Bytes => (hex(a) < hex(b) ? concat(a, b) : concat(b, a));

/** The root of two devices: the keeper of `mine` gives it for the other's Ed25519 device key. An all-zero result throws. */
export async function pairRoot(mine: Key, myDevicePub: Uint8Array, theirDevicePub: Uint8Array): Promise<Bytes> {
  need(myDevicePub, 32, 'device key');
  const shared = await x25519(mine, findPub(theirDevicePub));
  return hkdf(shared, smallerFirst(await sha256(myDevicePub), await sha256(theirDevicePub)), 'wf-root-pair-v1', 32);
}

/** Where the listener with this device key stands with its pairs and its door: one inbox for all of them. */
export const inboxPlace = async (listenerPub: Uint8Array): Promise<Bytes> => { need(listenerPub, 32, 'device key'); return sha256(listenerPub); };

const itself = async (text: Uint8Array): Promise<Meeting> => { const root = await sha256(text); return { root, place: root }; };

/** The door of a device, for one it does not know yet. */
export async function doorRoot(listenerPub: Uint8Array): Promise<Meeting> {
  const place = await inboxPlace(listenerPub);
  return { root: await sha256(utf8(`wf-root-door-v1|${hex(place)}`)), place };
}
export async function numberRoot(number: string, whose: 'person' | 'company'): Promise<Meeting> {
  needDigits(number);
  return itself(utf8(`wf-root-${whose}-v1|${number}`));
}
/** `value`: the 16 bytes in the QR. */
export async function qrRoot(value: Uint8Array): Promise<Meeting> {
  need(value, 16, 'QR value');
  return itself(concat(utf8('wf-root-qr-v1|'), value));
}
/** `secret`: the last 43 characters of the AJ1 code. */
export async function codeRoot(secret: string): Promise<Meeting> {
  if (!/^[A-Za-z0-9_-]{43}$/.test(secret)) throw new Error('43 characters are needed');
  return itself(utf8(`wf-root-code-v1|${secret}`));
}
/** `text`: the 33 characters of a guest link; `host`: the 8 bytes in it (links.ts). */
export async function linkRoot(text: string, host: Uint8Array): Promise<Meeting> {
  need(host, 8, 'host bytes');
  if (!/^[1-9A-Za-z]{33}$/.test(text)) throw new Error('33 characters are needed');
  return { root: await hkdf(utf8(text), NONE, 'wf-root-link-v1', 32), place: own(host) };
}
/** The talk of one pairing, under the relays of the root it began on. `q`: the 16 bytes of the request. */
export async function talkRoot(mine: Key, theirs: Uint8Array, q: Uint8Array, began: Meeting): Promise<Meeting> {
  need(q, 16, 'q');
  return { root: await hkdf(await x25519(mine, theirs), q, 'wf-root-talk-v1', 32), place: began.place };
}

// ------------------------------------------------------------------ topic and order

export const hourOf = (seconds: number): number => Math.floor(seconds / HOUR);
/** The topic of an hour: 64 hex characters, the event's `p` tag. */
export const topic = async (root: Uint8Array, hour: number): Promise<string> => hex(await hmac(await derive(root, 'topic'), utf8(`t${hour}`)));
/** What a listener stands on: the last hour, this one and the next. */
export const topics = (root: Uint8Array, seconds: number): Promise<string[]> => Promise.all([-1, 0, 1].map((by) => topic(root, hourOf(seconds) + by)));

/** The value a relay is sorted by, 64 hex characters. `relay`: its host as it stands in the list. */
export const rankOf = async (rank: Uint8Array, relay: string): Promise<string> => hex(await hmac(rank, utf8(relay)));
/** All relays of the list in the order both sides walk them: the smallest value first. */
export async function relayOrder(place: Uint8Array, relays: readonly string[]): Promise<string[]> {
  const rank = await derive(place, 'rank');
  const ranked = await Promise.all(relays.map(async (relay) => ({ relay, value: await rankOf(rank, relay) })));
  return ranked.sort((a, b) => (a.value < b.value ? -1 : a.value > b.value ? 1 : 0)).map(({ relay }) => relay);
}
/** The three keys worked out from a root and its place; the vectors hold them, so a port sees at which step it goes wrong. */
export const keysOf = async ({ root, place }: Meeting): Promise<{ topic: Bytes; seal: Bytes; rank: Bytes }> =>
  ({ topic: await derive(root, 'topic'), seal: await derive(root, 'seal'), rank: await derive(place, 'rank') });

// ------------------------------------------------------------------ the seal

export const sealKey = async (root: Uint8Array): Promise<Key> => aesKey(await derive(root, 'seal'));

/** JSON bytes behind their length, filled up with zeros to the smallest of SIZES that holds them. */
export function pad(json: Uint8Array): Bytes {
  const size = SIZES.find((one) => HEAD + json.length <= one);
  if (size === undefined) throw new Error(`a message holds at most ${MAX_JSON} bytes`);
  const out = new Uint8Array(size);
  writeU32(out, json.length);
  out.set(json, HEAD);
  return out;
}

/** The content of an event: 720, 1,404, 2,768, 5,500 or 8,192 characters. `iv`: 12 fresh random bytes, never used twice. */
export async function sealMessage(key: Key, json: Uint8Array, iv: Uint8Array): Promise<string> {
  need(iv, IV, 'iv');
  return b64std(concat(iv, await sealWith(key, iv, pad(json))));
}

/** The JSON bytes in an event's content; undefined: another length or spelling, another key, or changed. What the filling holds is not looked at. */
export async function openMessage(key: Key, content: unknown): Promise<Bytes | undefined> {
  if (typeof content !== 'string') return undefined;
  const size = SIZES[CHARS.indexOf(content.length)];
  if (size === undefined || !/^[A-Za-z0-9+/]+={0,2}$/.test(content)) return undefined;
  const all = fromB64std(content);
  if (all.length !== IV + size + TAG || b64std(all) !== content) return undefined;
  const plain = await openWith(key, all.subarray(0, IV), all.subarray(IV));
  if (!plain) return undefined;
  const length = readU32(plain);
  return length <= size - HEAD ? plain.slice(HEAD, HEAD + length) : undefined;
}
