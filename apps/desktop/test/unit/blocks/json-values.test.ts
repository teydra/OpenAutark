// Lenient JSON keeps what was written: an empty array slot stays a slot (so table cells keep their
// column) and an integer beyond 2^53 keeps its exact digits.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseLenientJson } from '../../../src/shared/blocks/lenient-json.ts';
import { parseUiFence } from '../../../src/shared/blocks/parse.ts';

const one = (text: string) => parseLenientJson(text)[0];

function row(cells: string) {
  const [r] = parseUiFence('{type:"table",columns:["Order","Tax","Total"],rows:[[' + cells + ']]}');
  assert.ok(r.ok, r.ok ? '' : r.error);
  return (r.block as unknown as { rows: string[][] }).rows[0];
}

test('C: a comma where a value was expected keeps an empty slot', () => {
  assert.deepEqual(one('["A",,90]'), ['A', null, 90]);
  assert.deepEqual(one('[,1]'), [null, 1]);
  assert.deepEqual(row('"A",,90'), ['A', '', '90']);
});

test('C: one trailing comma adds no slot', () => {
  assert.deepEqual(one('[1,2,]'), [1, 2]);
  assert.deepEqual(row('123,5,90,'), ['123', '5', '90']);
});

test('D: an unsafe integer keeps its exact digits', () => {
  assert.equal(one('9007199254740993'), '9007199254740993');
  assert.equal(one('-9007199254740993'), '-9007199254740993');
  assert.equal(row('9007199254740993,5,90')[0], '9007199254740993');
});

test('D: ordinary numbers stay numbers and quoted ids stay unchanged', () => {
  assert.equal(one('9007199254740991'), 9007199254740991);
  assert.equal(one('1.5'), 1.5);
  assert.equal(one('1e3'), 1000);
  assert.equal(one('0x10'), 16);
  assert.equal(one('"9007199254740993"'), '9007199254740993');
});
