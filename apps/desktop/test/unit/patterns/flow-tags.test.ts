// Round 68 E + F: a flow list keeps each tag whole – a quote only opens a quoted item at the item's first character, and an escaped quote stays inside it.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parsePattern } from '../../../src/runtime/patterns/format.ts';

const tags = (value: string) => parsePattern(`---\nname: Team\n${value}\n---\n## Lead`).tags;

test('E: a possessive or contraction inside a plain tag does not swallow the comma', () => {
  assert.deepEqual(tags("tags: [founder's office, planning]"), ["founder's office", 'planning']);
  assert.deepEqual(tags("tags: [don't stop, go, it's fine]"), ["don't stop", 'go', "it's fine"]);
  assert.deepEqual(tags('tags: [5" pipe, planning]'), ['5" pipe', 'planning']);
});

test('E: a quoted tag keeps its own comma, also after spaces and with a possessive inside', () => {
  assert.deepEqual(tags('tags: [writing, "review, QA"]'), ['writing', 'review, QA']);
  assert.deepEqual(tags("tags: [  'a, b' , c ]"), ['a, b', 'c']);
  assert.deepEqual(tags(`tags: ["founder's, office", planning]`), ["founder's, office", 'planning']);
});

test('F: an escaped double quote stays inside the quoted tag', () => {
  assert.deepEqual(tags(String.raw`tags: ["say \"go, now\"", launch]`), ['say "go, now"', 'launch']);
});

test('F: an even number of backslashes before the closing quote ends the tag; a doubled single quote stays inside', () => {
  assert.deepEqual(tags(String.raw`tags: ["a, b\\", c]`), ['a, b\\', 'c']);
  assert.deepEqual(tags(String.raw`tags: ["a\\\"b, c", d]`), ['a\\"b, c', 'd']);
  assert.deepEqual(tags("tags: ['it''s, ok', next]"), ["it's, ok", 'next']);
});
