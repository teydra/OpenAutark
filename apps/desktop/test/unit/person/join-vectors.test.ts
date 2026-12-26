// The committed test cases of joining a My ID (test/link-vectors/person-join-v1.json) are what the PC's code does today. A few values
// are worked out here a second time with nothing but node:crypto, by the text of the design, and the two sides of a whole talk are
// held against each other: a mistake of the PC must not go into the apps for Android and iPhone by way of this file.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCipheriv, createDecipheriv, createHash, createHmac, createPrivateKey, createPublicKey, diffieHellman, hkdfSync, verify, type KeyObject } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { JOIN_VECTORS_FILE, joinVectors } from '../../link-vectors/person-join.ts';

const text = readFileSync(JOIN_VECTORS_FILE, 'utf8');
const file = JSON.parse(text);
type Word = { e?: string; text: string; c: string };
type Step = Partial<Word> & { from?: string; asks?: string; out?: { to?: Record<string, Array<Partial<Word>>> } };
type Talk = { name: string; side: string; me?: string; inside: number[]; guards?: string; draws: Record<string, { request?: string; x25519?: string[]; r?: string[] }>; steps: Step[] };
const talks: Talk[] = file.talks;
const raw = (b64url: string): Buffer => Buffer.from(b64url, 'base64url');
/** Keys from their 32 bytes: the fixed bytes before them are what every such key file begins with. */
const boxSecret = (hex: string): KeyObject => createPrivateKey({ key: Buffer.concat([Buffer.from('302e020100300506032b656e04220420', 'hex'), Buffer.from(hex, 'hex')]), format: 'der', type: 'pkcs8' });
const boxPublic = (pub: string): KeyObject => createPublicKey({ key: Buffer.concat([Buffer.from('302a300506032b656e032100', 'hex'), raw(pub)]), format: 'der', type: 'spki' });
const signer = (pub: string): KeyObject => createPublicKey({ key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), raw(pub)]), format: 'der', type: 'spki' });
const publicOf = (hex: string): string => createPublicKey(boxSecret(hex)).export({ format: 'jwk' }).x!;

/** The two keys of a talk by 8.2: the words of the new device, and those of the old one, which drew `r` for this talk. */
function keysOf(secret: string, theirs: string, e: string, box: string, r: Buffer): { toOld: Buffer; toNew: Buffer } {
  const shared = diffieHellman({ privateKey: boxSecret(secret), publicKey: boxPublic(theirs) });
  const okm = Buffer.from(hkdfSync('sha256', shared, Buffer.concat([raw(e), raw(box)]), 'wf-my-id-ask-v1', 64));
  return { toOld: okm.subarray(0, 32), toNew: Buffer.from(hkdfSync('sha256', okm.subarray(32), r, 'wf-my-id-talk-v1', 32)) };
}
const NONE = Buffer.alloc(0);
/** What the old device says first: `r`, and the sealed bytes behind it. */
const parted = (c: string): { r: Buffer; rest: string } => ({ r: raw(c).subarray(0, 32), rest: raw(c).subarray(32).toString('base64url') });
function nonceOf(counter: number): Buffer { const nonce = Buffer.alloc(12); nonce.writeBigUInt64BE(BigInt(counter), 4); return nonce; }
function opened(key: Buffer, counter: number, c: string): string {
  const bytes = raw(c);
  const open = createDecipheriv('aes-256-gcm', key, nonceOf(counter)).setAuthTag(bytes.subarray(-16));
  return Buffer.concat([open.update(bytes.subarray(0, -16)), open.final()]).toString('utf8');
}

test('the committed file is what the code gives today, to the letter, and small enough to read', async () => {
  assert.equal(await joinVectors(), text);
  assert.ok(text.length < 220_000);
});

test('no two cases of a group and side have the same name, and those that guard something are many', () => {
  const marks = { stranger: 0, 'locked-out': 0, cut: 0 } as Record<string, number>;
  for (const group of ['sealed', 'code', 'near', 'answers', 'calls', 'talks', 'here', 'asking', 'rounds', 'desk', 'later']) {
    const names = file[group].map((one: Talk) => `${one.side}: ${one.name}`);
    assert.equal(new Set(names).size, names.length, group);
    for (const { guards } of file[group]) if (guards) marks[guards]!++;
  }
  assert.ok(marks.stranger! >= 5 && marks['locked-out']! >= 5 && marks.cut! >= 3, JSON.stringify(marks));
});

