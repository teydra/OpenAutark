// What stands inside the seal (28.12.2026): the messages two devices exchange over public relays, and the words cut into them.
//   hello offer answer   the introduction of a direct way        meet   a first knock at a door
//   ask take             a pairing begins                        say got   a word in pieces, and that all of it is there
//   old                  "I do not speak your version": carries the sender's own `v`, may be read with any `v`, is never answered
// One table (FIELDS) drives writing and reading, so nothing goes out that our own reader would drop. Reading is strict about what
// it knows: a field of the wrong form, or null in place of an absent one, drops the message. It is open about what it does not
// know: other fields are ignored, also inside `pass`. Fields may stand in any order; we write them in the order of the table.
// JSON is written without escapes that are not needed ("/" stays "/", letters beyond ASCII stay UTF-8), or sizes would not hold;
// numbers are whole and written without point or exponent.
// Bytes: test/link-vectors/find-v1.json.
// Owns: the form of messages and words. Never: a repeated `m`, a reader's own `f`, which `n` or `re` is awaited, who may say
// something under which root, or whether a signature holds.

import { b64url, fromB64url, fromUtf8, utf8, type Bytes } from '../../bytes.ts';
import { isKey, isSig } from '../../person/keys.ts';
import { placeKind, turnKind } from './address.ts';
import { MAX_JSON } from './roots.ts';

export const VERSION = 1;
/** Seconds a message's `ts` may be away from the reader's clock. */
export const MAX_AWAY = 120;
/** Characters of an SDP as it stands in the JSON, where CR and LF take two each. */
export const MAX_SDP = 5300;
/** Bytes of a word in one piece, and pieces of a word. */
export const PIECE = 4400;
export const MAX_PIECES = 20;

export type DeviceKind = 'pc' | 'phone';
export type Want = 'device' | 'person' | 'company';
/** A login at a PC that passes on. */
export interface Pass { urls: string[]; user: string; word: string; until: number }

export interface Hello { t: 'hello'; n: string; relays: number; a?: string[]; pass?: Pass; to?: string }
export interface Offer { t: 'offer'; to: string; re: string; n: string; sdp: string; a?: string[]; pass?: Pass }
export interface Answer { t: 'answer'; to: string; re: string; sdp: string }
export interface Meet { t: 'meet'; key: string }
export interface Ask { t: 'ask'; q: string; rk: string; kind: DeviceKind; want: Want }
export interface Take { t: 'take'; q: string; ak: string }
export interface Say { t: 'say'; doc: string; k: number; of: number; b: string }
export interface Got { t: 'got'; doc: string }
export interface Old { t: 'old' }
/** What every message carries besides its own fields. */
export interface Envelope { v: number; m: string; f: string; ts: number }
export type Body = Hello | Offer | Answer | Meet | Ask | Take | Say | Got | Old;
export type Message = Envelope & Body;

/** Why a message is dropped. Only `version` may be answered, with `old`, and only under pair and talk roots. */
export type Refusal = 'json' | 'envelope' | 'time' | 'version' | 'kind' | 'field';
export type Read = { message: Message } | { refused: Refusal };

// ------------------------------------------------------------------ the form of each value

type Check = (value: unknown) => boolean;
interface Field { check: Check; optional?: true }
type Shape = Readonly<Record<string, Field>>;

const field = (check: Check): Field => ({ check });
const maybe = (check: Check): Field => ({ check, optional: true });
const hexOf = (bytes: number): Check => (value) => typeof value === 'string' && value.length === bytes * 2 && /^[0-9a-f]+$/.test(value);
const oneOf = (...texts: string[]): Check => (value) => typeof value === 'string' && texts.includes(value);
const whole = (from: number, to: number): Check => (value) => Number.isInteger(value) && (value as number) >= from && (value as number) <= to;
const letters = (most: number): Check => (value) => typeof value === 'string' && value.length >= 1 && value.length <= most && /^[A-Za-z0-9_-]+$/.test(value);
export const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const listOf = (from: number, to: number, check: Check): Check => (value) => Array.isArray(value) && value.length >= from && value.length <= to && value.every(check);

/** The bytes of a base64url text without padding in its one right spelling, else undefined. */
export function readB64u(value: unknown, from: number, to = from): Bytes | undefined {
  if (typeof value !== 'string' || value.length < Math.ceil(from * 4 / 3) || value.length > Math.ceil(to * 4 / 3) || value.length % 4 === 1 || !/^[A-Za-z0-9_-]*$/.test(value)) return undefined;
  const out = fromB64url(value);
  return b64url(out) === value ? out : undefined;
}
const bytesOf = (from: number, to = from): Check => (value) => readB64u(value, from, to) !== undefined;

/** At most `most` of them, two of them IPv6: with more the largest offer would not fit. */
const places = (most: number, kind: (text: string) => 4 | 6 | undefined): Check => (value) => {
  if (!Array.isArray(value) || !value.length || value.length > most) return false;
  const kinds = value.map((one) => (typeof one === 'string' ? kind(one) : undefined));
  return kinds.every((one) => one !== undefined) && kinds.filter((one) => one === 6).length <= 2;
};

