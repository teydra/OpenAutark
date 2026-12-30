// The arithmetic of a pairing (28.12.2026), one for "my new device", "a friend", "join a company", the QR and the join code. It
// runs over public relays, under the root of the number, QR or code and then under the talk root of the two keys rk and ak.
//   asker -> taker  ask   { q, rk, kind, want }       taker -> asker  take { q, ak }
//   asker -> taker  point { y }                       taker -> asker  who  { y, proof, id, key, sig, chain }
//   asker -> taker  mine  { proof, key, sig, … }      taker -> asker  done { … }
// The secret (four digits, the QR's value or the code's last 16 bytes) goes into CPace (cpace.ts), so a wrong one is one guess and
// tells nothing more. Bound into it: what is wanted, where it began, both keys of the talk, and the taker's id and device key.
// Each check here answers with the first thing that is wrong; undefined: it holds.
// Bytes: test/link-vectors/proof-v2.json, a whole ceremony for each `want`.
// Owns: these bytes and the order of the checks. Never: messages, time, how many tries there are, which key was removed
// (the caller asks its list between `checkWho` and the proof), screens or storage.

import { b64url, hex, same, utf8, type Bytes } from '../../bytes.ts';
import { bindOf, certOk, companyIdMatches } from '../../company/index.ts';
import { addText, entryOk, isJoin, joinText, type Add, type Entry } from '../../person/entries.ts';
import { isKey, signedBy, type Verify } from '../../person/keys.ts';
import { joined, standingOf } from '../../person/list.ts';
import { longOf, personNumberOf } from '../../person/proof.ts';
import { confirmation, generator, lvCat, sessionKey, type Said } from '../cpace.ts';
import { fingerprint, hkdf, x25519, type Ephemeral } from '../crypto.ts';
import { readB64u, type DeviceKind, type FriendNote, type Want, type Word } from '../find/messages.ts';
import { isDigits } from './rules.ts';

/** What both sides know from `ask` and `take`. `place`: the nine digits, `qr` or `code`. */
export interface Talk { q: Bytes; rk: Bytes; ak: Bytes; kind: DeviceKind; want: Want; place: string }
/** The taker as it names itself in `who`: R or the company key, and its device key, both base64url. */
export interface Taker { id: string; key: string }
export interface Session { /** 64 bytes; `grant` is sealed under it. */ session: Bytes; askerProof: Bytes; takerProof: Bytes; /** The value of the `add` this pairing gives. */ join: string }
export type Who = Extract<Word, { w: 'who' }>;
export type Mine = Extract<Word, { w: 'mine' }>;
export type Done = Extract<Word, { w: 'done' }>;

const NONE = new Uint8Array(0);

/** The digits as they go into CPace; the other two secrets are bytes already. */
export function digitsSecret(digits: string): Bytes {
  if (!isDigits(digits)) throw new Error('not the digits of a request');
  return utf8(digits);
}
/** Bytes of the last 43 characters of a join code: 16 that name its maker (bindOf) and the 16 secret ones. */
export function codeParts(last43: string): { bind: Bytes; secret: Bytes } | undefined {
  const bytes = readB64u(last43, 32);
  return bytes && { bind: bytes.slice(0, 16), secret: bytes.slice(16) };
}

/** CPace's channel identifier: what this pairing is about. */
export function channelOf({ rk, ak, kind, want, place }: Talk): Bytes {
  if (rk.length !== 32 || ak.length !== 32 || !/^(?:[0-9]{9}|qr|code)$/.test(place)) throw new Error('not a talk');
  return lvCat(utf8('wf-proof-v2'), utf8(want), utf8(kind), utf8(place), rk, ak);
}
/** A side's point `y`. `scalar`: new for each take, never used again. */
export const pointOf = async (secret: Uint8Array, talk: Talk, scalar: Ephemeral): Promise<Bytes> =>
  x25519(scalar.privateKey, await generator(secret, channelOf(talk), talk.q));

/** What a side works out from its scalar and the other's point. A bad point throws, as a wrong proof does later. */
export async function concludeOf(talk: Talk, scalar: Ephemeral, askerY: Uint8Array, takerY: Uint8Array, mine: 'asker' | 'taker', taker: Taker): Promise<Session> {
  const [id, key] = [readB64u(taker.id, 32), readB64u(taker.key, 32)];
  if (!id || !key) throw new Error('bad key');
  const first: Said = { y: askerY, ad: NONE };
  const second: Said = { y: takerY, ad: lvCat(id, key) };
  const session = await sessionKey(scalar.privateKey, mine === 'asker' ? takerY : askerY, talk.q, first, second);
  return {
    session, askerProof: await confirmation(session, talk.q, first), takerProof: await confirmation(session, talk.q, second),
    join: b64url(await hkdf(session, NONE, 'wf-proof-v2 join', 16)),
  };
}
/** Whether `proof` of a message is this one, in constant time. */
export function proofHolds(expected: Uint8Array, proof: unknown): boolean {
  const given = readB64u(proof, 32);
  return given !== undefined && same(expected, given);
}

// ------------------------------------------------------------------ what is signed

/** What `sig` in `who` and `mine` signs; each value as it stands in the messages, `y` the signer's own. */
export const signedText = (word: 'who' | 'mine', q: string, rk: string, ak: string, y: string): string => `wf-${word}-v2|${q}|${rk}|${ak}|${y}`;
/** What device `by` signs: the person `me` is friends with the person `them`. */
export const friendText = (me: string, them: string, by: string): string => `wf-friend-v1|${me}|${them}|${by}`;
/** A note exactly for these two persons, signed by this device. */
export const noteHolds = (note: FriendNote | undefined, me: string, them: string, by: string, verify: Verify): boolean =>
  note !== undefined && isKey(them) && me !== them && note.me === me && note.them === them && note.by === by && signedBy(verify, by, friendText(me, them, by), note.signed);

