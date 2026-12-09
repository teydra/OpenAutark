// The address matcher (shared/text/url-match.ts): a part of the address, or a * pattern over all of it – both case-insensitive –
// and that a pathological pattern cannot hold the (synchronous, uninterruptible) match.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { URL_MAX, URL_PATTERN_MAX, urlMatcher } from '../../../src/shared/text/url-match.ts';

test('a part of the address, or a whole-address * pattern, in any case', () => {
  assert.equal(urlMatcher('/Checkout')('https://shop.example/checkout?step=2'), true);
  assert.equal(urlMatcher('/done')('https://x.test/other'), false);
  const star = urlMatcher('https://*.example/check*');
  assert.deepEqual([star('https://shop.EXAMPLE/checkout?a=1'), star('https://shop.example.evil/checkout'), star('https://shop.example/x')], [true, false, false]);
  assert.deepEqual([urlMatcher('*')(''), urlMatcher('a*b*c')('xaxbxc'), urlMatcher('a*b*c')('abc'), urlMatcher('a*b*c')('abcx'), urlMatcher('a.c*')('abc')], [true, false, true, false, false]);
  assert.equal(urlMatcher('a**b')('ab'), true);
});

test('a pattern with many * against a long address that does not match ends at once; over-long ones are refused or not matched', () => {
  const started = Date.now();
  const none = urlMatcher(`${'a*'.repeat(900)}b`);
  assert.equal(none('a'.repeat(URL_MAX)), false);
  assert.equal(urlMatcher('*a*a*a*a*a*a*a*a*a*a*a*a*a*a*a*a*a*a*a*a*a*c')('a'.repeat(5_000)), false);
  assert.ok(Date.now() - started < 1_000, `${Date.now() - started} ms`);
  assert.throws(() => urlMatcher('*'.repeat(URL_PATTERN_MAX + 1)), /at most 2048 characters/);
  assert.equal(urlMatcher('https://*')(`https://x.test/${'a'.repeat(URL_MAX)}`), false);
});
