// The bytes two devices must agree on before they can meet over public relays (28.12.2026): fixed inputs in, exact bytes out,
// with every step between, so that a port sees where it goes wrong. `node test/link-vectors/find.ts` writes find-v1.json, read
// by test/unit/link/find.test.ts and by the apps for Android and iPhone. Bytes are hex unless a field says otherwise.
// - devices   an Ed25519 seed, its public key, fingerprint, and the find key both ways. `odd`: public keys and what the formula
//             gives, also where no device could have such a key; `noRoot`: keys with which X25519 gives zeros, so there is no root
// - roots     every kind of root: `from` what goes in, `steps` what stands between, then root, place, the three keys, the topic
//             of the hour of `now` and the relays in their order
// - topics    one root over hours: at the edges of an hour, and the three a listener takes
// - order     a list of relays, the value of each, and the order
// - seal      `lengths`: `length` times the letter `fill` in place of the JSON, sealed with `key` and `iv`: the size it is filled up to
//             and the SHA-256 of the content, taken over its base64 text;
//             `whole`: one with everything; `closed`: contents that do not open, with the reason
// - messages  `largest`: every message with its fields at their largest, sealed with the pair root's key; `ways`: more that are
//             read (`written`: how we would write what was read); `refused`: what is dropped, with the reason and the reader's
//             clock (`now`; null: `ts` is not looked at)
// - words     `good`: every word; `ways`: more that are read (`written`: how we would write them); `bad`: texts that are none; `cut`: one cut into pieces
// - places    addresses that count, and texts that do not (`turn`: those of a passing PC)
// - sdp       what goes in and what comes out; null: refused
// - qr, link  the two addresses, and texts that are none
// Owns: the inputs and how they are run. Never: changes the code it runs.

import { createHash, createPrivateKey, createPublicKey } from 'node:crypto';
import { b64std, b64url, concat, fromB64url, fromUtf8, hex, utf8, writeU32, type Bytes } from '../../src/shared/bytes.ts';
import { aesKey, fingerprint, sealWith, sha256, sha512, x25519, x25519FromSeed } from '../../src/shared/link/crypto.ts';
import { placeKind, turnKind } from '../../src/shared/link/find/address.ts';
import { COMPANY_QR_START, hostOf, linkText, LINK_START, QR_START, qrText, readLink, readQr, type Qr } from '../../src/shared/link/find/links.ts';
import { cutWord, joinWord, PIECE, readMessage, readWord, writeMessage, writeWord, type Message, type Word } from '../../src/shared/link/find/messages.ts';
import {
  CHARS, codeRoot, doorRoot, findKey, findPub, hourOf, inboxPlace, keysOf, linkRoot, MAX_JSON, numberRoot, openMessage, pad, pairRoot, qrRoot, rankOf,
  relayOrder, sealKey, sealMessage, SIZES, talkRoot, topic, topics, type Meeting,
} from '../../src/shared/link/find/roots.ts';
import { checkSdp } from '../../src/shared/link/sdp-check.ts';
import { key } from '../unit/person/people.ts';
import { bytes, headOf, vectorFile } from './fixed.ts';

const NOW = 1_798_500_000;
const RELAYS = ['nos.lol', 'relay.primal.net', 'offchain.pub', 'relay.snort.social', 'bucket.coracle.social', 'no.str.cr', 'nostr.data.haus', 'relay.ditto.pub'];
const must = (holds: boolean, what: string): void => { if (!holds) throw new Error(`the case is not what it says: ${what}`); };

// ------------------------------------------------------------------ devices and roots

async function deviceOf(byte: number) {
  const seed = new Uint8Array(32).fill(byte);
  const secret = createPrivateKey({ key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), seed]), format: 'der', type: 'pkcs8' });
  return { seed, pub: new Uint8Array(createPublicKey(secret).export({ format: 'der', type: 'spki' }).subarray(-32)), find: await findKey(seed) };
}
type Device = Awaited<ReturnType<typeof deviceOf>>;

function little(value: bigint): Bytes {
  const out = new Uint8Array(32);
  for (let i = 0, rest = value; i < 32; i++, rest >>= 8n) out[i] = Number(rest & 255n);
  return out;
}

