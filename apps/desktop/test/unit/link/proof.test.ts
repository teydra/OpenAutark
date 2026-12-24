// The two-digit proof ("My ID", 23.12.2026): CPace as draft-irtf-cfrg-cpace-21 publishes it, the map against @noble/curves,
// and shared/link/digit-proof.ts as somebody between the two devices meets it: he may change, drop, repeat and mix every
// message, and a wrong try has to stay one guess that tells nothing. Android (apps/android/test/relay/ProofVectorsTest.java)
// and Swift (apps/ios/Tests/CoreTests/ProofVectorTests.swift) run the same file, test/link-vectors/proof-v1.json.
// Owns: these assertions. Never: a network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { _map_to_curve_elligator2_curve25519 as nobleMap, ed25519 } from '@noble/curves/ed25519.js';
import { committedVectors, exchange, fixedFresh, proofVectors, PROOF_INPUTS, PROOF_VECTORS_FILE, vectorsText, type Fixed } from '../../link-vectors/proof.ts';
import { fromHex } from './helpers.ts';
import { b64url, fromB64url, hex, utf8 } from '../../../src/shared/bytes.ts';
import { generator, generatorString, lvCat, sessionKey } from '../../../src/shared/link/cpace.ts';
import { notAllZero, sha512, x25519, x25519FromSeed, type Fresh } from '../../../src/shared/link/crypto.ts';
import { elligator2 } from '../../../src/shared/link/elligator.ts';
import { DigitRequest, hearAsk, newDigits, NoMatch, type ProofAnswer, type ProofAsk } from '../../../src/shared/link/digit-proof.ts';

const { draft } = committedVectors();
const hash = (text: string): Uint8Array<ArrayBuffer> => new Uint8Array(createHash('sha256').update(text).digest());
const key = (text: string): string => b64url(hash(text));
const typed = PROOF_INPUTS['typed 47'];
const scan = PROOF_INPUTS['scanned 93'];
const noMatch = { name: 'NoMatch', message: 'no match' };
const over = { message: 'this request is over' };

/** The new device's request, and what the old device makes of a (changed) ask. */
const requestOf = (v: Fixed, scalar = v.newScalar): DigitRequest => new DigitRequest({ digits: v.digits, root: v.root, key: v.newKey, scanned: v.scanned }, fixedFresh(scalar, v.request));
const hear = (v: Fixed, ask: unknown) => hearAsk(ask, { root: v.root, key: v.oldKey, scanned: v.scanned }, fixedFresh(v.oldScalar));

// ------------------------------------------------------------------ the draft

test('the code gives exactly the committed vectors (regenerate with node test/link-vectors/proof.ts)', async () => {
  assert.equal(vectorsText(await proofVectors(draft)), readFileSync(PROOF_VECTORS_FILE, 'utf8'));
});

test('the draft\'s generator (B.1.1)', async () => {
  const g = draft.generator as Record<string, string>;
  const [prs, ci, sid] = [g.PRS, g.CI, g.sid].map(fromHex);
  const text = generatorString(prs, ci, sid);
  assert.equal(hex(text), g['generator_string(G.DSI,PRS,CI,sid,H.s_in_bytes)']);
  const hashed = (await sha512(text)).slice(0, 32);
  assert.equal(hex(hashed), g['hash generator string']);
  assert.equal(hex(elligator2(hashed)), g['generator g']);
  assert.equal(hex(elligator2(fromHex(g['decoded field element of 255 bits']))), g['generator g'], 'the highest bit does not count');
  assert.equal(hex(await generator(prs, ci, sid)), g['generator g']);
});

test('the draft\'s whole exchange (B.1.2 to B.1.5): both points, and the same session key on both sides', async () => {
  const x = Object.fromEntries(Object.entries(draft.exchange).map(([name, value]) => [name, fromHex(value)]));
  const g = await generator(x.PRS, x.CI, x.sid);
  assert.equal(hex(g), draft.exchange.g);
  const [a, b] = [await x25519FromSeed(x.ya), await x25519FromSeed(x.yb)];
  assert.equal(hex(await x25519(a.privateKey, g)), draft.exchange.Ya);
  assert.equal(hex(await x25519(b.privateKey, g)), draft.exchange.Yb);
  assert.equal(hex(await x25519(a.privateKey, x.Yb)), draft.exchange.K);
  const said = [{ y: x.Ya, ad: x.ADa }, { y: x.Yb, ad: x.ADb }] as const;
  assert.equal(hex(await sessionKey(a.privateKey, x.Yb, x.sid, ...said)), draft.exchange.ISK_IR);
  assert.equal(hex(await sessionKey(b.privateKey, x.Ya, x.sid, ...said)), draft.exchange.ISK_IR);
});

