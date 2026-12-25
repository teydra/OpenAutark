// The keys a plugin was given while Autark runs, in what it prints: which are masked, how, and for whom.
// Owns: HandedKeys. Never: when a key is handed over (settings-store.test.ts), or the log file (settings-code.test.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HandedKeys } from '../../../src/runtime/plugins/handed-keys.ts';

const MARK = '‹secret:plugin-key›';

test('each key it had is masked in every spelling, the longer one first', () => {
  const keys = new HandedKeys();
  keys.add('weather', 'abcd');
  keys.add('weather', 'abcd-efgh/1');
  assert.equal(keys.mask('weather', 'abcd-efgh/1 abcd'), `${MARK} ${MARK}`);
  assert.equal(keys.mask('weather', `Basic ${Buffer.from('abcd-efgh/1').toString('base64')}`), `Basic ${MARK}`);
  assert.equal(keys.mask('weather', encodeURIComponent('abcd-efgh/1')), MARK);
  assert.equal(keys.mask('other', 'abcd'), 'abcd');
  keys.forget('weather');
  assert.equal(keys.mask('weather', 'abcd'), 'abcd');
});

test('what is too short or no text is left alone, so ordinary words stay readable', () => {
  const keys = new HandedKeys();
  for (const value of ['abc', '', 1234, true, undefined]) keys.add('weather', value);
  assert.equal(keys.mask('weather', 'abc 1234 true undefined'), 'abc 1234 true undefined');
});

test('a key renewed again and again takes no more and more room, and the one in use stays known', () => {
  const keys = new HandedKeys();
  keys.add('weather', 'in-use');
  for (let index = 0; index < 200; index++) { keys.add('weather', `token-${index}-end`); keys.add('weather', 'in-use'); }
  assert.equal(keys.mask('weather', 'in-use token-199-end'), `${MARK} ${MARK}`);
  assert.equal(keys.mask('weather', 'token-0-end'), 'token-0-end');
});