async function devicesOf(one: Device, two: Device) {
  const p = 2n ** 255n - 19n;
  const signed = one.pub.slice();
  signed[31]! |= 128;
  const odd: [string, Bytes][] = [
    ['the sign bit is not looked at', signed], ['y = 2', little(2n)], ['y = p + 2, the same as 2', little(p + 2n)], ['y = 1: the division gives 0', little(1n)], ['y = p - 1', little(p - 1n)],
  ];
  const noRoot = [little(1n), little(p - 1n), little(p + 1n)];
  for (const pub of noRoot) must(await pairRoot(one.find.privateKey, one.pub, pub).then(() => false, () => true), 'no root');
  return {
    each: await Promise.all([one, two].map(async ({ seed, pub, find }) => ({
      seed: hex(seed), key: hex(pub), keyB64url: b64url(pub), fingerprint: await fingerprint(pub), findSecret: hex((await sha512(seed)).slice(0, 32)), findPublic: hex(find.pub),
    }))),
    odd: odd.map(([why, pub]) => ({ why, key: hex(pub), findPublic: hex(findPub(pub)) })),
    noRoot: noRoot.map(hex),
  };
}

async function rootsOf(one: Device, two: Device) {
  const shown = async (kind: string, from: object, steps: object, meeting: Meeting) => {
    const keys = await keysOf(meeting);
    return {
      kind, from, steps, root: hex(meeting.root), place: hex(meeting.place), keys: { topic: hex(keys.topic), seal: hex(keys.seal), rank: hex(keys.rank) },
      topic: await topic(meeting.root, hourOf(NOW)), order: await relayOrder(meeting.place, RELAYS),
    };
  };
  const pair = await pairRoot(one.find.privateKey, one.pub, two.pub);
  must(hex(pair) === hex(await pairRoot(two.find.privateKey, two.pub, one.pub)), 'both sides have one root');
  const steps = { x25519: hex(await x25519(one.find.privateKey, two.find.pub)), salt: [await fingerprint(one.pub), await fingerprint(two.pub)].sort().join('') };

  const value = bytes('qr value', 16);
  const qr = await qrRoot(value);
  const last43 = b64url(bytes('code secret', 32));
  const host = await hostOf(one.pub);
  const last33 = linkText(host, bytes('guest link', 16));
  const [reply, answer, q] = [bytes('reply key', 32), bytes('answer key', 32), bytes('q', 16)];
  const [asker, taker] = [await x25519FromSeed(reply), await x25519FromSeed(answer)];
  const talk = await talkRoot(taker.privateKey, asker.pub, q, qr);
  must(hex(talk.root) === hex((await talkRoot(asker.privateKey, taker.pub, q, qr)).root), 'both sides have one talk');
  const door = await fingerprint(two.pub);
  return [
    await shown('pair', { devices: [0, 1], listener: 0 }, steps, { root: pair, place: await inboxPlace(one.pub) }),
    await shown('pair', { devices: [0, 1], listener: 1 }, steps, { root: pair, place: await inboxPlace(two.pub) }),
    await shown('door', { listener: 1 }, { text: `wf-root-door-v1|${door}` }, await doorRoot(two.pub)),
    await shown('number', { digits: '012345678', whose: 'person' }, { text: 'wf-root-person-v1|012345678' }, await numberRoot('012345678', 'person')),
    await shown('number', { digits: '012345678', whose: 'company' }, { text: 'wf-root-company-v1|012345678' }, await numberRoot('012345678', 'company')),
    await shown('qr', { value: hex(value) }, { bytes: hex(concat(utf8('wf-root-qr-v1|'), value)) }, qr),
    await shown('code', { last43 }, { text: `wf-root-code-v1|${last43}` }, await codeRoot(last43)),
    await shown('link', { last33 }, { host: hex(host) }, await linkRoot(last33, host)),
    await shown('talk', { began: 'qr', replySeed: hex(reply), replyKey: hex(asker.pub), answerSeed: hex(answer), answerKey: hex(taker.pub), q: hex(q) }, { x25519: hex(await x25519(asker.privateKey, taker.pub)) }, talk),
  ];
}

async function topicsOf(root: Bytes) {
  const edge = hourOf(NOW) * 3600;
  const at = await Promise.all([NOW, edge, edge - 1].map(async (ts) => ({ ts, hour: hourOf(ts), text: `t${hourOf(ts)}`, topic: await topic(root, hourOf(ts)), listener: await topics(root, ts) })));
  return { root: hex(root), key: hex((await keysOf({ root, place: root })).topic), at };
}
async function orderOf(place: Bytes) {
  const { rank } = await keysOf({ root: place, place });
  return { place: hex(place), key: hex(rank), values: await Promise.all(RELAYS.map(async (relay) => ({ relay, value: await rankOf(rank, relay) }))), order: await relayOrder(place, RELAYS) };
}

