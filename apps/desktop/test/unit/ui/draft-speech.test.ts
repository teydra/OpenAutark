// The composer's dictated mark on send (ui/chat/composer/draft-speech.ts takeDraftSpeech): a dictated draft goes
// out marked as spoken (spokenMeta(false)) and the mark leaves at once; a typed draft carries nothing. A line the PC
// refuses comes back into the field marked again (chat/pending-sends.ts – pending-sends.test.ts).
// Owns: these assertions only. Never: a real microphone or runtime.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dictatedDrafts, markDictated, takeDraftSpeech } from '../../../src/ui/chat/composer/draft-speech.ts';
import { spokenMeta } from '../../../src/shared/voice/conversation.ts';

test('takeDraftSpeech: a dictated draft is sent as spoken and the mark leaves; a typed draft carries nothing', () => {
  markDictated('ch_1');
  assert.deepEqual(takeDraftSpeech('ch_1'), spokenMeta(false));
  assert.equal(dictatedDrafts.value.has('ch_1'), false, 'gone with the line');
  assert.equal(takeDraftSpeech('ch_1'), undefined, 'the next draft is typed again');
  assert.equal(takeDraftSpeech('ch_2'), undefined);
  assert.equal(dictatedDrafts.value.has('ch_2'), false, 'nothing is invented for a typed draft');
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