/** Printable ASCII without `"` and `\`, and line ends: the only two characters that grow in JSON. */
const isSdp: Check = (value) => typeof value === 'string' && /^[\r\n !#-[\]-~]+$/.test(value) && value.length + (value.match(/[\r\n]/g)?.length ?? 0) <= MAX_SDP;

const SECONDS = 9_999_999_999;
const PASS: Shape = { urls: field(places(6, turnKind)), user: field(letters(16)), word: field(letters(24)), until: field(whole(0, SECONDS)) };
const isPass: Check = (value) => isObject(value) && fits(PASS, value);

/** The version, kind and own numbers: they keep this form in every later version, or `old` could not be answered. */
const ENVELOPE: Shape = { v: field(whole(1, 2_147_483_647)), t: field((value) => typeof value === 'string'), m: field(hexOf(8)), f: field(hexOf(8)), ts: field(whole(0, SECONDS)) };

const FIELDS: Readonly<Record<Body['t'], Shape>> = {
  hello: { n: field(hexOf(16)), relays: field(whole(1, 99)), a: maybe(places(4, placeKind)), pass: maybe(isPass), to: maybe(hexOf(8)) },
  offer: { to: field(hexOf(8)), re: field(hexOf(16)), n: field(hexOf(16)), sdp: field(isSdp), a: maybe(places(4, placeKind)), pass: maybe(isPass) },
  answer: { to: field(hexOf(8)), re: field(hexOf(16)), sdp: field(isSdp) },
  meet: { key: field(isKey) },
  ask: { q: field(hexOf(16)), rk: field(bytesOf(32)), kind: field(oneOf('pc', 'phone')), want: field(oneOf('device', 'person', 'company')) },
  take: { q: field(hexOf(16)), ak: field(bytesOf(32)) },
  say: { doc: field(hexOf(8)), k: field(whole(0, MAX_PIECES - 1)), of: field(whole(1, MAX_PIECES)), b: field(bytesOf(1, PIECE)) },
  got: { doc: field(hexOf(8)) },
  old: {},
};

function fits(shape: Shape, value: Record<string, unknown>): boolean {
  return Object.entries(shape).every(([name, { check, optional }]) => (Object.hasOwn(value, name) && value[name] !== undefined ? check(value[name]) : optional === true));
}
/** The fields of `shape` in its order; what it does not name stays behind. */
function only(shape: Shape, value: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.keys(shape).filter((name) => value[name] !== undefined).map((name) => [name, name === 'pass' ? only(PASS, value.pass as Record<string, unknown>) : value[name]]));
}
/** Every piece of a word but the last is full: so its number alone says where it begins. */
const pieceFits = ({ k, of, b }: Say): boolean => k < of && (k === of - 1 || fromB64url(b).length === PIECE);
const bodyFits = (t: Body['t'], value: Record<string, unknown>): boolean => fits(FIELDS[t], value) && (t !== 'say' || pieceFits(value as unknown as Say));

// ------------------------------------------------------------------ messages

/** The JSON bytes of a message. Throws when a field does not have its form: that is a mistake of ours, never of the other side. */
export function writeMessage(message: Message): Bytes {
  const value = message as unknown as Record<string, unknown>;
  if (!Object.hasOwn(FIELDS, message.t) || !fits(ENVELOPE, value) || message.v !== VERSION || !bodyFits(message.t, value)) throw new Error(`not a message: ${message.t}`);
  const json = utf8(JSON.stringify({ ...only(ENVELOPE, value), ...only(FIELDS[message.t], value) }));
  if (json.length > MAX_JSON) throw new Error(`a message holds at most ${MAX_JSON} bytes`);
  return json;
}

/**
 * A message from outside, checked in this order: JSON object, the envelope, `ts`, the version (`old` may have any), the kind,
 * its fields. `now`: the reader's clock in seconds; left out on the same Wi-Fi, where `ts` is not checked.
 */
export function readMessage(json: Uint8Array, now?: number): Read {
  const value = parse(json);
  if (!value) return { refused: 'json' };
  if (!fits(ENVELOPE, value)) return { refused: 'envelope' };
  if (now !== undefined && Math.abs((value.ts as number) - now) > MAX_AWAY) return { refused: 'time' };
  const t = value.t as Body['t'];
  if (value.v !== VERSION && t !== 'old') return { refused: 'version' };
  if (!Object.hasOwn(FIELDS, t)) return { refused: 'kind' };
  return bodyFits(t, value) ? { message: { ...only(ENVELOPE, value), ...only(FIELDS[t], value) } as unknown as Message } : { refused: 'field' };
}

function parse(json: Uint8Array): Record<string, unknown> | undefined {
  try {
    const value: unknown = JSON.parse(fromUtf8(json));
    return isObject(value) ? value : undefined;
  } catch { return undefined; }
}

// ------------------------------------------------------------------ words

export interface FriendNote { me: string; them: string; by: string; signed: string }
/** What names itself in a word as it does today and is checked by its owner: list entries, rows, chat rows, device infos. */
export type Plain = Record<string, unknown>;

