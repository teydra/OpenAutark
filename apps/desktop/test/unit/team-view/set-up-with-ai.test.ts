// "Set up with AI" request (src/ui/team/set-up-with-ai.ts): a draft the person already typed stays.
// Owns: these assertions only. Never: the chat, rpc or the DOM.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withRequest } from '../../../src/ui/team/set-up-with-ai.ts';

test('a request goes under what was already typed, never over it', () => {
  assert.equal(withRequest('', 'Do this: '), 'Do this: ');
  assert.equal(withRequest('   ', 'Do this: '), 'Do this: ');
  assert.equal(withRequest('Remember the offsite.  ', 'Do this: '), 'Remember the offsite.\nDo this: ');
});
