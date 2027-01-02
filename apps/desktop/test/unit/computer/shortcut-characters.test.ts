// Shortcut characters (computer/keys.ts): a non-ASCII letter such as the German sharp s is an
// unknown key (never Ctrl+S), and a literal plus survives spaces around the separator ("ctrl + +").

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { keyCode, parseCombo } from '../../../src/runtime/computer/keys.ts';

test('sharp s is rejected instead of turning into S', () => {
  assert.equal(keyCode('ß'), undefined);
  assert.throws(() => parseCombo('ctrl+ß'), { code: 'bad_request' });
});

test('a literal plus survives spaces around the separator', () => {
  assert.deepEqual(parseCombo('ctrl++'), [0x11, 0xbb]);
  assert.deepEqual(parseCombo('ctrl + +'), [0x11, 0xbb]);
  assert.deepEqual(parseCombo('ctrl+ +'), [0x11, 0xbb]);
  assert.deepEqual(parseCombo('+'), [0xbb]);
});
