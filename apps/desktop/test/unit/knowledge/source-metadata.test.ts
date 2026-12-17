// R75 A+B: comments next to quoted values and inside block lists must not change what a file says.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFrontMatter } from '../../../src/runtime/skills/frontmatter.ts';

const data = (yaml: string) => parseFrontMatter(`---\n${yaml}\n---\nbody`).data;

test('a comment after a quoted value is read apart: the date stays clean, hashes and escapes inside the quotes stay', () => {
  assert.equal(data('valid-to: "2026-01-01T00:00:00Z" # last offer')['valid-to'], '2026-01-01T00:00:00Z');
  assert.equal(data("valid-to: '2026-01-01T00:00:00Z' # last offer")['valid-to'], '2026-01-01T00:00:00Z');
  assert.equal(data('t: "a # b \\"c\\" \\\\" # why')['t'], 'a # b "c" \\');
  assert.equal(data('t: "a # b"')['t'], 'a # b');
  assert.equal(data('t: plain # note')['t'], 'plain');
});

test('a comment line between list items does not turn the list into a map; block scalars keep their # lines', () => {
  assert.deepEqual(data('tags:\n  - keystone\n  # alternative spelling\n  - capstone')['tags'], ['keystone', 'capstone']);
  assert.deepEqual(data('tags:\n  # first\n  - a # same line\n\n  - b')['tags'], ['a', 'b']);
  assert.equal(data('note: |\n  one\n  # kept\n  two')['note'], 'one\n# kept\ntwo');
  assert.deepEqual(data('meta:\n  # c\n  k: v')['meta'], { k: 'v' });
});