test('one talk told from both sides: what one device gets is letter by letter what the other one sent', () => {
  const sent = (talk: Talk): Array<Partial<Word>> => talk.steps.flatMap(({ out }) => Object.values(out?.to ?? {}).flat()).filter(({ c }) => c);
  const got = (talk: Talk): Array<Partial<Word>> => talk.steps.filter(({ c }) => c);
  const short = ({ e, text: says, c }: Partial<Word>): string => JSON.stringify([e, says, c]);
  let both = 0;
  for (const one of talks.filter(({ side }) => side !== 'old')) {
    const other = talks.find(({ name, side }) => side === 'old' && name === one.name);
    if (!other) continue;
    both++;
    assert.deepEqual(one.draws, other.draws, one.name);
    for (const [from, to] of [[one, other], [other, one]] as const) {
      const words = sent(from).map(short);
      assert.ok(got(to).length > 0, one.name);
      for (const word of got(to)) assert.ok(words.includes(short(word)), `${one.name}: ${to.side} gets what nobody sent: ${word.text}`);
    }
  }
  assert.equal(both, 6);
});

test('second way: the sealed words of both directions, before and after the change to the keys of the proof', () => {
  const { box, x25519, e, toOld, toNew } = file.sealing;
  const r = Buffer.from(file.sealing.r, 'hex');
  assert.equal(publicOf(x25519), e);
  assert.equal(publicOf(file.boxes[box].seed), file.boxes[box].pub);
  const first = keysOf(x25519, file.boxes[box].pub, e, file.boxes[box].pub, r);
  assert.deepEqual(keysOf(file.boxes[box].seed, e, e, file.boxes[box].pub, r), first, 'both sides come to the same keys');
  let words = 0;
  for (const one of file.sealed.slice(0, 2)) { // the whole beginning of a talk, once from each side
    let now = first;
    const count = { toOld: 0, toNew: 0 };
    for (const step of one.steps) {
      if (step.changes) { now = { toOld: Buffer.from(toOld, 'hex'), toNew: Buffer.from(toNew, 'hex') }; count.toOld = count.toNew = 0; continue; }
      const way = (one.side === 'new') === Boolean(step.says) ? 'toOld' : 'toNew';
      let c: string = step.c ?? step.out[0].c;
      if (now === first && way === 'toNew' && !count.toNew) { assert.deepEqual(parted(c).r, r, one.name); c = parted(c).rest; }
      assert.deepEqual(JSON.parse(opened(now[way], count[way]++, c)), step.says ?? step.gets, one.name);
      words++;
    }
  }
  assert.equal(words, 12);
});

test('second way: every first word of a whole talk opens with the key of the device it is for', () => {
  let words = 0;
  for (const talk of talks.filter(({ side }) => side !== 'old')) {
    for (const { out } of talk.steps) for (const [to, all] of Object.entries(out?.to ?? {})) for (const { e, text: says, c } of all) {
      if (!e) continue;
      assert.ok(talk.draws[to]!.x25519!.some((one) => publicOf(one) === e), talk.name);
      const { seed, pub } = file.boxes[to];
      assert.equal(opened(keysOf(seed, e, e, pub, NONE).toOld, 0, c!), says, talk.name);
      const word = JSON.parse(says!);
      if (word.again) assert.ok(verify(null, Buffer.from(`wf-my-id-list-v1|${file.keys.R.pub}|${file.keys[to].pub}|${word.again.key}|${e}`), signer(word.again.key), raw(word.again.sig)), talk.name);
      else assert.equal(word.ask.request, Buffer.from(talk.draws[to]!.request!, 'hex').toString('base64url'), talk.name);
      words++;
    }
  }
  assert.ok(words >= 12, String(words));
});

