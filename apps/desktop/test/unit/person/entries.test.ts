// The entries of a person's device list (My ID, 23.12.2026) come from other devices, so everything in them is taken as made by
// somebody who wants to get in: shapes, spellings, signatures.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPrivateKey, createPublicKey, sign } from 'node:crypto';
import { fromB64url, hex } from '../../../src/shared/bytes.ts';
import { b64url } from '../../../src/runtime/devices/keys.ts';
import { addText, entryOk, isJoin, isKey, isSig, joinText, removeText, type Add, type Entry, type Remove } from '../../../src/shared/person/index.ts';
import { add, joinOf, key, leave, open, remove, verify } from './people.ts';

const [R, A, B, C, X] = ['R', 'A', 'B', 'C', 'X'].map(key);
const ok = (value: unknown) => entryOk(value, verify);
/** The same entry with other fields; TypeScript is not asked. */
const but = (entry: Entry, change: Record<string, unknown>): unknown => ({ ...entry, ...change });
const without = (entry: Entry, name: string): unknown => Object.fromEntries(Object.entries(entry).filter(([field]) => field !== name));

const good: Entry[] = [open(R, A), add(R, A, B), remove(R, A, [B], [C]), remove(R, A, [B, C]), leave(R, A)];

test('the four entries hold as they are, and come back as a copy', () => {
  for (const entry of good) {
    assert.deepEqual(ok(entry), entry);
    assert.notEqual(ok(entry), entry);
    assert.deepEqual(ok(JSON.parse(JSON.stringify(entry))), entry, 'over a line too');
  }
});

test('Dates: an entry with a date or any other field more is refused, and so is one with a field less', () => {
  for (const entry of good) {
    for (const name of ['at', 'date', 'time', 'addedAt', 'name', '__proto__x', 'number']) assert.equal(ok(but(entry, { [name]: 1_790_000_000_000 })), undefined, `${entry.t} with ${name}`);
    assert.equal(ok(JSON.parse(`{"__proto__":{"at":1},${JSON.stringify(entry).slice(1)}`)), undefined, 'a hidden one');
    for (const name of Object.keys(entry)) assert.equal(ok(without(entry, name)), undefined, `${entry.t} without ${name}`);
    assert.equal(ok(Object.assign(Object.create({ sig: entry.sig }), without(entry, 'sig'), { extra: 1 })), undefined, 'a field it only inherits');
  }
});

test('one changed field and no signature fits', () => {
  for (const entry of good) {
    for (const [name, value] of Object.entries(entry)) {
      if (name === 't') continue;
      const change = Array.isArray(value) ? [X.pub] : name === 'join' ? joinOf('other') : /^(yes|sig)$/.test(name) ? X.sign('something') : X.pub;
      assert.equal(ok(but(entry, { [name]: change })), undefined, `${entry.t}.${name}`);
    }
  }
});

test('Old yes: the signature of another join, another person, another device or another kind of entry lets nobody in', () => {
  const real = add(R, A, B);
  const evil = (change: Partial<Add>, sig = joinText(change.root ?? R.pub, change.by ?? A.pub, change.key ?? X.pub, change.join ?? real.join)): unknown => ({ ...real, key: X.pub, ...change, sig: X.sign(sig) });
  assert.equal(ok(evil({})), undefined, 'the yes for B, used by X');
  assert.equal(ok({ ...real, join: joinOf('new'), sig: B.sign(joinText(R.pub, A.pub, B.pub, joinOf('new'))) }), undefined, 'the yes of an old join in a new one');
  const other = key('R2');
  assert.equal(ok({ ...real, root: other.pub, sig: B.sign(joinText(other.pub, A.pub, B.pub, real.join)) }), undefined, 'the yes for another person');
  assert.equal(ok({ ...real, by: C.pub, sig: B.sign(joinText(R.pub, C.pub, B.pub, real.join)) }), undefined, 'the yes of A as one of C');
  assert.equal(ok({ ...real, sig: X.sign(joinText(R.pub, A.pub, B.pub, real.join)) }), undefined, 'the device that comes in did not sign');
  assert.equal(ok({ ...real, sig: real.yes }), undefined);
  assert.equal(ok({ ...real, sig: B.sign(addText(R.pub, A.pub, B.pub, real.join)) }), undefined, 'it signed the other text');
  assert.equal(ok({ ...open(R, A), yes: A.sign(`wf-person-open-v1|${R.pub}|${A.pub}`) }), undefined, 'the first device lets itself in');
});

test('a device cannot be let in without its own signature, nor by itself', () => {
  assert.equal(ok(add(R, A, A)), undefined);
  assert.equal(ok(add(R, R, A)), undefined, 'R is no device and lets nobody in after the first');
  assert.equal(ok(add(R, A, R)), undefined);
  assert.equal(ok(open(R, R)), undefined);
  assert.equal(ok(leave(R, R)), undefined);
  assert.equal(ok(remove(R, R, [A])), undefined, 'and removes nobody');
});

