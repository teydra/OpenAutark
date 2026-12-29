// Both sides of a pairing as they run in the app (asker.ts, taker.ts), 29.12.2026: every ceremony, every wrong word and the wrong
// digits of proof-v2.json go through them, then strangers who answer, flood and lie. A room in memory stands for the relays.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { b64url, fromB64url, hex, own, type Bytes } from '../../../src/shared/bytes.ts';
import { FRESH, x25519FromSeed, type Fresh } from '../../../src/shared/link/crypto.ts';
import type { Ask, Take, Word } from '../../../src/shared/link/find/messages.ts';
import { talkRoot, type Meeting } from '../../../src/shared/link/find/roots.ts';
import { Asker, type AskerSpec } from '../../../src/shared/link/typed/asker.ts';
import { codeParts, digitsSecret, type Done, type Mine, type Sought } from '../../../src/shared/link/typed/proof.ts';
import { DIGITS, MOST_TAKES, TRIES, type Carrier } from '../../../src/shared/link/typed/rules.ts';
import { Taker, type TakerSpec } from '../../../src/shared/link/typed/taker.ts';
import { PAIRING_VECTORS } from '../../link-vectors/pairing.ts';
import { key, verify } from '../person/people.ts';
import { FakeTime, MINUTE, SECOND } from './find-net.ts';
import { fromHex } from './helpers.ts';

interface Vector {
  want: 'device' | 'person' | 'company'; kind: 'pc' | 'phone'; asker: string; taker: string; talk: { root: string };
  began: { place: string; digits?: string; value?: string; last43?: string; root: string; relayPlace: string; sought: { number: string; fingerprint: string; bind?: string } };
  reply: { asker: string; taker: string }; asks: Ask; takes: Take; steps: Record<string, string>; words: { from: 'asker' | 'taker'; word: Word }[];
}
interface Vectors {
  ceremonies: Vector[];
  wrong: { in: string; why: string; no: string; word: Word; sought?: { number: string } }[];
  digits: { askerY: string; takerY: string; digits: string; takerProofSent?: string; no: string }[];
}
const file = JSON.parse(PAIRING_VECTORS.committed()) as Vectors;

/** Everybody who knows a root hears everything under it. */
class Room {
  readonly time = new FakeTime();
  readonly said: { by: string; root: string; what: Word | Ask | Take }[] = [];
  private readonly ears = new Set<{ by: string; root: string; hear(what: Word | Ask | Take): void }>();
  /** Words that get lost on the way. */
  loses: (by: string, word: Word) => boolean = () => false;

  carrier(by: string, began: string): Carrier {
    const out = (root: string, what: Word | Ask | Take): void => {
      this.said.push({ by, root, what });
      if ('w' in what && this.loses(by, what)) return;
      this.time.timers.set(() => { for (const ear of this.ears) if (ear.root === root && ear.by !== by) ear.hear(structuredClone(what)); }, 20);
    };
    return {
      send: (body) => out(began, body),
      talk: (meeting, word, sign) => {
        const root = hex(meeting.root);
        const ear = { by, root, hear: (what: Word | Ask | Take) => { sign(); void word(what as Word); } };
        this.ears.add(ear);
        return { say: async (one) => { if (this.ears.has(ear)) out(root, one); return true; }, close: () => { this.ears.delete(ear); } };
      },
    };
  }
  listen(by: string, root: string, hear: (what: Ask | Take) => void): void { this.ears.add({ by, root, hear: hear as never }); }
  words(by: string): Word[] { return this.said.filter((one) => one.by === by && 'w' in one.what).map((one) => one.what as Word); }
}

const drawn = (keys: string[], q?: string): Fresh => ({
  x25519: () => { const next = keys.shift(); return next ? x25519FromSeed(fromHex(next)) : FRESH.x25519(); },
  bytes: (length) => (q ? fromHex(q) : FRESH.bytes(length)),
});
const secretOf = ({ digits, value, last43 }: Vector['began']): Bytes => own(digits ? digitsSecret(digits) : value ? fromHex(value) : codeParts(last43!)!.secret);
const soughtOf = ({ place, sought }: Vector['began']): Sought =>
  (place === 'qr' ? { fingerprint: own(fromHex(sought.fingerprint)) } : place === 'code' ? { bind: own(fromHex(sought.bind!)) } : { number: sought.number });
const wordOf = <W extends Word['w']>(one: Vector, w: W, from?: string): Extract<Word, { w: W }> =>
  one.words.find((line) => line.word.w === w && (!from || line.from === from))!.word as Extract<Word, { w: W }>;