// ------------------------------------------------------------------ the seal

async function sealOf(root: Bytes) {
  const { seal } = await keysOf({ root, place: root });
  const secret = await aesKey(seal);
  const iv = bytes('iv seal', 12);
  const letters = (length: number) => new Uint8Array(length).fill(97);
  const json = utf8('{"v":1,"t":"old","m":"0000000000000001","f":"0000000000000002","ts":1798500000}');
  const content = await sealMessage(secret, json, iv);
  const lying = pad(letters(1));
  writeU32(lying, 509);
  const padded = await sealMessage(secret, letters(509), bytes('iv other', 12)); // 1,052 bytes: one `=`, and two last bits that stand for nothing
  const last = padded.at(-2)!;
  const loose = `${padded.slice(0, -2)}${String.fromCharCode(last.charCodeAt(0) + 1)}=`;
  must(Buffer.from(loose, 'base64').equals(Buffer.from(padded, 'base64')), 'another spelling of the same bytes');
  const flipped = Buffer.from(content, 'base64');
  flipped[20]! ^= 1;
  const closed = [
    { why: 'one bit is changed', content: flipped.toString('base64') },
    { why: 'sealed for another root', content: await sealMessage(await sealKey(bytes('another root', 32)), json, iv) },
    { why: 'the length in front is more than the size holds', content: b64std(concat(iv, await sealWith(secret, iv, lying))) },
    { why: 'a size that is none of the five', content: b64std(concat(iv, await sealWith(secret, iv, new Uint8Array(500)))) },
    { why: 'the letters of base64url', content: content.replaceAll('+', '-').replaceAll('/', '_') },
    { why: 'without the padding at the end', content: padded.slice(0, -1) }, { why: 'another spelling of the same bytes', content: loose },
    { why: 'empty', content: '' },
  ];
  for (const one of closed) must(!(await openMessage(secret, one.content)), one.why);
  return {
    key: hex(seal), iv: hex(iv), sizes: SIZES.map((size, i) => ({ size, characters: CHARS[i] })), mostJson: MAX_JSON, fill: 'a',
    lengths: await Promise.all([1, 508, 509, 1020, 1021, 2044, 2045, 4092, 4093, MAX_JSON].map(async (length) => {
      const text = await sealMessage(secret, letters(length), iv);
      return { length, size: pad(letters(length)).length, characters: text.length, sha256: createHash('sha256').update(text).digest('hex') };
    })),
    whole: { json: fromUtf8(json), plain: hex(pad(json)), content }, closed,
  };
}

// ------------------------------------------------------------------ messages

const f = (count: number): string => 'f'.repeat(count * 2);
const zeros = (count: number): string => b64url(new Uint8Array(count));
const V6 = `[${Array(8).fill('ffff').join(':')}]:65535`;
const V4 = '255.255.255.255:65535';
const turn = (place: string, by: string): string => `turn:${place}?transport=${by}`;
const pass = { urls: [turn(V6, 'udp'), turn(V6, 'tcp'), turn(V4, 'udp'), turn(V4, 'tcp'), turn(V4, 'udp'), turn(V4, 'tcp')], user: 'A'.repeat(16), word: 'A'.repeat(24), until: NOW };
const a = [V6, V6, V4, V4];
const head = { v: 1, m: f(8), f: f(8), ts: NOW };
/** Every message, each field at the largest value it may take. The keys in them are nobody's. */
export const LARGEST: { name: string; message: Message }[] = [
  { name: 'hello, try 1', message: { ...head, t: 'hello', n: f(16), relays: 99, a, to: f(8) } },
  { name: 'hello, try 2', message: { ...head, t: 'hello', n: f(16), relays: 99, a, pass, to: f(8) } },
  { name: 'offer', message: { ...head, t: 'offer', to: f(8), re: f(16), n: f(16), sdp: 'x'.repeat(5300), a, pass } },
  { name: 'answer', message: { ...head, t: 'answer', to: f(8), re: f(16), sdp: 'x'.repeat(5300) } },
  { name: 'meet', message: { ...head, t: 'meet', key: key('A').pub } },
  { name: 'ask', message: { ...head, t: 'ask', q: f(16), rk: zeros(32), kind: 'phone', want: 'company' } },
  { name: 'take', message: { ...head, t: 'take', q: f(16), ak: zeros(32) } },
  { name: 'say, one full piece', message: { ...head, t: 'say', doc: f(8), k: 19, of: 20, b: zeros(PIECE) } },
  { name: 'got', message: { ...head, t: 'got', doc: f(8) } },
  { name: 'old', message: { ...head, t: 'old' } },
];

