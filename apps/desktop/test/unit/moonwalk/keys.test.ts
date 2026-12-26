// Moonwalk's keys: every name of a key means the same one key, for the guard and for the hands.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MOON_KEYS, readKey } from '../../../src/shared/model/moon-keys.ts';

test('every name of a key is read as its one name', () => {
  const same: [string, string][] = [
    ['Enter', 'enter'], ['return', 'enter'], ['del', 'delete'], ['Delete', 'delete'], ['bksp', 'backspace'], ['spacebar', 'space'], ['Escape', 'esc'],
    ['esc', 'esc'], ['pgup', 'pageup'], ['pgdn', 'pagedown'], ['pgdown', 'pagedown'], ['ins', 'insert'], ['ArrowDown', 'down'], ['arrow-up', 'up'], ['arrow_left', 'left'],
    ['F5', 'f5'], ['x', 'x'], ['7', '7'], ['+', '+'], ['ü', 'ü'],
  ];
  for (const [name, last] of same) assert.deepEqual(readKey(name), { last, held: 0, wrong: null }, name);
});

test('what is held down adds up, English and German', () => {
  const held: [string, string, number][] = [
    ['ctrl+s', 's', 2], ['strg+s', 's', 2], ['Control+Enter', 'enter', 2], ['shift+left', 'left', 8], ['umschalt+tab', 'tab', 8], ['alt+f4', 'f4', 1], ['option+a', 'a', 1],
    ['cmd+z', 'z', 4], ['win+d', 'd', 4], ['ctrl+shift+del', 'delete', 10], ['ctrl++', '+', 2],
  ];
  for (const [name, last, sum] of held) assert.deepEqual(readKey(name), { last, held: sum, wrong: null }, name);
});

test('a piece nobody knows is named', () => {
  assert.equal(readKey('entre').wrong, 'entre');
  assert.equal(readKey('hyper+s').wrong, 'hyper');
  assert.equal(readKey('f13').wrong, 'f13');
  assert.equal(readKey('ctrl+s').wrong, null);
});

test('a word every object knows is no key', () => {
  for (const word of ['constructor', '__proto__', 'toString', 'hasOwnProperty', 'valueOf']) {
    assert.equal(readKey(word).wrong, word.toLowerCase(), word);
    assert.equal(readKey(`${word}+a`).wrong, word.toLowerCase(), `${word} held`);
    assert.equal(readKey(`${word}+a`).held, 0, `${word} held`);
  }
});

test('the table holds what a browser wants to know of a key', () => {
  assert.deepEqual(MOON_KEYS.enter, ['Enter', 'Enter', 13, '\r']);
  assert.deepEqual(MOON_KEYS.space, [' ', 'Space', 32, ' ']);
  assert.deepEqual(MOON_KEYS.f12, ['F12', 'F12', 123]);
  assert.equal(Object.keys(MOON_KEYS).length, 28);
});
