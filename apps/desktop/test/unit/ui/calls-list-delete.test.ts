// 1.1.33: the question before calls leave the Calls page's list says only what is true: no number (the list holds the newest
// calls only, the chat's older ones go too) and nothing about words where nobody spoke.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deleteWords } from '../../../src/ui/calls/calls-list-model.ts';

test('the question before a delete: what goes, what stays, and no words where nobody spoke', () => {
  assert.deepEqual(deleteWords({ count: 1, state: 'ended' }, 'Clara'), { title: 'Delete this call?',
    body: 'It leaves this list on all your devices. The chat “Clara” and what was said in the call stay.' });
  assert.deepEqual(deleteWords({ count: 1, state: 'missed' }, 'Clara'), { title: 'Delete this call?',
    body: 'It leaves this list on all your devices. The chat “Clara” stays.' });
  assert.deepEqual(deleteWords({ count: 3, state: 'missed' }, 'Team'), { title: 'Delete the calls of this chat?',
    body: 'They leave this list on all your devices. The chat “Team” and what was said in the calls stay.' });
});