/**
 * Whether `chain` leads from the person's root key `id` to the device key `key`: `open`, then each `add` signed by the device
 * before it. That a device on the way was removed later does not show here: only a list says that.
 */
export function personChainHolds(chain: readonly unknown[], id: string, key: string, verify: Verify): boolean {
  let last: string | undefined;
  for (const [i, value] of chain.entries()) {
    const entry = entryOk(value, verify);
    if (!entry || entry.root !== id || !(i === 0 ? entry.t === 'open' : entry.t === 'add' && entry.by === last)) return false;
    last = (entry as Exclude<Entry, { t: 'remove' | 'leave' }>).key;
  }
  return last !== undefined && last === key;
}
/** For a company the one certificate of `key`, signed by the company key `id`. */
export async function companyChainHolds(chain: readonly unknown[], id: string, key: string): Promise<boolean> {
  return chain.length === 1 && (await certOk(chain[0], key))?.company === id;
}

// ------------------------------------------------------------------ the checks, in their order

/** What the asker holds about the taker it looks for: the number it typed, the fingerprint in the QR, or the bind in the code. */
export type Sought = { number: string } | { fingerprint: Bytes } | { bind: Bytes };
export type Wrong = 'chain' | 'sig' | 'id' | 'proof' | 'joinSig' | 'dev' | 'list' | 'note' | 'grant';

async function isSought(sought: Sought, { id, key }: Taker, want: Want): Promise<boolean> {
  const keyBytes = readB64u(key, 32)!;
  if ('fingerprint' in sought) return await fingerprint(keyBytes) === hex(sought.fingerprint);
  if ('bind' in sought) return same(await bindOf(id, key), sought.bind);
  return want === 'company' ? companyIdMatches(id, sought.number) : await personNumberOf(await longOf(id)) === sought.number;
}

/** The asker, before it looks at the proof: chain, signature, whether it is the one sought. `ask`, `take`: as in the messages. */
export async function checkWho(who: Who, on: { q: string; rk: string; ak: string; want: Want; sought: Sought }, verify: Verify): Promise<Wrong | undefined> {
  const chain = on.want === 'company' ? await companyChainHolds(who.chain, who.id, who.key) : personChainHolds(who.chain, who.id, who.key, verify);
  if (!chain) return 'chain';
  if (!signedBy(verify, who.key, signedText('who', on.q, on.rk, on.ak, who.y), who.sig)) return 'sig';
  return await isSought(on.sought, who, on.want) ? undefined : 'id';
}

/** The taker: the proof first, then who it is that proved it. `y`: the asker's point, as in `point`. */
export function checkMine(mine: Mine, on: { q: string; rk: string; ak: string; want: Want; y: string; taker: Taker; session: Session }, verify: Verify): Wrong | undefined {
  if (!proofHolds(on.session.askerProof, mine.proof)) return 'proof';
  if (!signedBy(verify, mine.key, signedText('mine', on.q, on.rk, on.ak, on.y), mine.sig)) return 'sig';
  if (on.want === 'person') return mine.id && mine.chain && personChainHolds(mine.chain, mine.id, mine.key, verify) ? undefined : 'chain';
  if (!mine.dev || (on.want === 'company' && mine.dev.pub !== mine.key)) return 'dev';
  if (on.want === 'device' && !(mine.joinSig && signedBy(verify, mine.key, joinText(on.taker.id, on.taker.key, mine.key, on.session.join), mine.joinSig))) return 'joinSig';
  return undefined;
}

/** The entry that takes a new device in: `yes` is the taker's signature over addText, `sig` the asker's `joinSig`. */
export const addOf = (taker: Taker, key: string, join: string, yes: string, joinSig: string): Add => ({ t: 'add', root: taker.id, by: taker.key, key, join, yes, sig: joinSig });
export { addText, joinText };

/** Whether `list` is the taker's My ID with this new device in it, by exactly this pairing, and neither of the two is out. */
export function listHolds(list: readonly unknown[] | undefined, taker: Taker, me: string, join: string, verify: Verify): boolean {
  const entries = list?.map((value) => entryOk(value, verify));
  if (!entries?.length || !entries.every((entry) => entry !== undefined) || !isJoin(join)) return false;
  const [first, ...rest] = entries as Entry[];
  if (first!.t !== 'open' || first!.root !== taker.id) return false;
  const whole = joined([first!], rest);
  const own = whole.some((entry) => entry.t === 'add' && entry.by === taker.key && entry.key === me && entry.join === join);
  const standing = standingOf(whole);
  return whole.length === entries.length && own && !standing.finished && standing.in.has(me) && standing.in.has(taker.key);
}

/** The asker, before it stores anything. `me`: its device key; `myId`: its R when it wants a friend. A `grant` is only seen to be there: applyGrant opens and checks it. */
export function checkDone(done: Done, on: { want: Want; taker: Taker; me: string; myId?: string; join: string }, verify: Verify): Wrong | undefined {
  if (on.want === 'person') return on.myId && noteHolds(done.note, on.taker.id, on.myId, on.taker.key, verify) ? undefined : 'note';
  if (!done.dev) return 'dev';
  if (on.want === 'company') return done.grant ? undefined : 'grant';
  return listHolds(done.list, on.taker, on.me, on.join, verify) ? undefined : 'list';
}