const own = { v: 1, t: 'hello', m: '0011223344556677', f: '8899aabbccddeeff', ts: NOW };
const hello = { ...own, n: f(16), relays: 9 };
const offer = { ...own, t: 'offer', to: f(8), re: f(16), n: f(16), sdp: 'v=0\r\n' };
const say = { ...own, t: 'say', doc: f(8), k: 0, of: 1, b: 'AA' };
const ask = { ...own, t: 'ask', q: f(16), rk: zeros(32), kind: 'pc', want: 'device' };
const without = (from: object, name: string): object => Object.fromEntries(Object.entries(from).filter(([field]) => field !== name));
/** Why, the JSON (a text stands as it is), and the reader's clock where it is not NOW. */
type Case = [why: string, json: unknown, now?: number | null];
const WAYS: Case[] = [
  ['only what must be there', hello],
  ['120 seconds behind', { ...hello, ts: NOW - 120 }],
  ['120 seconds ahead', { ...hello, ts: NOW + 120 }],
  ['the clock is not looked at', { ...hello, ts: 1 }, null],
  ['the fields in another order', Object.fromEntries(Object.entries(hello).reverse())],
  ['fields nobody knows are left out, also in `pass`', { ...hello, new: [1], pass: { ...pass, more: null } }],
  ['`old` with another version', { ...own, t: 'old', v: 2 }],
  ['the line ends of an SDP', offer],
  ['the shortest piece', say], ['the last piece need not be full', { ...say, k: 1, of: 2 }], ['a piece before it is', { ...say, of: 2, b: zeros(PIECE) }],
  ['the highest version', { ...own, t: 'old', v: 2_147_483_647 }], ['the last second', { ...hello, ts: 9_999_999_999 }, null],
];
const REFUSED: Case[] = [
  ['no JSON', '{"v":1'], ['a list', '[]'], ['null', 'null'],
  ['no version', without(hello, 'v')], ['version 0', { ...hello, v: 0 }], ['the version as a text', { ...hello, v: '1' }],
  ['capital letters in `m`', { ...hello, m: '0011223344556AFF' }], ['`f` too short', { ...hello, f: '00' }], ['`ts` with a fraction', { ...hello, ts: NOW + 0.5 }],
  ['a version above 2,147,483,647', { ...own, t: 'old', v: 2_147_483_648 }], ['`ts` with 11 digits', { ...hello, ts: 10_000_000_000 }, null],
  ['121 seconds behind', { ...hello, ts: NOW - 121 }], ['121 seconds ahead', { ...hello, ts: NOW + 121 }],
  ['another version', { ...hello, v: 2 }], ['another version and too late', { ...hello, v: 2, ts: NOW - 121 }], ['another version, a kind and fields nobody knows', { ...own, v: 2, t: 'tell' }],
  ['a kind nobody knows', { ...own, t: 'tell' }], ['a name every object of JavaScript has', { ...own, t: 'toString' }],
  ['no `n`', without(hello, 'n')], ['no relays', { ...hello, relays: 0 }], ['100 relays', { ...hello, relays: 100 }],
  ['an empty `a`', { ...hello, a: [] }], ['`a` is null', { ...hello, a: null }], ['five places', { ...hello, a: [V4, V4, V4, V4, V4] }], ['three IPv6 places', { ...hello, a: [V6, V6, V6] }],
  ['a name for a place', { ...hello, a: ['localhost:4000'] }],
  ['three IPv6 addresses in `pass`', { ...hello, pass: { ...pass, urls: [turn(V6, 'udp'), turn(V6, 'udp'), turn(V6, 'udp')] } }], ['`pass` without `until`', { ...hello, pass: without(pass, 'until') }],
  ['17 letters of `user`', { ...hello, pass: { ...pass, user: 'A'.repeat(17) } }], ['25 letters of `word`', { ...hello, pass: { ...pass, word: 'A'.repeat(25) } }],
  ['an SDP one too long: a line end counts four', { ...offer, sdp: `${'x'.repeat(5297)}\r\n` }], ['a quotation mark in the SDP', { ...offer, sdp: 'v="0"' }],
  ['a letter beyond ASCII in the SDP', { ...offer, sdp: 'v=\u00e4' }], ['an empty SDP', { ...offer, sdp: '' }],
  ['a key of 31 bytes', { ...own, t: 'meet', key: zeros(31) }], ['a kind of device nobody knows', { ...ask, kind: 'tv' }], ['a wish nobody knows', { ...ask, want: 'chat' }],
  ['32 bytes in another spelling', { ...ask, rk: `${'A'.repeat(42)}B` }],
  ['`k` is not below `of`', { ...say, k: 1 }], ['21 pieces', { ...say, of: 21 }], ['an empty piece', { ...say, b: '' }],
  ['a piece that is neither full nor the last', { ...say, of: 2 }], ['`until` with 11 digits', { ...hello, pass: { ...pass, until: 10_000_000_000 } }],
  ['one byte too many in a piece', { ...say, b: zeros(PIECE + 1) }], ['a piece with padding', { ...say, b: 'AA==' }],
];

