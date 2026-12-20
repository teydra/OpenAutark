// Gap b1 G4: an agent sends a voice message like a person – media.speak with send puts the spoken file into the run's
// chat as the agent's line, its words the body and the file marked as meta.dictation, so the chat draws it as a voice
// message (ui/chat/message-rows.ts spokenFile) exactly like a person's.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sendVoiceMessage } from '../../../src/runtime/tools/builtin/voice-message.ts';
import { spokenFile } from '../../../src/ui/chat/message-rows.ts';
import type { MediaInfo } from '../../../src/shared/model/media.ts';
import { tool } from './generate-fixture.ts';

const INFO: MediaInfo = { fileId: 'f'.repeat(64), kind: 'audio', mime: 'audio/mpeg', name: 'hello.mp3', size: 1234, durationMs: 2100 } as MediaInfo;

function ctxWith(conversationId?: string) {
  const sent: any[] = [];
  const ctx = { agent: { id: 'ag_ada' }, conversationId, services: { chats: { send: (input: any) => { sent.push(input); return { id: 'msg_1', ...input }; } } } } as any;
  return { ctx, sent };
}

test('send: the speech goes into the run\'s chat as my voice message, drawn like a person\'s', () => {
  const { ctx, sent } = ctxWith('ch_1');
  const result = sendVoiceMessage(ctx, '  Hallo Stanislaus, alles fertig.  ', INFO);
  assert.equal(result.sent, true);
  assert.equal(result.messageId, 'msg_1');
  assert.equal(sent.length, 1);
  const line = sent[0];
  assert.equal(line.conversationId, 'ch_1');
  assert.equal(line.authorId, 'ag_ada');
  assert.equal(line.authorKind, 'agent');
  assert.equal(line.body, 'Hallo Stanislaus, alles fertig.');
  assert.deepEqual(line.attachments, [{ fileId: INFO.fileId, name: 'hello.mp3', mime: 'audio/mpeg', size: 1234, durationMs: 2100 }]);
  assert.deepEqual(line.meta, { dictation: { fileId: INFO.fileId } });
  assert.equal(spokenFile({ body: line.body, meta: line.meta, attachments: line.attachments })?.fileId, INFO.fileId, 'the chat shows it as a voice message');
});

test('send without a chat of mine sends nothing and says so', () => {
  const { ctx, sent } = ctxWith(undefined);
  const result = sendVoiceMessage(ctx, 'Hi', INFO);
  assert.equal(result.sent, false);
  assert.equal(sent.length, 0);
  assert.match(String(result.sendNote), /no chat of mine/);
});

test('media.speak offers send', () => {
  const speak = tool('media.speak');
  assert.equal((speak.inputSchema as any).properties.send.type, 'boolean');
  assert.match(speak.description, /voice message/);
});