test('second way: what the old device says first has its r in front, and every talk has keys of its own', () => {
  let words = 0;
  for (const talk of talks.filter(({ side }) => side === 'old')) {
    const { seed, pub } = file.boxes[talk.me!];
    const drawn = talk.draws[`${talk.me} old`]!.r!.map((r) => Buffer.from(r, 'hex'));
    assert.equal(new Set(drawn.map(String)).size, talk.steps.filter(({ asks }) => asks).length, talk.name);
    const waits = new Map<string, { e: string; r: Buffer }>();
    for (const { asks, e, out } of talk.steps) {
      if (asks) waits.set(asks, { e: e!, r: drawn.shift()! });
      for (const [to, all] of Object.entries(out?.to ?? {})) {
        const [one, first] = [waits.get(to), all.find(({ c }) => c)];
        if (!one || !first) continue;
        waits.delete(to);
        assert.deepEqual(parted(first.c!).r, one.r, talk.name);
        assert.equal(opened(keysOf(seed, one.e, one.e, pub, one.r).toNew, 0, parted(first.c!).rest), first.text, talk.name);
        words++;
      }
    }
  }
  assert.equal(words, 9);
});

test('second way: the check values on the own network', () => {
  const tag = (number: string, says: string): string => createHmac('sha256', number).update(`wf-my-id-near-v1|${says}`).digest('base64url');
  const { number, hears, answers } = file.answers[0];
  const [asked, answer] = [JSON.parse(hears), JSON.parse(answers)];
  assert.equal(asked.m, tag(number, `w|${asked.n}`));
  assert.equal(answer.m, tag(number, `h|${asked.n}|${answer.p}`));
  const call = new URL(file.calls[0].call, 'http://device');
  assert.equal(call.searchParams.get('m'), tag(file.calls[0].number, `ask|${call.searchParams.get('n')}`));
  assert.deepEqual([file.calls[0].opens, file.calls[1].opens], [true, false]);
});

test('second way: the code to scan of the design, byte by byte', () => {
  const bytes = Buffer.concat([
    Buffer.from([1]), Buffer.from([0x00, 0xbc, 0x61, 0x4f]), Buffer.from(Array.from({ length: 32 }, (_, at) => at)), Buffer.from(Array.from({ length: 16 }, (_, at) => 0xf0 + at)),
    Buffer.from([192, 168, 1, 20, 47815 >> 8, 47815 & 255, 10, 0, 0, 7, 1024 >> 8, 1024 & 255]),
  ]);
  assert.equal(bytes.readUInt32BE(1), 12_345_679);
  assert.equal(file.code[0].text, `https://openautark.com/my-id/#id1.${bytes.toString('base64url')}.id`);
  assert.equal(file.code[0].text, 'https://openautark.com/my-id/#id1.AQC8YU8AAQIDBAUGBwgJCgsMDQ4PEBESExQVFhcYGRobHB0eH_Dx8vP09fb3-Pn6-_z9_v_AqAEUuscKAAAHBAA.id');
});

test('second way: a list in parts, sealed here part by part', () => {
  const { box, x25519, e } = file.sealing;
  const r = Buffer.from(file.sealing.r, 'hex');
  const { toNew } = keysOf(x25519, file.boxes[box].pub, e, file.boxes[box].pub, r);
  const one = file.sealed.find(({ name }: Talk) => name === 'a list goes in parts, and the next word goes on counting') ?? assert.fail('no such case');
  const { list: { times, of }, card } = one.steps[0].says;
  const whole = JSON.stringify({ t: 'list', list: of.repeat(times), card });
  const parts = Array.from({ length: Math.ceil(whole.length / 7000) }, (_, at) => whole.slice(at * 7000, (at + 1) * 7000));
  assert.deepEqual(one.steps[0].out.map(({ c }: { c: object }) => c), parts.map((part, at) => {
    const seal = createCipheriv('aes-256-gcm', toNew, nonceOf(at));
    const c = Buffer.concat([at ? NONE : r, seal.update(JSON.stringify({ part, ...(at === parts.length - 1 ? { last: true } : {}) })), seal.final(), seal.getAuthTag()]).toString('base64url');
    return { length: c.length, sha256: createHash('sha256').update(c).digest('hex') };
  }));
  assert.equal(opened(toNew, parts.length, one.steps[1].out[0].c), JSON.stringify(one.steps[1].says));
});
