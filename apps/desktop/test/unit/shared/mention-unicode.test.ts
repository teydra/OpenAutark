import assert from 'node:assert/strict';
import { test } from 'node:test';
import { findMentions } from '../../../src/shared/text/chat-names.ts';

const mentioned = (body: string, ...names: string[]) => findMentions(body, names.map((name, i) => ({ id: `m${i}`, name })));

test('a name followed by a letter outside the BMP is not mentioned', () => {
  assert.deepEqual(mentioned('@林𠮷，请看', '林'), []);
  assert.deepEqual(mentioned('@林，请看', '林'), ['m0']);
});