const by = (want: string): Vector => file.ceremonies.find((one) => one.want === want)!;
/** Whether it has come, without waiting for it. */
const now = async <T>(promise: Promise<T>): Promise<T | 'open'> => Promise.race([promise, new Promise<'open'>((resolve) => { setImmediate(() => resolve('open')); })]);
const isIn = async (promise: Promise<{ ok: boolean }>): Promise<boolean> => { const end = await now(promise); return end !== 'open' && end.ok; };

function sides(one: Vector, room = new Room(), change: { asker?: Partial<AskerSpec>; taker?: Partial<TakerSpec>; free?: boolean } = {}) {
  const began: Meeting = { root: own(fromHex(one.began.root)), place: own(fromHex(one.began.relayPlace)) };
  const { root } = one.began;
  const kept: Done[] = [], admitted: Mine[] = [], backs: unknown[] = [], wrongs: number[] = [];
  const [mine, who, done] = [wordOf(one, 'mine'), wordOf(one, 'who'), wordOf(one, 'done', 'taker')];
  const back = one.words.find(({ from, word }) => from === 'asker' && word.w === 'done')?.word as Done | undefined;
  const { proof: _p, key: _k, sig: _s, joinSig: _j, w: _w, ...about } = mine;
  const { w: _d, ...answer } = done;
  const [askerKey, takerKey] = [key(one.asker), key(one.taker)];
  const asker = new Asker(
    { timers: room.time.timers, verify, fresh: change.free ? drawn([]) : drawn([one.reply.asker, one.steps.askerScalar!], one.asks.q) },
    room.carrier('asker', root),
    {
      want: one.want, kind: one.kind, place: one.began.place, began, secret: secretOf(one.began), sought: soughtOf(one.began),
      me: { key: askerKey.pub, sign: askerKey.sign }, about,
      keep: async (got) => { kept.push(got); return back; }, wrong: (left) => { wrongs.push(left); }, ...change.asker,
    },
  );
  room.listen('asker', root, (what) => { if ('t' in what && what.t === 'take') asker.heard(what); });
  const taker = (): Taker => new Taker(
    { timers: room.time.timers, verify, fresh: change.free ? drawn([]) : drawn([one.reply.taker, one.steps.takerScalar!]) },
    room.carrier('taker', root),
    {
      ask: room.said.find(({ by: from, what }) => from === 'asker' && 't' in what && what.t === 'ask')!.what as Ask, place: one.began.place, began,
      me: { key: takerKey.pub, sign: takerKey.sign }, id: who.id, chain: who.chain,
      admit: async (got) => { admitted.push(got); return answer; }, back: (note) => { backs.push(note); }, ...change.taker,
    },
  );
  return { room, asker, taker, kept, admitted, backs, wrongs, root };
}

for (const one of file.ceremonies) test(`the ceremony "${one.want}" of the vectors, word for word on both sides`, async () => {
  const { room, asker, taker, kept, admitted, backs } = sides(one);
  await room.time.advance(100);
  assert.deepEqual(room.said.map((said) => said.what), [one.asks]);
  const letsIn = taker();
  void letsIn.take(secretOf(one.began));
  await room.time.advance(2 * SECOND);
  assert.deepEqual(room.said.find(({ what }) => 't' in what && what.t === 'take')!.what, one.takes);
  assert.deepEqual(room.said.filter(({ what }) => 'w' in what).map(({ by: from, what }) => ({ from, word: what })), one.words);
  assert.deepEqual(await now(asker.end), { ok: true, taker: { id: wordOf(one, 'who').id, key: key(one.taker).pub } });
  assert.deepEqual(await now(letsIn.end), { ok: true, key: key(one.asker).pub });
  assert.deepEqual([kept.length, admitted.length, backs.length], [1, 1, one.want === 'person' ? 1 : 0]);
  await room.time.advance(MINUTE);
  assert.equal(room.said.filter(({ what }) => 't' in what && what.t === 'ask').length, 1, 'no ask after the right proof');
});

