// Shortcut characters (computer/keys.ts): a non-ASCII letter such as the German sharp s is an
// unknown key (never Ctrl+S), and a literal plus survives spaces around the separator ("ctrl + +").

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { keyCode, parseCombo } from '../../../src/runtime/computer/keys.ts';

test('sharp s is rejected instead of turning into S', () => {
  assert.equal(keyCode('ß'), undefined);
  assert.throws(() => parseCombo('ctrl+ß'), { code: 'bad_request' });
});

test('ASCII letters stay case-insensitive; digits and punctuation still map', () => {
  assert.deepEqual(parseCombo('Ctrl+S'), [0x11, 0x53]);
  assert.deepEqual(parseCombo('ctrl+s'), [0x11, 0x53]);
  assert.equal(keyCode('7'), 0x37);
  assert.equal(keyCode(';'), 0xba);
});

test('a literal plus survives spaces around the separator', () => {
  assert.deepEqual(parseCombo('ctrl++'), [0x11, 0xbb]);
  assert.deepEqual(parseCombo('ctrl + +'), [0x11, 0xbb]);
  assert.deepEqual(parseCombo('ctrl+ +'), [0x11, 0xbb]);
  assert.deepEqual(parseCombo('+'), [0xbb]);
});

test('spaced shortcuts and modifier-only steps keep working', () => {
  assert.deepEqual(parseCombo('ctrl + s'), [0x11, 0x53]);
  assert.deepEqual(parseCombo('shift'), [0x10]);
});