test('the draft\'s low-order points (B.1.10): the ones with an all-zero result end the exchange, the others give the draft\'s value', async () => {
  const { privateKey } = await x25519FromSeed(fromHex(draft.lowOrder.s));
  let refused = 0;
  for (const point of draft.lowOrder.points) {
    if (/^0+$/.test(point.result)) {
      refused++;
      await assert.rejects(sessionKey(privateKey, fromHex(point.u), new Uint8Array(16), { y: fromHex(point.u), ad: utf8('new') }, { y: fromHex(point.u), ad: utf8('old') }), point.name);
    } else assert.equal(hex(await x25519(privateKey, fromHex(point.u))), point.result, point.name);
  }
  assert.deepEqual([refused, draft.lowOrder.points.length], [7, 12]);
});

test('an all-zero X25519 result is refused by our own check too, any other comes back as it is', () => {
  assert.throws(() => notAllZero(new Uint8Array(32)), /weak key/);
  for (const at of [0, 31]) {
    const result = new Uint8Array(32);
    result[at] = 1;
    assert.equal(notAllZero(result), result);
  }
});

test('lengths of 128 and more take two bytes, so two different lists never give the same text', () => {
  assert.equal(hex(lvCat(new Uint8Array(127)).slice(0, 2)), '7f00');
  assert.equal(hex(lvCat(new Uint8Array(128)).slice(0, 2)), '8001');
  assert.equal(hex(lvCat(new Uint8Array(300)).slice(0, 2)), 'ac02');
  assert.notEqual(hex(lvCat(utf8('4'), utf8('7'))), hex(lvCat(utf8('47'), new Uint8Array(0))));
});

// ------------------------------------------------------------------ the map

const Fp = ed25519.Point.Fp;
const P = Fp.ORDER;
const A = 486_662n;
const littleEndian = (bytes: Uint8Array): bigint => BigInt(`0x${hex(Uint8Array.from(bytes).reverse())}`);
/** u is on the curve when u^3 + A u^2 + u is a square. */
const onCurve = (u: bigint): boolean => { const v2 = Fp.create(u * Fp.create(u * u + A * u + 1n)); return v2 === 0n || Fp.pow(v2, (P - 1n) / 2n) === 1n; };
const nobleU = (bytes: Uint8Array): bigint => { const { xMn, xMd } = nobleMap(Fp.create(littleEndian(bytes) & ((1n << 255n) - 1n))); return Fp.mul(xMn, Fp.inv(xMd)); };

test('the map is the one of @noble/curves, for the edges of the field and 400 more values, and always gives a point on the curve', () => {
  const inputs = [...committedVectors().map.map((row) => fromHex(row.in)), ...Array.from({ length: 400 }, (_, i) => hash(`the map ${i}`))];
  for (const input of inputs) {
    const out = elligator2(input);
    const u = littleEndian(out);
    assert.equal(u, nobleU(input), hex(input));
    assert.ok(u < P && onCurve(u), hex(input));
  }
  for (const length of [0, 31, 33]) assert.throws(() => elligator2(new Uint8Array(length)));
});

// ------------------------------------------------------------------ the exchange

test('the same digits: both sides end with the same keys and the same join, and it is new every time', async () => {
  for (const v of [typed, scan]) {
    const { atNew, atOld } = await exchange(v);
    assert.deepEqual([hex(atNew.send), hex(atNew.receive), atNew.join, atNew.peer], [hex(atOld.receive), hex(atOld.send), atOld.join, v.oldKey]);
    assert.equal(atOld.peer, v.newKey);
    assert.notEqual(hex(atNew.send), hex(atNew.receive));
    assert.match(atNew.join, /^[A-Za-z0-9_-]{22}$/);
  }
  const seen = new Set<string>();
  for (let i = 0; i < 20; i++) {
    const asked = await new DigitRequest({ digits: '47', root: typed.root, key: typed.newKey }).to(typed.oldKey);
    const { answer, finish } = await (await hearAsk(asked.ask, { root: typed.root, key: typed.oldKey }))!.answer('47');
    const { end, proven } = await asked.check(answer);
    assert.equal((await finish(end)).join, proven.join);
    for (const value of [asked.ask.y, asked.ask.request, answer.y, answer.proof, end.proof, proven.join]) seen.add(value);
  }
  assert.equal(seen.size, 120, 'the same digits never look the same on the line');
});