for (const bad of file.wrong) test(`not taken, ${bad.in}: ${bad.why}`, async () => {
  const one = by(bad.in);
  const room = new Room();
  const w = bad.word.w;
  // The side that sends the wrong word is the file itself.
  const from = w === 'mine' ? 'asker' : 'taker';
  const { asker, taker, kept, admitted, root } = sides(one, room, bad.sought ? { asker: { sought: bad.sought } } : {});
  await room.time.advance(100);
  const talk = own(fromHex(one.talk.root));
  const line = room.carrier(`file ${from}`, root).talk({ root: talk, place: talk }, async () => {}, () => {});
  const say = async (word: Word): Promise<void> => { void line.say(word); await room.time.advance(100); };
  if (from === 'taker') {
    room.carrier('file', root).send(one.takes);
    await room.time.advance(100);
    if (w !== 'who') await say(wordOf(one, 'who'));
    await say(bad.word);
    assert.deepEqual(await now(asker.end), w === 'who' ? 'open' : { ok: false, why: 'broken' });
    assert.equal(room.words('asker').some((word) => word.w === 'no' || (w === 'who' && word.w === 'mine')), false, 'it says nothing');
  } else {
    asker.stop();
    const letsIn = taker();
    void letsIn.take(secretOf(one.began));
    await room.time.advance(100);
    await say(wordOf(one, 'point'));
    await say(bad.word);
    assert.deepEqual(room.words('taker').at(-1), { w: 'no', why: bad.no === 'proof' ? 'wrong' : 'ended' });
    assert.deepEqual(await now(letsIn.end), bad.no === 'proof' ? 'open' : { ok: false, why: 'ended' });
    assert.equal(letsIn.left, bad.no === 'proof' ? TRIES - 1 : TRIES);
  }
  assert.deepEqual([kept.length, admitted.length], [0, 0]);
});

test('the wrong digits and the point of zeros of the vectors count as one try', async () => {
  const one = by('device');
  const talk = own(fromHex(one.talk.root));
  const taker = key(one.taker);
  for (const bad of file.digits) {
    const { room, asker, wrongs, root } = sides(one, new Room(), { asker: { secret: digitsSecret(bad.digits) } });
    await room.time.advance(100);
    room.carrier('file', root).send(one.takes);
    await room.time.advance(100);
    assert.deepEqual(room.words('asker'), [{ w: 'point', y: b64url(fromHex(bad.askerY)) }]);
    const y = b64url(fromHex(bad.takerY));
    const sig = taker.sign(`wf-who-v2|${one.asks.q}|${one.asks.rk}|${one.takes.ak}|${y}`);
    const proof = bad.takerProofSent ? { proof: b64url(fromHex(bad.takerProofSent)) } : {};
    void room.carrier('file taker', root).talk({ root: talk, place: talk }, async () => {}, () => {}).say({ ...wordOf(one, 'who'), y, sig, ...proof });
    await room.time.advance(100);
    assert.deepEqual([room.words('asker').at(-1), wrongs, await now(asker.end)], [{ w: 'no', why: 'wrong' }, [TRIES - 1], 'open']);
  }
});

test('a slip costs one of three: two wrong ones, then the right digits, and the proof holds', async () => {
  const { room, asker, taker, wrongs, admitted } = sides(by('device'), new Room(), { free: true });
  const right = by('device').began.digits!;
  await room.time.advance(100);
  const letsIn = taker();
  const lefts: number[] = [];
  for (const typed of ['0000', '9999']) {
    assert.notEqual(typed, right);
    const tried = letsIn.take(digitsSecret(typed));
    await room.time.advance(SECOND);
    assert.equal(await now(tried), false);
    lefts.push(letsIn.left);
  }
  assert.deepEqual([lefts, wrongs], [[2, 1], [2, 1]]);
  const tried = letsIn.take(digitsSecret(right));
  await room.time.advance(SECOND);
  assert.equal(await now(tried), true);
  assert.equal(admitted.length, 1);
  // The file's device list belongs to another pairing: the asker sees that and keeps nothing.
  assert.deepEqual(await now(asker.end), { ok: false, why: 'broken' });
});

test('the third wrong one ends the request on both sides, and a right one after it gets nothing', async () => {
  const { room, asker, taker, admitted } = sides(by('device'), new Room(), { free: true });
  await room.time.advance(100);
  const letsIn = taker();
  for (const typed of ['0000', '9999', '0001']) { void letsIn.take(digitsSecret(typed)); await room.time.advance(SECOND); }
  assert.deepEqual([await now(asker.end), await now(letsIn.end)], [{ ok: false, why: 'wrong' }, { ok: false, why: 'wrong' }]);
  assert.equal(await letsIn.take(digitsSecret(by('device').began.digits!)), false);
  assert.equal(admitted.length, 0);
});

test('nothing leaves the taker before the digits are typed, and nothing says who the asker is before a right proof', async () => {
  const one = by('company');
  const { room, asker, taker } = sides(one, new Room(), { free: true });
  await room.time.advance(100);
  const letsIn = taker();
  await room.time.advance(20 * SECOND);
  assert.deepEqual(room.said.filter(({ by: from }) => from === 'taker'), []);
  letsIn.stop();
  await room.time.advance(SECOND);
  assert.deepEqual(room.said.filter(({ by: from }) => from === 'taker'), []);
  assert.equal(JSON.stringify(room.said).includes(key(one.asker).pub), false);
  assert.equal(await now(asker.end), 'open');
  await room.time.advance(5 * MINUTE);
  assert.deepEqual(await now(asker.end), { ok: false, why: 'silent' });
});