export type Word =
  | { w: 'row'; rows: Plain[] }
  | { w: 'point'; y: string }
  | { w: 'who'; y: string; proof: string; id: string; key: string; sig: string; chain: Plain[] }
  | { w: 'mine'; proof: string; key: string; sig: string; name?: string; joinSig?: string; dev?: Plain; id?: string; chain?: Plain[] }
  | { w: 'done'; name?: string; dev?: Plain; list?: Plain[]; note?: FriendNote; grant?: string }
  | { w: 'no'; why: 'wrong' | 'declined' | 'ended' | 'busy' }
  | { w: 'text'; msg: Plain }
  | { w: 'list'; list: Plain[] }
  | { w: 'gone'; entry: Plain; vouched?: Plain[]; words?: Plain[]; rows?: Plain[]; told?: string[] }
  | { w: 'wake'; body: Plain }
  | { w: 'closed' };

const NOTE: Shape = { me: field(isKey), them: field(isKey), by: field(isKey), signed: field(isSig) };
const MAX_WORD = PIECE * MAX_PIECES;
/** Every entry a My ID list or chain can hold that still fits a word is far below this; it only bounds the work. */
const MOST = 1000;
const many = listOf(0, MOST, isObject);
const chain = listOf(1, 201, isObject);
const isName: Check = (value) => typeof value === 'string' && value.length >= 1 && value.length <= 80;

const WORDS: Readonly<Record<Word['w'], Shape>> = {
  row: { rows: field(listOf(1, 20, isObject)) },
  point: { y: field(bytesOf(32)) },
  who: { y: field(bytesOf(32)), proof: field(bytesOf(32)), id: field(isKey), key: field(isKey), sig: field(isSig), chain: field(chain) },
  mine: { proof: field(bytesOf(32)), key: field(isKey), sig: field(isSig), name: maybe(isName), joinSig: maybe(isSig), dev: maybe(isObject), id: maybe(isKey), chain: maybe(chain) },
  done: { name: maybe(isName), dev: maybe(isObject), list: maybe(listOf(1, MOST, isObject)), note: maybe((value) => isObject(value) && fits(NOTE, value)), grant: maybe(bytesOf(16, MAX_WORD)) },
  no: { why: field(oneOf('wrong', 'declined', 'ended', 'busy')) },
  text: { msg: field(isObject) },
  list: { list: field(listOf(1, MOST, isObject)) },
  gone: { entry: field(isObject), vouched: maybe(many), words: maybe(many), rows: maybe(many), told: maybe(listOf(0, MOST, (value) => typeof value === 'string')) },
  wake: { body: field(isObject) },
  closed: {},
};

/** The JSON bytes of a word. Throws when a field does not have its form or it is longer than 20 pieces. */
export function writeWord(word: Word): Bytes {
  const value = word as unknown as Record<string, unknown>;
  if (!Object.hasOwn(WORDS, word.w) || !fits(WORDS[word.w], value)) throw new Error(`not a word: ${word.w}`);
  const json = utf8(JSON.stringify({ w: word.w, ...only(WORDS[word.w], value) }));
  if (json.length > MAX_WORD) throw new Error(`a word holds at most ${MAX_WORD} bytes`);
  return json;
}

/** A whole word from outside; undefined: another kind or a wrong form. Its `got` goes out all the same: it speaks for the pieces. */
export function readWord(json: Uint8Array): Word | undefined {
  const value = json.length <= MAX_WORD ? parse(json) : undefined;
  if (!value || typeof value.w !== 'string' || !Object.hasOwn(WORDS, value.w)) return undefined;
  const shape = WORDS[value.w as Word['w']];
  return fits(shape, value) ? { w: value.w, ...only(shape, value) } as unknown as Word : undefined;
}

/** A word cut into the bodies of its `say` messages: every piece but the last holds exactly PIECE bytes. */
export function cutWord(json: Uint8Array, doc: string): Say[] {
  if (!json.length || json.length > MAX_WORD) throw new Error(`a word holds 1 to ${MAX_WORD} bytes`);
  const of = Math.ceil(json.length / PIECE);
  return Array.from({ length: of }, (_, k) => ({ t: 'say', doc, k, of, b: b64url(json.subarray(k * PIECE, (k + 1) * PIECE)) }));
}

/** The word's bytes once every piece of one `doc` is there, in any order; undefined: one is missing. A piece with another `of` than the first one read counts for nothing. */
export function joinWord(pieces: readonly Say[]): Bytes | undefined {
  const of = pieces[0]?.of;
  const byPlace = new Map<number, Bytes>();
  for (const { k, of: all, b, doc } of pieces) if (all === of && doc === pieces[0]!.doc && !byPlace.has(k)) byPlace.set(k, fromB64url(b));
  if (of === undefined || byPlace.size !== of) return undefined;
  const parts = Array.from({ length: of }, (_, k) => byPlace.get(k)!);
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) { out.set(part, at); at += part.length; }
  return out;
}