test('a removal has one spelling: sorted keys, each once, somebody out, its signer not named', () => {
  const [one, two] = [B, C].sort((x, y) => (x.pub < y.pub ? -1 : 1));
  const signed = (out: string[], stay: string[]): Remove => ({ t: 'remove', root: R.pub, by: A.pub, out, stay, sig: A.sign(removeText(R.pub, A.pub, out, stay)) });
  assert.ok(ok(signed([one.pub, two.pub], [])));
  assert.equal(ok(signed([two.pub, one.pub], [])), undefined, 'not sorted');
  assert.equal(ok(signed([one.pub, one.pub], [])), undefined, 'twice');
  assert.equal(ok(signed([one.pub], [two.pub, two.pub])), undefined);
  assert.equal(ok(signed([one.pub], [one.pub])), undefined, 'out and stay');
  assert.equal(ok(signed([], [one.pub])), undefined, 'nobody is out');
  assert.equal(ok(signed([A.pub], [])), undefined, 'to go oneself is leave');
  assert.equal(ok(signed([one.pub], [A.pub])), undefined);
  assert.equal(ok(signed([`${one.pub},${two.pub}`], [])), undefined, 'two in one');
  const many = Array.from({ length: 202 }, (_, i) => key(`many ${i}`).pub).sort();
  assert.ok(ok(signed(many.slice(0, 201), [])));
  assert.equal(ok(signed(many, [])), undefined, 'more than a list can hold');
  assert.equal(ok(signed(many.slice(0, 101), many.slice(101))), undefined, 'also when they are split');
});

test('odd values are refused and never throw', () => {
  const real = add(R, A, B);
  const odd = [undefined, null, 0, 1, true, '', 'add', [], [real], {}, { t: 'add' }, { t: 'toString' }, { t: '__proto__' }, { t: 'constructor' }, { t: ['add'] }, new Map(), Symbol('x'), () => real];
  for (const value of odd) assert.equal(ok(value), undefined);
  for (const value of [undefined, null, 0, 5, {}, [], [A.pub], '', ' ', 'x'.repeat(100_000), `${A.pub}\n`, { toString: () => A.pub }, new String(A.pub)]) {
    for (const name of ['root', 'by', 'key', 'join', 'yes', 'sig']) assert.equal(ok(but(real, { [name]: value })), undefined, name);
    for (const name of ['out', 'stay']) if (!(Array.isArray(value) && (value[0] === A.pub || (name === 'stay' && !value.length)))) assert.equal(ok(but(remove(R, A, [B]), { [name]: value })), undefined, name);
  }
  const sparse = remove(R, A, [B]) as unknown as { out: unknown };
  sparse.out = Object.assign(new Array(2), { 1: B.pub });
  assert.equal(ok(sparse), undefined, 'an array with a hole');
  assert.equal(ok({ get t() { throw new Error('no'); } } as never as Entry === null ? 1 : 0), undefined);
});

test('the value of a join is 16 random bytes at least', () => {
  for (const value of ['A'.repeat(22), 'a_-9'.repeat(16)]) assert.equal(isJoin(value), true);
  for (const value of ['A'.repeat(21), 'A'.repeat(65), `${'A'.repeat(22)}=`, `${'A'.repeat(22)}|`, `${'A'.repeat(22)}\n`, 5, null]) assert.equal(isJoin(value), false);
  assert.equal(ok(add(R, A, B, 'short')), undefined);
});

// ---- one key, one spelling

const P = 2n ** 255n - 19n;
const mod = (a: bigint): bigint => ((a % P) + P) % P;
const pow = (base: bigint, power: bigint): bigint => { let out = 1n; for (let b = mod(base), e = power; e > 0n; e >>= 1n, b = b * b % P) if (e & 1n) out = out * b % P; return out; };
const inverse = (a: bigint): bigint => pow(a, P - 2n);
const D = mod(-121665n * inverse(121666n));
/** 32 bytes, little end first, as the text of a key. */
const spelled = (y: bigint, sign = 0): string => { const raw = Buffer.alloc(32); for (let i = 0, v = y; i < 32; i++, v >>= 8n) raw[i] = Number(v & 255n); raw[31] |= sign << 7; return b64url(raw); };
type Point = [bigint, bigint];
const sum = ([x1, y1]: Point, [x2, y2]: Point): Point => { const t = D * x1 % P * x2 % P * y1 % P * y2 % P; return [mod((x1 * y2 + x2 * y1) * inverse(mod(1n + t))), mod((y1 * y2 + x1 * x2) * inverse(mod(1n - t)))]; };
/** A square root of `a`, or undefined. */
function root(a: bigint): bigint | undefined {
  let r = pow(a, (P + 3n) / 8n);
  if (r * r % P !== mod(a)) r = r * pow(2n, (P - 1n) / 4n) % P;
  return r * r % P === mod(a) ? r : undefined;
}
/** The eight points whose order divides 8, worked out from the curve: a point of order 8 is one that is not killed by 4. */
function small(): Point[] {
  const x2 = (y: bigint): bigint => mod((y * y - 1n) * inverse(mod(D * y * y + 1n)));
  const L = 2n ** 252n + 27742317777372353535851937790883648493n;
  for (let y = 2n; ; y++) {
    const x = root(x2(y));
    if (x === undefined) continue;
    let point: Point = [0n, 1n];
    for (let e = L, b: Point = [x, y]; e > 0n; e >>= 1n, b = sum(b, b)) if (e & 1n) point = sum(point, b); // only the small part is left
    const all: Point[] = [[0n, 1n]];
    for (let next = point; next[0] !== 0n || next[1] !== 1n; next = sum(next, point)) all.push(next);
    if (all.length === 8) return all;
  }
}

