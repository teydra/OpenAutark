// Moonwalk's cutting of an answer into lines while it is written.
// Owns: when a line goes out, and what of a cut answer still counts. Never: a model.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lineReader } from '../../../src/runtime/moonwalk/ask-lines.ts';

function reading() {
  const lines: string[] = [];
  return { lines, reader: lineReader((line) => lines.push(line)) };
}

test('a line goes out with its line break, in order, however the answer is cut into pieces', () => {
  const { lines, reader } = reading();
  reader.push('click');
  assert.deepEqual(lines, []);
  reader.push(' 1\r\n\n  type 2 "a"');
  assert.deepEqual(lines, ['click 1']);
  reader.push('\npress Enter\nwa');
  assert.deepEqual(lines, ['click 1', 'type 2 "a"', 'press Enter']);
  assert.equal(reader.given(), 3);
});

test('the last line without a break counts when the model ended by itself', () => {
  const { lines, reader } = reading();
  reader.push('click 1\ndone');
  assert.equal(reader.end(true), 'click 1\ndone');
  assert.deepEqual(lines, ['click 1', 'done']);
});

test('the rest of a cut answer is no command', () => {
  const { lines, reader } = reading();
  reader.push('click 1\npress 1'); // of "press 12"
  assert.equal(reader.end(false), 'click 1');
  assert.deepEqual(lines, ['click 1']);
  assert.equal(reader.size(), 'click 1\npress 1'.length, 'it was written all the same, so it is paid');
});

test('without a listener the text is still read to its end', () => {
  const reader = lineReader();
  reader.push('no payment\nbecause');
  assert.equal(reader.end(true), 'no payment\nbecause');
});
