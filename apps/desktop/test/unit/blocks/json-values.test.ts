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

test('D: an unsafe integer keeps its exact digits', () => {
  assert.equal(one('9007199254740993'), '9007199254740993');
  assert.equal(one('-9007199254740993'), '-9007199254740993');
  assert.equal(row('9007199254740993,5,90')[0], '9007199254740993');
});