test('strangers: false chains and their "no" leave the request open, eight at a time, and the right one still gets in', async () => {
  const one = by('company');
  const { room, asker, taker, kept, wrongs, root } = sides(one, new Room(), { free: true });
  const began: Meeting = { root: own(fromHex(root)), place: own(fromHex(one.began.relayPlace)) };
  await room.time.advance(100);
  const ask = room.said[0]!.what as Ask;
  const out = room.carrier('stranger', root);
  let points = 0;
  for (let i = 0; i < 100; i++) {
    const stranger = await FRESH.x25519();
    const meeting = await talkRoot(stranger.privateKey, fromB64url(ask.rk), fromHex(ask.q), began);
    const line = out.talk(meeting, async (word) => {
      if (word.w !== 'point') return;
      points++;
      void line.say(i % 2 ? { w: 'no', why: 'declined' } : { ...wordOf(one, 'who'), y: word.y });
    }, () => {});
    out.send({ t: 'take', q: ask.q, ak: b64url(stranger.pub) });
  }
  await room.time.advance(30);
  assert.ok(points <= MOST_TAKES, `${points} at once`);
  await room.time.advance(100);
  assert.equal(await now(asker.end), 'open');
  assert.deepEqual(wrongs, []);
  void taker().take(secretOf(one.began));
  await room.time.advance(40 * SECOND);
  assert.equal(await isIn(asker.end), true);
  assert.equal(kept.length, 1);
});

test('eight silent answers hold the places for 15 s only', async () => {
  const one = by('company');
  const { room, asker, taker, root } = sides(one, new Room(), { free: true });
  await room.time.advance(100);
  const ask = room.said[0]!.what as Ask;
  const out = room.carrier('stranger', root);
  for (let i = 0; i < MOST_TAKES; i++) out.send({ t: 'take', q: ask.q, ak: b64url((await FRESH.x25519()).pub) });
  await room.time.advance(100);
  void taker().take(secretOf(one.began));
  await room.time.advance(10 * SECOND);
  assert.equal(await now(asker.end), 'open');
  await room.time.advance(21 * SECOND);
  assert.equal(await isIn(asker.end), true);
});

test('a lost "done" comes again, and it is admitted once', async () => {
  const one = by('company');
  const { room, asker, taker, admitted, kept } = sides(one, new Room(), { free: true });
  await room.time.advance(100);
  let lost = 0;
  room.loses = (from, word) => from === 'taker' && word.w === 'done' && lost++ < 1;
  const letsIn = taker();
  void letsIn.take(secretOf(one.began));
  await room.time.advance(SECOND);
  assert.deepEqual([await isIn(letsIn.end), await now(asker.end)], [true, 'open']);
  await room.time.advance(MINUTE);
  assert.equal(await isIn(asker.end), true);
  assert.deepEqual([admitted.length, kept.length], [1, 1]);
});

test('somebody has to accept: no, giving up and too late each reach the other side', async () => {
  const one = by('company');
  const run = async (admit: TakerSpec['admit'], then: (asker: Asker, room: Room) => Promise<void>): Promise<unknown[]> => {
    const { room, asker, taker } = sides(one, new Room(), { free: true, taker: { admit } });
    await room.time.advance(100);
    const letsIn = taker();
    void letsIn.take(secretOf(one.began));
    await room.time.advance(SECOND);
    await then(asker, room);
    return [await now(asker.end), await now(letsIn.end)];
  };
  const no = (why: string) => ({ ok: false, why });
  assert.deepEqual(await run(async () => 'declined', async () => {}), [no('declined'), no('declined')]);
  assert.deepEqual(await run(() => new Promise(() => {}), async (asker, room) => { asker.stop(); await room.time.advance(SECOND); }), [no('stopped'), no('ended')]);
  assert.deepEqual(await run(() => new Promise(() => {}), async (_, room) => { await room.time.advance(5 * MINUTE); }), [no('late'), no('late')]);
});

test('a device that a list here knows as removed is passed over like a stranger', async () => {
  const one = by('company');
  const { room, asker, taker } = sides(one, new Room(), { free: true, asker: { removed: () => true } });
  await room.time.advance(100);
  void taker().take(secretOf(one.began));
  await room.time.advance(SECOND);
  assert.equal(room.words('asker').some(({ w }) => w === 'mine' || w === 'no'), false);
  assert.equal(await now(asker.end), 'open');
});

test('a person types four digits', () => { assert.equal(DIGITS, 4); });