test('wrong digits: the new device sees it in the answer, sends nothing, and is closed', async () => {
  const request = requestOf(typed);
  const asked = await request.to(typed.oldKey);
  const { answer, finish } = await (await hear(typed, asked.ask))!.answer('74');
  await assert.rejects(asked.check(answer), noMatch);
  assert.equal(request.closed, true);
  await assert.rejects(finish({ proof: b64url(new Uint8Array(32)) }), noMatch);
});

test('of the 100 pairs exactly the right one gets in, on both sides', async () => {
  const digits = Array.from({ length: 100 }, (_, n) => String(n).padStart(2, '0'));
  const right: string[] = [];
  for (const guess of digits) {
    const asked = await requestOf(typed).to(typed.oldKey);
    const { answer } = await (await hear(typed, asked.ask))!.answer(guess);
    await asked.check(answer).then(() => right.push(`new ${guess}`), (e: Error) => assert.equal(e.message, 'no match'));
  }
  // The old device: a cheat who made the ask himself and guesses. He can tell from the answer whether he was right, and that
  // is his one guess: a wrong one leaves him without a proof to send.
  for (const guess of digits) {
    const cheat = await requestOf({ ...typed, digits: guess }).to(typed.oldKey);
    const { answer, finish } = await (await hear(typed, cheat.ask))!.answer(typed.digits);
    const end = await cheat.check(answer).then((done) => done.end, () => ({ proof: answer.proof }));
    await finish(end).then(() => right.push(`old ${guess}`), (e: Error) => assert.equal(e.message, 'no match'));
  }
  assert.deepEqual(right, ['new 47', 'old 47']);
});

test('everything bound in: another root key, device key, request or scanned value on one side, and neither side is content', async () => {
  const other = hash('something else').slice(0, 16);
  const cases: Array<[string, Fixed, (ask: ProofAsk) => ProofAsk, Partial<Fixed>]> = [
    ['the root key', typed, (ask) => ask, { root: key('another root') }],
    ['the old device\'s key', typed, (ask) => ask, { oldKey: key('another old device') }],
    ['the new device\'s key', typed, (ask) => ({ ...ask, key: key('another new device') }), {}],
    ['the request', typed, (ask) => ({ ...ask, request: b64url(other) }), {}],
    ['the point', typed, (ask) => ({ ...ask, y: b64url(elligator2(hash('another point'))) }), {}],
    ['the sign that it was scanned, taken away', scan, ({ key: k, request, y }) => ({ key: k, request, y }), {}],
  ];
  for (const [what, v, change, atOld] of cases) {
    const asked = await requestOf(v).to(v.oldKey);
    const { answer, finish } = await (await hear({ ...v, ...atOld }, change(asked.ask)))!.answer(v.digits);
    await assert.rejects(asked.check(answer), noMatch, `${what}: the new device`);
    // and the old device takes no proof of the new one: here the one it would send if it did not check
    const own = await exchange(v);
    await assert.rejects(finish(own.end), noMatch, `${what}: the old device`);
  }
});

test('a scanned request that does not prove the value on this screen is dropped before it rings', async () => {
  const { ask } = await requestOf(scan).to(scan.oldKey);
  assert.equal((await hear(scan, ask))!.scanned, true);
  assert.equal((await hear(typed, (await requestOf(typed).to(typed.oldKey)).ask))!.scanned, false);
  for (const [what, changed, at] of [
    ['another code', ask, { ...scan, scanned: hash('another code').slice(0, 16) }],
    ['a device that shows no code', ask, { ...scan, scanned: undefined }],
    ['another request', { ...ask, request: b64url(new Uint8Array(16)) }, scan],
    ['another point', { ...ask, y: b64url(elligator2(hash('x'))) }, scan],
    ['another new device', { ...ask, key: key('x') }, scan],
    ['another old device', ask, { ...scan, oldKey: key('x') }],
    ['another person', ask, { ...scan, root: key('x') }],
    ['a made-up mark', { ...ask, mark: b64url(new Uint8Array(32)) }, scan],
  ] as Array<[string, ProofAsk, Fixed]>) assert.equal(await hear(at, changed), undefined, what);
});

