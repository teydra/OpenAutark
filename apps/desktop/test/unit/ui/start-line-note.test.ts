// The Start line Autark sent in the person's name (3.4.77b): it is a person's text line for the agent, marked
// meta.sentBy 'autark' so the chat shows it as a small note (MessageItem.tsx), never as the person's bubble.
// Older Start lines have no mark and stay as they were stored. Owns: these assertions. Never: renders the chat.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Message } from '../../../src/shared/model/chat.ts';
import { AUTARK_SENT, sentByAutark } from '../../../src/shared/model/message-changes.ts';

const line = (meta: Record<string, unknown>): Pick<Message, 'meta'> => ({ meta: meta as Message['meta'] });

test('the Start line is marked: a note, not a bubble; the agent gets the same person\'s text line', () => {
  assert.equal(AUTARK_SENT, 'autark');
  assert.equal(sentByAutark(line({ sentBy: AUTARK_SENT })), true);
});

test('a person\'s own line, or an older Start line with no mark, is not a note', () => {
  assert.equal(sentByAutark(line({})), false, 'a line from before the mark');
  assert.equal(sentByAutark(line({ speech: { source: 'endpoint' } })), false, 'a dictated line');
  assert.equal(sentByAutark(line({ sentBy: 'someone' })), false, 'only Autark\'s own mark');
});