/** Takes every signature: what holds with it does not hang on what a library makes of odd ones (OpenSSL 3.5.7 and 3.5.9 differ). */
const takesAll = (): boolean => true;

test('no key of small order is a device, in none of its spellings: a signature fits it that anybody can make', () => {
  const ys = new Set(small().map(([, y]) => y));
  assert.equal(ys.size, 5);
  for (const y of ys) for (const sign of [0, 1]) {
    assert.equal(isKey(spelled(y, sign)), false, `y ${hex(fromB64url(spelled(y, sign)))}`);
    if (y + P < 2n ** 255n) assert.equal(isKey(spelled(y + P, sign)), false);
    assert.equal(isKey(spelled(y > 9n ? y - 2n : y + 2n, sign)), true, 'its neighbour is an ordinary one');
  }
  // With the point 1 as "key", R = s*B fits every text. Some libraries take that, so the list refuses it by itself.
  const s = Buffer.alloc(32); s[0] = 1;
  const sig = b64url(Buffer.concat([Buffer.from(spelled(4n * inverse(5n) % P), 'base64url'), s]));
  for (const y of ys) for (const sign of [0, 1]) assert.equal(entryOk({ t: 'leave', root: R.pub, by: spelled(y, sign), sig }, takesAll), undefined);
  assert.ok(entryOk({ t: 'leave', root: R.pub, by: A.pub, sig }, takesAll), 'only the key was wrong');
});

test('Same list everywhere: a signature that begins with a point of small order holds on no device, whatever its library says', () => {
  const [, rest] = [0, 32].map((at) => Buffer.from(leave(R, A).sig, 'base64url').subarray(at, at + 32));
  const from = (point: string): string => b64url(Buffer.concat([Buffer.from(point, 'base64url'), rest]));
  for (const y of new Set(small().map(([, one]) => one))) for (const sign of [0, 1]) {
    for (const spelling of [y, y + P].filter((one) => one < 2n ** 255n)) {
      for (const entry of good) for (const name of ['yes', 'sig']) {
        if (name in entry) assert.equal(entryOk(but(entry, { [name]: from(spelled(spelling, sign)) }), takesAll), undefined, `${entry.t}.${name} ${spelling}`);
      }
    }
    assert.equal(isSig(from(spelled(y > 9n ? y - 2n : y + 2n, sign))), true, 'its neighbour is an ordinary one');
  }
  for (let i = 0; i < 300; i++) assert.equal(isSig(A.sign(`plain ${i}`)), true);
});

test('a key has one spelling and a signature has one', () => {
  for (let i = 0n; i < 19n; i++) for (const sign of [0, 1]) assert.equal(isKey(spelled(P + i, sign)), false, `2^255-19+${i}`);
  assert.equal(isKey(spelled(P - 2n)), true);
  for (let i = 0; i < 300; i++) assert.equal(isKey(key(`plain ${i}`).pub), true);
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  const same = (text: string, by: number): string => text.slice(0, -1) + letters[letters.indexOf(text.at(-1)!) + by];
  for (const by of [1, 2, 3]) {
    assert.deepEqual(fromB64url(same(A.pub, by)), fromB64url(A.pub), 'the same bytes');
    assert.equal(isKey(same(A.pub, by)), false, 'but not the same name');
  }
  const { sig } = leave(R, A);
  for (const by of [1, 15]) assert.equal(isSig(same(sig, by)), false);
  for (const value of [`${A.pub}=`, A.pub.replace(/.$/, '+'), ` ${A.pub}`, `${A.pub}\n`, A.pub.slice(1), `${A.pub}A`]) assert.equal(isKey(value), false);
  assert.equal(isSig(`${sig}==`), false);
});

test('a signature with the group order added is another spelling of the same one, and does not hold', () => {
  const L = 2n ** 252n + 27742317777372353535851937790883648493n;
  const entry = leave(R, A);
  const raw = Buffer.from(entry.sig, 'base64url');
  let s = 0n;
  for (let i = 63; i >= 32; i--) s = s << 8n | BigInt(raw[i]);
  for (let i = 32, v = s + L; i < 64; i++, v >>= 8n) raw[i] = Number(v & 255n);
  assert.equal(ok({ ...entry, sig: b64url(raw) }), undefined);
});

test('the keys of these tests sign as node does', () => {
  const secret = createPrivateKey({ key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), A.seed]), format: 'der', type: 'pkcs8' });
  assert.equal(A.sign('x'), sign(null, Buffer.from('x'), secret).toString('base64url'));
  assert.equal(createPublicKey(secret).export({ format: 'jwk' }).x, A.pub);
});