test('a request typed by hand still works on a device that shows a code', async () => {
  const asked = await requestOf(typed).to(typed.oldKey);
  const heard = (await hear({ ...typed, scanned: scan.scanned }, asked.ask))!;
  assert.equal(heard.scanned, false);
  const { answer, finish } = await heard.answer('47');
  await finish((await asked.check(answer)).end);
});

test('a message sent back to its sender is no proof, also when both sides have the same point', async () => {
  const v = { ...typed, oldScalar: typed.newScalar };
  const asked = await requestOf(v).to(v.oldKey);
  const { answer, finish } = await (await hear(v, asked.ask))!.answer(v.digits);
  assert.equal(answer.y, asked.ask.y, 'the case this is about');
  const right = await exchange(v);
  assert.notEqual(right.end.proof, right.answer.proof);
  await assert.rejects(finish({ proof: answer.proof }), noMatch, 'its own proof back to the old device');
  await assert.rejects(asked.check({ y: asked.ask.y, proof: right.end.proof }), noMatch, 'its own proof back to the new device');
  // its own point alone: he has no session key, so there is nothing right he could send with it
  const again = await requestOf(v).to(v.oldKey);
  await assert.rejects(again.check({ y: again.ask.y, proof: again.ask.y }), noMatch);
});

test('a point changed on the way so that both sides still calculate the same: its bytes are bound in, so it is no match', async () => {
  const high = (y: string): string => { const bytes = fromB64url(y); bytes[31] |= 0x80; return b64url(bytes); }; // X25519 does not look at this bit
  const right = await exchange(typed);
  const first = await requestOf(typed).to(typed.oldKey);
  const { answer, finish } = await (await hear(typed, { ...first.ask, y: high(first.ask.y) }))!.answer('47');
  assert.equal(answer.y, right.answer.y);
  await assert.rejects(first.check(answer), noMatch, 'in the ask: the new device');
  await assert.rejects(finish(right.end), noMatch, 'in the ask: the old device');
  const second = await requestOf(typed).to(typed.oldKey);
  await assert.rejects(second.check({ ...right.answer, y: high(right.answer.y) }), noMatch, 'in the answer');
});

test('points that give everybody the same key are refused on both sides', async () => {
  for (const point of draft.lowOrder.points.filter((p) => /^0+$/.test(p.result))) {
    const y = b64url(fromHex(point.u));
    const asked = await requestOf(typed).to(typed.oldKey);
    await assert.rejects(asked.check({ y, proof: y }), noMatch, `${point.name} to the new device`);
    const heard = (await hear(typed, { ...asked.ask, y }))!;
    await assert.rejects(heard.answer('47'), noMatch, `${point.name} to the old device`);
  }
});

test('a wrong answer closes the request for every device, also when several come together', async () => {
  const request = new DigitRequest({ digits: '47', root: typed.root, key: typed.newKey });
  const peers = ['a', 'b', 'c', 'd'].map(key);
  const asked = await Promise.all(peers.map((peer) => request.to(peer)));
  const answers = await Promise.all(asked.map(async (one, i) => (await (await hearAsk(one.ask, { root: typed.root, key: peers[i] }))!.answer(['12', '34', '47', '56'][i])).answer));
  const got = await Promise.allSettled(asked.map((one, i) => one.check(answers[i])));
  assert.deepEqual(got.map((one) => (one.status === 'rejected' ? (one.reason as Error).message : 'in')), ['no match', over.message, over.message, over.message]);
  await assert.rejects(request.to(peers[0]), over);
});

test('two devices that both know the digits: both are given back, so that the caller can take none', async () => {
  const request = new DigitRequest({ digits: '47', root: typed.root, key: typed.newKey });
  const peers = [key('a'), key('b')];
  const asked = await Promise.all(peers.map((peer) => request.to(peer)));
  const got = await Promise.all(asked.map(async (one, i) => one.check((await (await hearAsk(one.ask, { root: typed.root, key: peers[i] }))!.answer('47')).answer)));
  assert.deepEqual(got.map((one) => one.proven.peer), peers);
  assert.notEqual(got[0].proven.join, got[1].proven.join);
});

