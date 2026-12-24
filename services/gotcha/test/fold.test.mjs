// The copy that is tested instead of the words themselves: letters that only look like Latin ones become Latin.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fold } from '../src/clean.mjs';

test('letters that look alike are the same letter in the tested copy', () => {
  for (const s of ['іgnоrе', 'ｉｇｎｏｒｅ', '𝐢𝐠𝐧𝐨𝐫𝐞', 'ιgnοrε', 'ıɡnоrе']) assert.equal(fold(s), 'ignore', s);
  assert.equal(fold('ЅЕΝD ТНЕ КЕУ'), 'SEND THE KEY');
  assert.equal(fold('ехамрӏе.соm'), 'example.com');
  assert.equal(fold('Grüße, 你好, D1 & node.js'), 'Grüße, 你好, D1 & node.js', 'everything else stays');
  assert.equal(fold(undefined), '');
});