async function messagesOf(root: Bytes) {
  const secret = await sealKey(root);
  const largest = [];
  for (const { name, message } of LARGEST) {
    const json = writeMessage(message);
    const iv = bytes(`iv ${name}`, 12);
    const content = await sealMessage(secret, json, iv);
    must('message' in readMessage((await openMessage(secret, content))!, NOW), name);
    largest.push({ name, json: fromUtf8(json), bytes: json.length, characters: content.length, iv: hex(iv), content });
  }
  const run = ([why, value, now = NOW]: Case) => {
    const json = typeof value === 'string' ? value : JSON.stringify(value);
    return { why, now, json, read: readMessage(utf8(json), now ?? undefined) };
  };
  return {
    largest,
    ways: WAYS.map(run).map(({ why, now, json, read }) => {
      if (!('message' in read)) throw new Error(`refused: ${why}`);
      return { why, now, json, written: read.message.v === 1 ? fromUtf8(writeMessage(read.message)) : null };
    }),
    refused: REFUSED.map(run).map(({ why, now, json, read }) => {
      if (!('refused' in read)) throw new Error(`taken: ${why}`);
      return { why, now, json, refused: read.refused };
    }),
  };
}

// ------------------------------------------------------------------ words

function wordsOf() {
  const { pub, sign } = key('A');
  const sig = sign('a text');
  const b32 = b64url(bytes('32 bytes', 32));
  const chain = [{ t: 'open' }];
  const who: Word = { w: 'who', y: b32, proof: b32, id: pub, key: pub, sig, chain };
  const words: Word[] = [
    { w: 'row', rows: [{ me: pub }] }, { w: 'point', y: b32 }, who,
    { w: 'mine', proof: b32, key: pub, sig }, { w: 'mine', proof: b32, key: pub, sig, name: 'J\u00f6rg / \u{1F431}', joinSig: sig, dev: { pub }, id: pub, chain },
    { w: 'done' }, { w: 'done', name: 'x'.repeat(80), dev: { pub }, list: chain, note: { me: pub, them: pub, by: pub, signed: sig }, grant: b64url(bytes('grant', 32)) },
    { w: 'no', why: 'wrong' }, { w: 'text', msg: { id: '1' } }, { w: 'list', list: chain },
    { w: 'gone', entry: { t: 'leave' } }, { w: 'gone', entry: { t: 'remove' }, vouched: [], words: [{}], rows: [{}], told: ['x'] },
    { w: 'wake', body: { v: 1 } }, { w: 'closed' },
  ];
  const mine = { w: 'mine', proof: b32, key: pub, sig };
  const note = { me: pub, them: pub, by: pub, signed: sig };
  const ways: [string, unknown][] = [
    ['the most a chain holds', { ...mine, chain: Array(201).fill({}) }], ['a grant of 16 bytes', { w: 'done', grant: zeros(16) }],
    ['fields nobody knows are left out, whatever they hold', { w: 'done', new: null, name: 'x', more: [1] }], ['the fields in another order', { list: [{}], w: 'list' }],
  ];
  const bad: [string, unknown][] = [
    ['202 entries in a chain', { ...mine, chain: Array(202).fill({}) }], ['an empty list', { w: 'list', list: [] }], ['an empty list in `done`', { w: 'done', list: [] }], ['1,001 entries in a list', { w: 'list', list: Array(1001).fill({}) }],
    ['a list with a text in it', { w: 'list', list: ['x'] }], ['no rows', { w: 'row', rows: [] }], ['a note without its signature', { w: 'done', note: without(note, 'signed') }], ['a note with a key of 31 bytes', { w: 'done', note: { ...note, them: zeros(31) } }],
    ['a grant of 15 bytes', { w: 'done', grant: zeros(15) }], ['a grant with padding', { w: 'done', grant: `${zeros(16)}==` }], ['a number for a grant', { w: 'done', grant: 1 }],
    ['a number in `told`', { w: 'gone', entry: {}, told: [1] }], ['a text in `words`', { w: 'gone', entry: {}, words: ['x'] }], ['an object for `rows`', { w: 'gone', entry: {}, rows: {} }], ['an empty chain in `mine`', { ...mine, chain: [] }],
    ['a word nobody knows', { w: 'hello' }], ['no name', {}], ['no JSON', '{'], ['`y` of 31 bytes', { w: 'point', y: zeros(31) }], ['no chain', { ...who, chain: [] }],
    ['a signature of 63 bytes', { ...who, sig: zeros(63) }], ['21 rows', { w: 'row', rows: Array(21).fill({}) }], ['a reason nobody knows', { w: 'no', why: 'late' }],
    ['an empty name', { w: 'done', name: '' }], ['81 letters of a name', { w: 'done', name: 'x'.repeat(81) }], ['null for a list', { w: 'done', list: null }], ['a list for a text', { w: 'text', msg: [] }],
  ];
  const long = writeWord({ w: 'text', msg: { text: 'a'.repeat(PIECE * 2 + 1 - '{"w":"text","msg":{"text":""}}'.length) } });
  const doc = '0123456789abcdef';
  const pieces = cutWord(long, doc);
  must(pieces.length === 3 && hex(joinWord([...pieces].reverse())!) === hex(long), 'two full pieces and one byte');
  return {
    good: words.map((word) => { const json = writeWord(word); must(readWord(json) !== undefined, word.w); return { json: fromUtf8(json), bytes: json.length }; }),
    bad: bad.map(([why, value]) => { const json = typeof value === 'string' ? value : JSON.stringify(value); must(!readWord(utf8(json)), why); return { why, json }; }),
    ways: ways.map(([why, value]) => { const json = JSON.stringify(value); return { why, json, written: fromUtf8(writeWord(readWord(utf8(json))!)) }; }),
    cut: { json: fromUtf8(long), bytes: long.length, doc, pieces },
  };
}