test('everything counts once: an answer, typed digits, an end; and a closed request gives nothing more', async () => {
  const asked = await requestOf(typed).to(typed.oldKey);
  const heard = (await hear(typed, asked.ask))!;
  const { answer, finish } = await heard.answer('47');
  await assert.rejects(heard.answer('47'), over);
  const { end } = await asked.check(answer);
  await assert.rejects(asked.check(answer), over);
  await assert.rejects(finish({ proof: b64url(new Uint8Array(32)) }), noMatch);
  await assert.rejects(finish(end), over, 'a wrong end was the only one');

  const request = requestOf(typed);
  const late = await request.to(typed.oldKey);
  const both = await (await hear(typed, late.ask))!.answer('47');
  const running = late.check(both.answer);
  await Promise.resolve();
  request.close();
  await assert.rejects(running, 'closed while the check ran');
  const closing = (await hear(typed, late.ask))!;
  const open = await closing.answer('47');
  closing.close();
  await assert.rejects(open.finish(end), over, 'closed between the digits and the end');
  const stopped = requestOf(typed);
  const asking = stopped.to(typed.oldKey);
  await Promise.resolve();
  stopped.close();
  await assert.rejects(asking, over, 'closed on the new device while the ask is calculated');
  const shut = (await hear(typed, late.ask))!;
  shut.close();
  await assert.rejects(shut.answer('47'), over);
  const cancelled = (await hear(typed, late.ask))!;
  const answering = cancelled.answer('47');
  await Promise.resolve();
  cancelled.close();
  await assert.rejects(answering, over, 'closed on the old device while the answer is calculated');
});

test('messages of any other shape: no request, or no match, and nothing about why', async () => {
  const { ask } = await requestOf(typed).to(typed.oldKey);
  const y = fromB64url(ask.y);
  const other = `${ask.key.slice(0, -1)}${String.fromCharCode(ask.key.charCodeAt(42) + 1)}`; // the same 32 bytes, spelled in another way
  assert.equal(hex(fromB64url(other)), hex(fromB64url(ask.key)));
  for (const bad of [undefined, null, 7, 'ask', [], {}, { ...ask, key: undefined }, { ...ask, key: 'x' }, { ...ask, key: other }, { ...ask, key: `${ask.key}=` }, { ...ask, y: undefined }, { ...ask, y: `${ask.y} ` },
    { ...ask, y: b64url(y.slice(1)) }, { ...ask, request: b64url(y) }, { ...ask, request: 5 }, { ...ask, mark: null }, { ...ask, mark: '' }]) assert.equal(await hear({ ...typed, scanned: scan.scanned }, bad), undefined, JSON.stringify(bad));
  const { answer } = await exchange(typed);
  for (const bad of [undefined, null, 'x', {}, { ...answer, y: undefined }, { ...answer, proof: undefined }, { ...answer, proof: '' }, { ...answer, proof: b64url(fromB64url(answer.proof).slice(0, 31)) }, { ...answer, proof: [answer.proof] }] as unknown[]) {
    const request = requestOf(typed);
    await assert.rejects((await request.to(typed.oldKey)).check(bad), noMatch, JSON.stringify(bad));
    assert.equal(request.closed, true);
  }
  for (const digits of ['', '4', '047', '4a', ' 7', '٤٧', '47\n', 47 as unknown as string]) {
    assert.throws(() => new DigitRequest({ digits, root: typed.root, key: typed.newKey }), /two digits/);
    await assert.rejects((await hear(typed, ask))!.answer(digits), /two digits/);
  }
  assert.throws(() => new DigitRequest({ digits: '47', root: 'x', key: typed.newKey }), /bad key/);
  await assert.rejects(new DigitRequest({ digits: '47', root: typed.root, key: typed.newKey }).to('x'), /bad key/);
  assert.throws(() => new DigitRequest({ digits: '47', root: typed.root, key: typed.newKey, scanned: new Uint8Array(15) }), /bad scanned value/);
  await assert.rejects(hearAsk(ask, { root: typed.root, key: typed.oldKey, scanned: new Uint8Array(0) }), /bad scanned value/);
});

