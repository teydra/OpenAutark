// Round 68 G + H: a block scalar as a list item keeps its lines and the next item, and a folded scalar keeps a line break on both sides of more-indented text.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseYaml } from '../../../src/runtime/importers/yaml-lite.ts';

const parse = (source: string) => parseYaml(source).value;

test('G: a folded list item reads its wrapped lines and the next item survives', () => {
  assert.deepEqual(parse('tags:\n  - >-\n    market\n    research\n  - sales'), { tags: ['market research', 'sales'] });
});

test('G: a literal list item keeps its line breaks, and a following key stays in place', () => {
  assert.deepEqual(parse('tags:\n  - |\n    market\n    research\n  - sales\nname: Team'), { tags: ['market\nresearch', 'sales'], name: 'Team' });
  assert.deepEqual(parse('tags:\n- >-\n  a\n  b\nname: Team'), { tags: ['a b'], name: 'Team' });
});

test('G: plain and flow list items still read as before', () => {
  assert.deepEqual(parse('tags:\n  - one\n  - "two, three"\n  - [x, y]'), { tags: ['one', 'two, three', ['x', 'y']] });
});

test('H: a separate line after more-indented content keeps its own line', () => {
  assert.deepEqual(parse('description: >-\n  Deliver:\n    Draft\n  Then wait.'), { description: 'Deliver:\n  Draft\nThen wait.' });
});

test('H: ordinary adjacent lines still fold to a space, blank lines stay, literal blocks stay untouched', () => {
  assert.deepEqual(parse('d: >-\n  one\n  two\n\n  three'), { d: 'one two\n\nthree' });
  assert.deepEqual(parse('d: |\n  Deliver:\n    Draft\n  Then wait.'), { d: 'Deliver:\n  Draft\nThen wait.' });
});