// ------------------------------------------------------------------ places and SDP

function placesOf() {
  const places = {
    good: ['1.2.3.4:1', '192.168.178.20:65535', '0.0.0.0:80', '[::]:1', '[::1]:443', '[fe80::1]:5000', '[2001:db8:0:0:0:0:0:1]:5000', '[2001:DB8::a]:5000', '[1:2:3:4:5:6:7::]:9'],
    bad: [
      '', '1.2.3.4', '1.2.3.4:0', '1.2.3.4:65536', '1.2.3.4:080', '01.2.3.4:80', '1.2.3:80', '1.2.3.256:80', ' 1.2.3.4:80', 'pc.local:80', '::1:80', '[1.2.3.4]:80', '[::ffff:1.2.3.4]:80', '[fe80::1%eth0]:80',
      '[1::2::3]:80', '[1:2:3:4:5:6:7:8:9]:80', '[1:2:3:4:5:6:7::8]:80', '[12345::]:80', '[:1:2:3:4:5:6:7]:80',
    ],
    turn: { good: ['turn:1.2.3.4:3478?transport=udp', 'turn:[::1]:3478?transport=tcp'], bad: ['turn:1.2.3.4:3478', 'turns:1.2.3.4:3478?transport=tcp', 'turn:pc.local:3478?transport=udp', 'turn:1.2.3.4:3478?transport=UDP', 'stun:1.2.3.4:3478'] },
  };
  for (const [{ good, bad }, kind] of [[places, placeKind], [places.turn, turnKind]] as const) must(good.every((text) => kind(text)) && !bad.some((text) => kind(text)), 'places');
  return places;
}