// ------------------------------------------------------------------ what the line shows

test('all 100 pairs: every point on the line lies in the one group that every pair of digits generates, and the bits are even', async () => {
  // A point Y = s * g says nothing about g when all generators span the same group: for every other pair there is an s that
  // gives the same Y. A generator beside the curve, or with a part of small order left in Y, would break exactly this.
  const inGroup = (y: string): boolean => {
    const u = littleEndian(fromB64url(y));
    if (u === 0n || u >= P || !onCurve(u)) return false;
    const edwards = Fp.toBytes(Fp.mul(u - 1n, Fp.inv(u + 1n))); // the same point in the Edwards form (RFC 7748, 4.1)
    const point = ed25519.Point.fromBytes(edwards);
    return !point.is0() && point.isTorsionFree();
  };
  const rounds = 4;
  const places = new Array<number>(1024).fill(0);
  const shapes = new Set<string>();
  for (let n = 0; n < 100; n++) {
    const digits = String(n).padStart(2, '0');
    let ones = 0;
    for (let round = 0; round < rounds; round++) {
      const v: Fixed = { ...typed, digits, request: hash(`request ${n} ${round}`).slice(0, 16), newScalar: hash(`new ${n} ${round}`), oldScalar: hash(`old ${n} ${round}`) };
      const { ask, answer, end } = await exchange(v);
      assert.ok(inGroup(ask.y) && inGroup(answer.y), `${digits}, round ${round}`);
      shapes.add(JSON.stringify([Object.keys(ask), ask.y.length, Object.keys(answer), answer.y.length, answer.proof.length, Object.keys(end), end.proof.length]));
      const line = [ask.y, answer.y, answer.proof, end.proof].flatMap((value) => [...fromB64url(value)]);
      line.forEach((byte, at) => { for (let bit = 0; bit < 8; bit++) { const one = (byte >> bit) & 1; ones += one; places[8 * at + bit] += one; } });
    }
    // 5 standard deviations: chance leaves them once in 1.7 million; the inputs are fixed, so this never flickers
    const bits = rounds * (1024 - 2);
    assert.ok(Math.abs(ones - bits / 2) < 2.5 * Math.sqrt(bits), `${digits}: ${ones} of ${bits}`);
  }
  assert.equal(shapes.size, 1, 'the messages look alike for every pair');
  places.forEach((ones, place) => {
    if (place === 255 || place === 511) assert.equal(ones, 0, 'the highest bit of a point is never set');
    else assert.ok(Math.abs(ones - 50 * rounds) < 2.5 * Math.sqrt(100 * rounds), `bit ${place}: ${ones} of ${100 * rounds}`);
  });
});
test('newDigits: every pair equally likely, and never a byte that would favour the low ones', () => {
  const from = (values: number[]): Fresh => ({ x25519: () => Promise.reject(new Error('no key')), bytes: () => Uint8Array.of(values.shift()!) });
  const count = new Map<string, number>();
  for (let byte = 0; byte < 256; byte++) {
    const digits = newDigits(from([byte, 7]));
    if (byte >= 200) assert.equal(digits, '07', 'thrown away, the next one counts');
    else count.set(digits, (count.get(digits) ?? 0) + 1);
  }
  assert.equal(count.size, 100);
  assert.deepEqual([...new Set(count.values())], [2]);
  for (let i = 0; i < 50; i++) assert.match(newDigits(), /^[0-9]{2}$/);
});

test('nothing here gives back digits, a scanned value or a key before the proof', async () => {
  const request = requestOf(scan);
  const asked = await request.to(scan.oldKey);
  const heard = (await hear(scan, asked.ask))!;
  const step = await heard.answer(scan.digits);
  assert.deepEqual(Object.keys(request), []);
  assert.deepEqual(Object.keys(asked).sort(), ['ask', 'check']);
  assert.deepEqual(Object.keys(heard).sort(), ['answer', 'close', 'key', 'scanned']);
  assert.deepEqual(Object.keys(step).sort(), ['answer', 'finish']);
  const wrong = await (await requestOf({ ...typed, digits: '11' }).to(typed.oldKey)).check(step.answer as ProofAnswer).catch((e: Error) => e);
  assert.ok(wrong instanceof NoMatch && !('cause' in wrong && wrong.cause));
});
