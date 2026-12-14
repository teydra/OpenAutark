// "Set up with AI" request texts (src/ui/team/set-up-with-ai.ts): what the Manager's composer gets for connecting a
// calendar – and that a draft the person already typed stays.
// Owns: these assertions only. Never: the chat, rpc or the DOM.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { connectCalendarRequest, withRequest } from '../../../src/ui/team/set-up-with-ai.ts';

test('the calendar request ends where the person adds the missing detail', () => {
  assert.match(connectCalendarRequest(), /^Connect a calendar to my Tasks page .*: $/);
});

test('a request goes under what was already typed, never over it', () => {
  assert.equal(withRequest('', 'Do this: '), 'Do this: ');
  assert.equal(withRequest('   ', 'Do this: '), 'Do this: ');
  assert.equal(withRequest('Remember the offsite.  ', 'Do this: '), 'Remember the offsite.\nDo this: ');
});
