// The start of the program: what it prepares there, and that a faster way of splitting words still gives the same words.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fold } from '../src/search.mjs';
import { warm } from '../src/warm.mjs';

test('the start prepares the rules, and asks nobody and rolls no dice for it', (t) => {
  // Cloudflare refuses all of these while a program starts, and then the whole upload.
  const no = (name) => () => { throw new Error(`${name} while the program starts`); };
  for (const name of ['fetch', 'setTimeout', 'setInterval', 'queueMicrotask']) t.mock.method(globalThis, name, no(name));
  for (const name of ['getRandomValues', 'randomUUID']) t.mock.method(globalThis.crypto, name, no(name));
  t.mock.method(Math, 'random', no('Math.random'));
  assert.equal(warm(), undefined); // it keeps nothing
});

test('the program calls it once, at its start and not in a call', () => {
  const text = readFileSync(new URL('../src/worker.mjs', import.meta.url), 'utf8');
  assert.deepEqual(text.match(/^.*\bwarm\(.*$/gm), ['warm();']); // at the very left: outside every function
});

/** How words were split before there was a short way for plain texts. It is the measure. */
const LONG = 9000;
const slow = (s) => String(s ?? '').slice(0, LONG).normalize('NFKD').slice(0, LONG).replace(/(^|[^\p{L}\p{M}]|\p{Script=Latin})\p{M}+/gu, '$1').normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}\p{M}]+/gu, ' ').trim();
test('the short way for plain texts splits words as the long one does', () => {
  const given = [null, undefined, '', 42, 'ECONNREFUSED 127.0.0.1:5432', 'a_b-c.d/e', ' x\t\ny ', 'x\u0000y', '\ue000away', 'a\ue000b c\ue000', '\ue000', 'Ünïcödé', 'e\u0301', '\u0301abc', 'İstanbul', 'ﬁle', 'ＡＢＣ', 'A\u212aB', 'क्षि', 'データベース', '\ud800x', '\ufdfa'.repeat(900), 'a'.repeat(9001), 'é'.repeat(9001)];
  let s = 11;
  const next = (n) => { s = (s * 48271) % 2147483647; return s % n; };
  const RANGES = [[0, 0x7f], [0, 0x7f], [0xe000, 0xe000], [0x80, 0x24f], [0x300, 0x36f], [0x370, 0x6ff], [0x900, 0xe7f], [0x1e00, 0x24ff], [0x3040, 0x9fff], [0xac00, 0xdfff], [0xf900, 0x1ffff]];
  for (let i = 0; i < 4000; i++) {
    const few = Array.from({ length: 1 + next(3) }, () => RANGES[next(RANGES.length)]);
    given.push(Array.from({ length: 1 + next(40) }, () => { const [a, b] = few[next(few.length)]; return String.fromCodePoint(a + next(b - a + 1)); }).join(''));
  }
  for (const text of given) assert.equal(fold(text), slow(text), JSON.stringify(text)?.slice(0, 200));
});
