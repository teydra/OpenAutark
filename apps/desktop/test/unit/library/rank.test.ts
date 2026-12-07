// The public library's ranking (library/rank.ts, DESIGN 04.12.2026 C2): the owner's three cases in numbers, relevance first,
// the no-words order and the query words.
// Owns: these assertions. Never: the catalogue or the network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { averageRating, matchedWords, queryWords, ratingOf, rankScore, textScores, trustOf, usedOf } from '../../../src/runtime/library/rank.ts';

const near = (value: number, expected: number, digits = 2) => assert.equal(value.toFixed(digits), expected.toFixed(digits));

test('C2 case 1: a 200k-star repository\'s unrated skill at text 0.8 scores 0.92', () => {
  near(rankScore({ ratingSum: 0, places: 0, ghStars: 200_000, uses: 0 }, 0.8), 0.92);
});

test('C2 case 2: a small repository\'s skill rated 4.6 by 8 places scores 0.96 at text 0.8', () => {
  near(rankScore({ ratingSum: 37, places: 8, ghStars: 10, uses: 0 }, 0.8), 0.96);
});

test('C2 case 3: the big repository\'s skill rated 2.0 by 6 places drops to 0.84', () => {
  near(rankScore({ ratingSum: 12, places: 6, ghStars: 200_000, uses: 0 }, 0.8), 0.84);
});

test('parts: unrated is 0, ratings span −1..+1, trust and use are capped at 1', () => {
  assert.equal(ratingOf({ ratingSum: 0, places: 0 }), 0);
  assert.ok(ratingOf({ ratingSum: 5000, places: 1000 }) > 0.9 && ratingOf({ ratingSum: 1000, places: 1000 }) < -0.9);
  near(trustOf(10), 0.21); near(trustOf(1000), 0.6); assert.equal(trustOf(10_000_000), 1);
  assert.equal(usedOf(10 ** 9), 1);
  assert.equal(averageRating({ ratingSum: 0, places: 0 }), null);
  assert.equal(averageRating({ ratingSum: 37, places: 8 }), 4.6);
});

test('relevance first: stars never lift a skill that does not match; no words order by 0.6 rating + 0.3 trust + 0.1 used', () => {
  assert.equal(rankScore({ ratingSum: 500, places: 100, ghStars: 1e6, uses: 1e6 }, 0), 0);
  const better = rankScore({ ratingSum: 0, places: 0, ghStars: 0, uses: 0 }, 0.9);
  const famous = rankScore({ ratingSum: 0, places: 0, ghStars: 1e6, uses: 0 }, 0.5);
  assert.ok(better > famous);
  near(rankScore({ ratingSum: 0, places: 0, ghStars: 100_000, uses: 0 }), 0.3);
  assert.ok(rankScore({ ratingSum: 48, places: 10, ghStars: 0, uses: 0 }) > rankScore({ ratingSum: 0, places: 0, ghStars: 100_000, uses: 0 }));
});

test('bm25 values become 0..1 with the best at 1', () => {
  assert.deepEqual(textScores([-8, -4, -2]), [1, 0.5, 0.25]);
  assert.deepEqual(textScores([]), []);
});

test('query words: lower case, no filler, each once; matched counts different words of a text', () => {
  assert.deepEqual(queryWords('I need to fill the PDF forms, PDF forms for tax'), ['fill', 'pdf', 'forms', 'tax']);
  assert.equal(matchedWords(['pdf', 'forms', 'tax'], 'Fill and merge PDF form pages'), 2);
  assert.equal(matchedWords(['pdf', 'tax'], 'Spreadsheets only'), 0);
});
