// Which message is a voice message and what of its words folds (src/ui/chat/message-rows.ts spokenFile, spokenFolds; wish
// 18.12.2026: the transcript stands folded below the recording, its first words in sight).
// Owns: these assertions. Never: rendering (VoiceWords.tsx – the window tests).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spokenFile, spokenFolds } from '../../../src/ui/chat/message-rows.ts';

const file = { fileId: 'a'.repeat(64), name: 'Dictation.wav', mime: 'audio/wav', size: 3 };
const message = (body: string, dictation?: unknown, attachments = [file]) => ({ body, attachments, meta: dictation ? { dictation } : {} }) as Parameters<typeof spokenFile>[0];

test('a voice message: words heard from a file that is still there', () => {
  assert.equal(spokenFile(message('on my way', { fileId: file.fileId })), file);
  assert.equal(spokenFile(message('on my way')), undefined, 'a recording beside typed text is an attachment');
  assert.equal(spokenFile(message('', { fileId: file.fileId })), undefined, 'not heard yet: the player alone');
  assert.equal(spokenFile(message('typed', { fileId: file.fileId, failed: true })), undefined, 'not heard: "Transcribe again" stays');
  assert.equal(spokenFile(message('on my way', { fileId: file.fileId }, [])), undefined);
});

test('one short line stands whole, more folds', () => {
  assert.equal(spokenFolds('On my way.'), false);
  assert.equal(spokenFolds('one\ntwo'), true);
  assert.equal(spokenFolds('word '.repeat(30)), true);
});
