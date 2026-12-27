// The composer's dictated mark on send (ui/chat/composer/draft-speech.ts takeDraftSpeech): a dictated draft goes
// out marked as spoken (spokenMeta(false)) and the mark leaves at once; a typed draft carries nothing. A line the PC
// refuses comes back into the field marked again (chat/pending-sends.ts – pending-sends.test.ts).
// Owns: these assertions only. Never: a real microphone or runtime.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ConversationSummary } from '../../../src/shared/model/chat.ts';
import { dictatedDrafts, markDictated, takeDraftSpeech } from '../../../src/ui/chat/composer/draft-speech.ts';
import { recordKey } from '../../../src/ui/chat/composer/record-take.ts';
import { loadSession } from '../../../src/ui/lib/session.ts';
import { conversations } from '../../../src/ui/lib/store.ts';
import { spokenMeta } from '../../../src/shared/voice/conversation.ts';

await loadSession(async () => ({ kind: 'owner', secure: true, allowedMethods: [], chatRefs: true }));
conversations.value = ['ch_1', 'ch_2', 'ch_3'].map((id) => ({ id, chatRef: 'ref-' + id }) as ConversationSummary);

test('takeDraftSpeech: a dictated draft is sent as spoken and the mark leaves; a typed draft carries nothing', () => {
  markDictated('ch_1');
  assert.ok(dictatedDrafts.value.has(recordKey('ch_1')));
  assert.deepEqual(takeDraftSpeech('ch_1'), spokenMeta(false));
  assert.equal(dictatedDrafts.value.has(recordKey('ch_1')), false, 'gone with the line');
  assert.equal(takeDraftSpeech('ch_1'), undefined, 'the next draft is typed again');
  assert.equal(takeDraftSpeech('ch_2'), undefined);
  assert.equal(dictatedDrafts.value.has(recordKey('ch_2')), false, 'nothing is invented for a typed draft');
});

test('a voice message names its recording while that file still goes along; words dictated later have none', () => {
  const file = (fileId: string) => ({ fileId, name: `${fileId}.wav`, mime: 'audio/wav', size: 3 });
  markDictated('ch_3', 'held/a');
  assert.deepEqual(takeDraftSpeech('ch_3', [file('held/a')]), { ...spokenMeta(false), recording: 'held/a' });
  markDictated('ch_3', 'held/a');
  assert.deepEqual(takeDraftSpeech('ch_3', []), spokenMeta(false), 'the person took the recording out');
  markDictated('ch_3', 'held/a');
  markDictated('ch_3');
  assert.deepEqual(takeDraftSpeech('ch_3', [file('held/a')]), spokenMeta(false), 'the recording no longer holds all the words');
});

test('a dictated mark follows the original chat, not a reused number', () => {
  const before = conversations.peek();
  markDictated('ch_1');
  try {
    conversations.value = [{ id: 'ch_1', chatRef: 'replacement' }, { id: 'ch_4', chatRef: 'ref-ch_1' }] as ConversationSummary[];
    assert.equal(takeDraftSpeech('ch_1'), undefined);
    assert.deepEqual(takeDraftSpeech('ch_4'), spokenMeta(false));
  } finally { conversations.value = before; }
});