/** An SDP as a browser writes it, around these candidates. */
function sdpOf(candidates: string[], { setup = 'actpass', more = [] as string[], end = '\r\n' } = {}): string {
  const print = [...bytes('dtls', 32)].map((byte) => byte.toString(16).padStart(2, '0').toUpperCase()).join(':');
  return [
    'v=0', 'o=- 4611731400430051336 2 IN IP4 127.0.0.1', 's=-', 't=0 0', 'a=group:BUNDLE 0', 'a=extmap-allow-mixed', 'a=msid-semantic: WMS', 'm=application 9 UDP/DTLS/SCTP webrtc-datachannel', 'c=IN IP4 0.0.0.0',
    ...candidates, 'a=ice-ufrag:abcd', 'a=ice-pwd:abcdefghijklmnopqrstuvwx', 'a=ice-options:trickle', `a=fingerprint:sha-256 ${print}`, `a=setup:${setup}`, 'a=mid:0', 'a=sctp-port:5000', 'a=max-message-size:262144', ...more, '',
  ].join(end);
}
const HOST = 'a=candidate:1 1 udp 2113937151 192.168.1.20 50000 typ host generation 0 ufrag abcd network-id 1 network-cost 50';
const hosts = (count: number): string[] => Array.from({ length: count }, (_, i) => HOST.replace('50000', String(50_000 + i)));
const relayed = (ip: string): string => `a=candidate:3 1 udp 33562367 ${ip} 50002 typ relay raddr 0.0.0.0 rport 0`;
const REFLEXIVE = 'a=candidate:2 1 UDP 1677729535 203.0.114.7 50001 typ srflx raddr 192.168.1.20 rport 50000';
type Sdp = [why: string, op: 'offer' | 'answer', attempt: 1 | 2, sdp: string];
const SDP_TAKEN: Sdp[] = [
  ['an offer', 'offer', 1, sdpOf([HOST, REFLEXIVE, 'a=candidate:4 1 udp 2113937151 2001:db8::7 50000 typ host'])],
  ['an answer, its line ends without CR', 'answer', 1, sdpOf([HOST], { setup: 'active', end: '\n' })],
  ...['192.0.2.9', '198.51.100.9', '203.0.113.9'].map((ip): Sdp => [`relayed over ${ip} in try 2`, 'offer', 2, sdpOf([relayed(ip)])]),
  ['16 candidates', 'offer', 1, sdpOf(hosts(16))], ['the fingerprint in small letters', 'offer', 1, sdpOf([HOST]).replace(/(?<=sha-256 ).*/, (print) => print.toLowerCase())],
];
const SDP_REFUSED: Sdp[] = [
  ['17 candidates', 'offer', 1, sdpOf(hosts(17))], ['no candidate', 'offer', 1, sdpOf([])],
  ['relayed in try 1', 'offer', 1, sdpOf([relayed('192.0.2.9')])], ['relayed outside the made-up ranges', 'offer', 2, sdpOf([HOST, relayed('203.0.114.9')])],
  ['a name for an address', 'offer', 1, sdpOf([HOST.replace('192.168.1.20', 'abc.local')])], ['an address with a dotted end', 'offer', 1, sdpOf([HOST.replace('192.168.1.20', '::ffff:1.2.3.4')])],
  ['a port below 1024', 'offer', 1, sdpOf([HOST.replace('50000', '443')])], ['TCP', 'offer', 1, sdpOf([HOST.replace(' udp ', ' tcp ')])],
  ['the ufrag of another connection', 'offer', 1, sdpOf([HOST.replace('ufrag abcd', 'ufrag abce')])],
  ['an offer in place of an answer', 'answer', 1, sdpOf([HOST])], ['an answer in place of an offer', 'offer', 1, sdpOf([HOST], { setup: 'passive' })],
  ['a line nobody knows', 'offer', 1, sdpOf([HOST], { more: ['a=extmap:1 urn:x'] })], ['a line twice', 'offer', 1, sdpOf([HOST], { more: ['a=mid:0'] })],
  ['a line of the session behind the medium', 'offer', 1, sdpOf([HOST], { more: ['a=msid-semantic:WMS *'] })], ['no line `c=`', 'offer', 1, sdpOf([HOST]).replace('c=IN IP4 0.0.0.0\r\n', '')],
  ['a second medium', 'offer', 1, sdpOf([HOST], { more: ['m=audio 9 UDP/TLS/RTP/SAVPF 111'] })],
];
const sdpsOf = () => [[SDP_TAKEN, true], [SDP_REFUSED, false]].flatMap(([cases, taken]) => (cases as Sdp[]).map(([why, op, attempt, sdp]) => {
  const out = checkSdp(sdp, op, attempt) ?? null;
  must((out !== null) === taken, why);
  return { why, op, try: attempt, in: sdp, out };
}));

