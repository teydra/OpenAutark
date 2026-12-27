// The answer over the last four typed digits, byte for byte (remote/typed-code.ts typedAnswer). A PC, an Android phone and an
// iPhone each work it out in code of their own, so a changed label, order or encoding would still agree between two PCs and
// end every phone's request. The same key, session and digits stand in apps/android/test/RemotePairTest.java.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { PairRequest } from '../../../src/runtime/remote/request-types.ts';
import { againMac, compareTyped, typedAnswer } from '../../../src/runtime/remote/typed-code.ts';

test('the answer over the last four digits is the one the phones expect', async () => {
  const request = { key: new Uint8Array(32).fill(5), session: 'sess', code: '4821' } as unknown as PairRequest;
  compareTyped(request, '48210127', () => assert.fail('the code is right'));
  assert.equal(request.lastTyped, '0127', 'text, with its leading zero');
  assert.deepEqual(await typedAnswer(request), { ok: true, status: 'typed', try: 1, typed: '_-5Iz3XHIhU4bLokYSTzTJG-bCl9jkqdrr5o7WMAA1k' });
  compareTyped(request, '48210127', () => assert.fail('the code is right'));
  assert.deepEqual(await typedAnswer(request), { ok: true, status: 'typed', try: 2, typed: 'qOrtVV2ZIfKqdDoUewo7Uw3qPJ518e68a9L4G0ou8vg' }, 'the number of a second try is in it');
  assert.equal(await againMac(request.key!, request.session, 1), 'FTGNTnnbo99GYlWXlqBY413sEnY-pp8dLtKFueo_YYs', 'and the word that the first one was wrong');
});
