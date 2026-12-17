// Research 82 G+H: cutText (src/runtime/tools/outputs.ts) never cuts through an emoji, and a cut inside one huge line names
// the shell and a character offset, since files.read and context.restore cannot reach the middle of such a line.
// Owns: these assertions only. Never: a real file store.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cutText } from '../../../src/runtime/tools/outputs.ts';

test('G: the head and the tail end on whole characters, and the left-out count matches the slices', () => {
  const head = cutText('a'.repeat(3999) + '📄' + 'b'.repeat(22000), 'report.txt');
  assert.ok(head.isWellFormed(), 'cut at the head boundary');
  const tail = cutText('b'.repeat(22000) + '📄' + 'a'.repeat(1999), 'report.txt');
  assert.ok(tail.isWellFormed(), 'cut at the tail boundary');
  const note = /(\d+) chars, (\d+) left out here between the first (\d+) and the last (\d+)/.exec(head)!;
  assert.equal(Number(note[1]) - Number(note[3]) - Number(note[4]), Number(note[2]));
});

test('H: a cut inside a huge line names the shell and the character offset; line cuts stay as they were', () => {
  const long = 'x'.repeat(22000) + 'AMOUNT' + 'x'.repeat(30000);
  const note = cutText(long, 'report.txt');
  assert.match(note, /fromLine: 1, or context\.restore of this call; the cut is inside line 1, so use the shell to read the stored path from character offset 4000\]/);
  const lines = cutText('head\n' + 'abc\n'.repeat(7000), 'report.txt');
  assert.match(lines, /fromLine: 1001, or context\.restore of this call\]/);
  assert.ok(!lines.includes('shell'));
});
