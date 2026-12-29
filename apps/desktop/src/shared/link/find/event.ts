// One event as a public relay takes and gives it (Nostr NIP-01, 29.12.2026): kind 21059, which relays pass on and do not keep, one
// tag `p` with the topic, the sealed text as its content, and a key made for this one event, so no two events name the same sender.
// An event from outside is not checked for its signature: the seal of its content says who may have written it, the relay's word
// says nothing.
// Owns: the form of an event and of its frames, the numbers a device knows as its own. Never: what is sealed inside, sockets, topics or time.

import { schnorr } from '@noble/curves/secp256k1.js';
import { hex, random, utf8, type Bytes } from '../../bytes.ts';
import { sha256 } from '../crypto.ts';

export const KIND = 21059;
/** Topics one filter may name; a listener with more puts further filters into the same request. */
const PER_FILTER = 100;
/** Characters of the longest frame that is looked at: an event with the largest content is below 9,000. */
export const MAX_FRAME = 16_384;

// The number `f` of a way: half by chance, half made from it with the device's own secret. Nobody else can tell, but the device
// itself knows every number it ever made, also after a restart, without keeping a list.
const markOf = (own: Bytes, chance: string): string => hex(schnorr.utils.taggedHash('autark/own-number/1', own, utf8(chance)).slice(0, 4));
export const ownNumber = (own: Bytes, chance: string = hex(random(4))): string => chance + markOf(own, chance);
export const isOwn = (own: Bytes, f: string): boolean => ownNumber(own, f.slice(0, 8)) === f;

export interface Event { id: string; frame: string }

/** A signed event, ready to send. `seconds`: its date, by the corrected clock. */
export async function writeEvent(topic: string, content: string, seconds: number): Promise<Event> {
  const secret = schnorr.utils.randomSecretKey();
  const pubkey = hex(schnorr.getPublicKey(secret));
  const tags = [['p', topic]];
  const id = await sha256(utf8(JSON.stringify([0, pubkey, seconds, KIND, tags, content])));
  const event = { id: hex(id), pubkey, created_at: seconds, kind: KIND, tags, content, sig: hex(schnorr.sign(id, secret)) };
  return { id: event.id, frame: JSON.stringify(['EVENT', event]) };
}

/** Content of an event from outside and every topic it names, or undefined: a stranger may put others before ours. */
export function readEvent(value: unknown): { topics: string[]; content: string } | undefined {
  const { kind, tags, content } = (value ?? {}) as { kind?: unknown; tags?: unknown; content?: unknown };
  if (kind !== KIND || typeof content !== 'string' || !Array.isArray(tags)) return undefined;
  return { topics: tags.flatMap((one: unknown) => (Array.isArray(one) && one[0] === 'p' && typeof one[1] === 'string' ? [one[1]] : [])), content };
}

/** The request that listens on these topics from now on; the same `id` again takes the place of the one before. */
export function listenFrame(id: string, topics: readonly string[]): string {
  const filters = [];
  for (let at = 0; at < topics.length; at += PER_FILTER) filters.push({ kinds: [KIND], '#p': topics.slice(at, at + PER_FILTER), limit: 0 });
  return JSON.stringify(['REQ', id, ...filters]);
}