// ------------------------------------------------------------------ QR and guest link

async function linksOf(one: Device) {
  const code = { fingerprint: await sha256(one.pub), value: bytes('qr value', 16) };
  const codes: Qr[] = [
    { ...code, want: 'device', at: ['192.168.1.20:50000', '10.0.0.7:50000', '172.16.0.3:1024'] },
    { ...code, want: 'person', at: ['192.168.1.20:65535'] },
    { ...code, want: 'company', at: [] },
  ];
  const qrWith = (raw: Uint8Array): string => `${QR_START}${b64url(raw)}.id`;
  const rawOf = (text: string): Bytes => fromB64url(text.slice(text.indexOf('#id2.') + 5, -3));
  const good = codes.map((each) => {
    const text = qrText(each);
    must(qrText(readQr(text)!) === text, 'the code is read back');
    return { want: each.want, fingerprint: hex(each.fingerprint), value: hex(each.value), at: each.at, bytes: hex(rawOf(text)), text };
  });
  const [full, friend, empty] = good.map(({ text }) => text) as [string, string, string];
  const underPair = (text: string): string => text.replace(QR_START, COMPANY_QR_START);
  // Read, but written as `as`.
  const also = [{ why: 'a company under the address of My ID', text: empty.replace(COMPANY_QR_START, QR_START), as: empty }];
  for (const { why, text, as } of also) must(text !== as && qrText(readQr(text)!) === as, why);
  const changed = (at: number, ...to: number[]): string => { const raw = rawOf(full); raw.set(to, at); return qrWith(raw); };
  const bad = [
    { why: 'version 1', text: changed(0, 1) }, { why: 'purpose 0', text: changed(1, 0) }, { why: 'purpose 4', text: changed(1, 4) }, { why: 'port 1023', text: changed(54, 3, 255) },
    { why: 'a place behind an empty one', text: changed(50, 0, 0, 0, 0, 0, 0) }, { why: '67 bytes', text: qrWith(rawOf(full).slice(0, 67)) }, { why: 'nothing at the end', text: full.slice(0, -3) },
    { why: 'another address in front', text: full.replace('openautark.com', 'example.com') }, { why: 'another spelling of the same bytes', text: empty.replace(/A\.id$/, 'B.id') },
    { why: 'a device under the address of a company', text: underPair(full) }, { why: 'a friend under the address of a company', text: underPair(friend) },
  ];
  for (const { why, text } of bad) must(!readQr(text), why);

  const links = [{ host: await hostOf(one.pub), secret: bytes('guest link', 16) }, { host: new Uint8Array(8), secret: new Uint8Array(16) }, { host: new Uint8Array(8).fill(255), secret: new Uint8Array(16).fill(255) }].map(({ host, secret }) => {
    const last33 = linkText(host, secret);
    const read = readLink(last33)!;
    must(hex(read.host) === hex(host) && hex(read.secret) === hex(secret), 'the link is read back');
    return { host: hex(host), secret: hex(secret), last33, link: `${LINK_START}${last33}` };
  });
  const highest = links[2]!.last33;
  const none = [
    { why: 'one more than 24 bytes hold', last33: `${highest.slice(0, -1)}${String.fromCharCode(highest.charCodeAt(32) + 1)}` }, { why: 'the highest letters', last33: 'z'.repeat(33) },
    { why: '32 characters', last33: '1'.repeat(32) }, { why: 'a letter that is never used', last33: `${'1'.repeat(32)}0` },
  ];
  for (const { why, last33 } of none) must(!readLink(last33), why);
  return { qr: { good, also, bad }, link: { hostKey: hex(one.pub), hostText: `autark-meet-v3|${b64url(one.pub)}`, good: links, bad: none } };
}

// ------------------------------------------------------------------ the file

export const FIND_VECTORS = await vectorFile(import.meta.url, 'find-v1.json', async () => {
  const [one, two] = [await deviceOf(1), await deviceOf(2)];
  const pair = await pairRoot(one.find.privateKey, one.pub, two.pub);
  return {
    about: headOf(import.meta.url), now: NOW,
    devices: await devicesOf(one, two), roots: await rootsOf(one, two), topics: await topicsOf(pair), order: await orderOf(await inboxPlace(one.pub)), seal: await sealOf(pair),
    messages: await messagesOf(pair), words: wordsOf(), places: placesOf(), sdp: sdpsOf(), ...await linksOf(one),
  };
});
