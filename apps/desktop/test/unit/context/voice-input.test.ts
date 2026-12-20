// Recordings to a model that hears (context/voice-input.ts, delta.ts): a person's voice message or attached recording goes
// along as audio beside its stored fast transcript only when the turn's model hears audio (hearsInTurn, the one check); a
// model without ears gets the text alone; typed-only, agent and status lines carry none; the newest MAX_VOICE_INPUTS;
// a file that cannot be fetched is left out; delta() names the recordings of the lines it shows, not older ones.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addFile, fixture } from './fixture.ts';
import { MARKS_LEGEND } from '../../../src/shared/voice/marks.ts';
import { MAX_VOICE_INPUTS, recordingNote, voiceInputs, voiceNote, voiceRecordings, type VoiceRecording } from '../../../src/runtime/context/voice-input.ts';
import type { Message } from '../../../src/shared/model/chat.ts';
import type { EngineId } from '../../../src/shared/model/providers.ts';

const audio = (fileId: string, mime = 'audio/webm') => ({ fileId, name: `${fileId}.webm`, mime, size: 1200 });

function line(seq: number, patch: Partial<Message> = {}, dictation: Record<string, unknown> | null = { fileId: `fil_${seq}` }): Message {
  return {
    id: `msg_${seq}`, seq, conversationId: 'cnv_1', authorId: 'human', authorKind: 'human', kind: 'text', body: `Words ${seq}`,
    attachments: [audio(`fil_${seq}`)], createdAt: seq, ...(dictation ? { meta: { dictation } } : {}), ...patch,
  } as Message;
}

test('voiceRecordings: every recording of people\'s lines – voice messages and attached sound files – the newest few', () => {
  const found = voiceRecordings([
    line(1),
    line(2, { authorKind: 'agent', authorId: 'ag_ada' }),
    line(3, {}, { fileId: 'fil_3', failed: true }),
    line(4, {}, null),
    line(5, { kind: 'status' } as Partial<Message>),
    line(6, { attachments: [{ fileId: 'fil_6', name: 'shot.png', mime: 'image/png', size: 9 }] }),
    line(7, { attachments: [audio('fil_other'), audio('fil_7', 'Audio/Ogg')] }),
  ], 10);
  assert.deepEqual(found, [
    { fileId: 'fil_1', name: 'fil_1.webm', mime: 'audio/webm', seq: 1, spoken: true },
    { fileId: 'fil_3', name: 'fil_3.webm', mime: 'audio/webm', seq: 3 },
    { fileId: 'fil_4', name: 'fil_4.webm', mime: 'audio/webm', seq: 4 },
    { fileId: 'fil_other', name: 'fil_other.webm', mime: 'audio/webm', seq: 7 },
    { fileId: 'fil_7', name: 'fil_7.webm', mime: 'Audio/Ogg', seq: 7, spoken: true },
  ], 'an agent\'s, a status line\'s and an image are none; a failed voice message and an attachment go as recordings');
  const many = voiceRecordings(Array.from({ length: MAX_VOICE_INPUTS + 2 }, (_, index) => line(index + 1)));
  assert.deepEqual(many.map((one) => one.seq), [3, 4, 5, 6], 'the newest MAX_VOICE_INPUTS, oldest first');
});

const hearing = { engine: 'codex' as EngineId, model: 'gpt-6.3-astra', caps: { audioIn: true } };
const deaf = { engine: 'codex' as EngineId, model: 'gpt-6.1-sol', caps: {} };
const listening = { engine: 'compatible' as EngineId, model: 'gemini-3.8-flash', caps: {} };
const recordings: VoiceRecording[] = [
  { fileId: 'fil_1', name: 'voice.webm', mime: 'audio/webm', seq: 4, spoken: true },
  { fileId: 'fil_gone', name: 'old.webm', mime: 'audio/webm', seq: 6, spoken: true },
  { fileId: 'fil_memo', name: 'memo.wav', mime: 'audio/wav', seq: 7 },
];
const files = { local: async (id: string) => { if (id === 'fil_gone') throw new Error('not on any PC'); return `C:/blobs/${id}`; } } as never;

test('voiceInputs: a model that hears gets the recording beside its words; one without ears gets nothing extra', async () => {
  assert.deepEqual(await voiceInputs({ files }, recordings, hearing), [
    { type: 'audio', path: 'C:/blobs/fil_1', name: 'voice.webm', mime: 'audio/webm', text: voiceNote(4) },
    { type: 'audio', path: 'C:/blobs/fil_memo', name: 'memo.wav', mime: 'audio/wav', text: recordingNote(7, 'memo.wav') },
  ], 'the unreachable one is left out; its text stands alone');
  assert.match(recordingNote(7, 'memo.wav'), /#7 .*memo\.wav, the recording itself; its transcript stands with line #7/);
  assert.equal((await voiceInputs({ files }, recordings, listening)).length, 2, 'a known listening family through chat completions');
  assert.deepEqual(await voiceInputs({ files }, recordings, deaf), [], 'no audio for a model that does not hear');
  assert.deepEqual(await voiceInputs({ files }, recordings, { ...hearing, functions: ['image'] } as never), [], 'a functions model never hears');
  assert.deepEqual(await voiceInputs({ files }, recordings, undefined), [], 'no model info, no audio');
  assert.deepEqual(await voiceInputs({ files }, recordings, { engine: 'openai', model: 'gpt-4o-audio-preview', caps: {} } as never), [], 'the OpenAI adapter passes no audio in a turn');
  assert.deepEqual(await voiceInputs({ files }, undefined, hearing), []);
  assert.match(voiceNote(4), /#4 .*voice message itself.*line #4 is its fast transcript/);
});

test('delta() names the recordings of the voice messages it shows, not of lines seen before', () => {
  const f = fixture();
  const chat = f.chats.create({ title: 'Voice', agentIds: [f.vid.id], createdBy: 'human' });
  const voice = (fileId: string, body: string) =>
    f.chats.send({ conversationId: chat.id, body, authorId: 'human', attachments: [audio(fileId)], meta: { dictation: { fileId } } });
  const older = voice('fil_old', 'Old voice message');
  const fresh = voice('fil_new', 'Ruf bitte den Vermieter an');
  f.chats.send({ conversationId: chat.id, body: 'Typed only', authorId: 'human' });
  const delta = f.context.delta({ agent: f.vid, conversationId: chat.id, sinceSeq: older.seq });
  assert.match(delta.text, /Ruf bitte den Vermieter an/, 'the fast transcript is the line itself');
  assert.deepEqual(delta.voice, [{ fileId: 'fil_new', name: 'fil_new.webm', mime: 'audio/webm', seq: fresh.seq, spoken: true }]);
  const none = f.context.delta({ agent: f.vid, conversationId: chat.id, sinceSeq: fresh.seq });
  assert.equal(none.voice, undefined, 'nothing to hear in the typed line');
});

test('a recording\'s tagged transcript (voice/retake.ts) reads with its marks and the legend, once', () => {
  const f = fixture();
  const chat = f.chats.create({ title: 'Tagged', agentIds: [f.vid.id], createdBy: 'human' });
  addFile(f.db, 'fil_a', 'memo.wav', 'audio/wav', '⟦@Stan⟧Ruf den ⟦?Vermieter|60%|Vermesser 30%|leise⟧ an.');
  addFile(f.db, 'fil_b', 'memo2.wav', 'audio/wav', 'Und ⟦?morgen|50%⟧ den Notar.');
  f.chats.send({ conversationId: chat.id, body: 'Zwei Aufnahmen', authorId: 'human', attachments: [{ fileId: 'fil_a', name: 'memo.wav', mime: 'audio/wav', size: 1234 }] });
  f.chats.send({ conversationId: chat.id, body: 'Noch eine', authorId: 'human', attachments: [{ fileId: 'fil_b', name: 'memo2.wav', mime: 'audio/wav', size: 1234 }] });
  const delta = f.context.delta({ agent: f.vid, conversationId: chat.id, sinceSeq: 0 });
  assert.match(delta.text, /Transcript:\n.*⟦\?Vermieter\|60%\|Vermesser 30%\|leise⟧/, 'the unsure place inline');
  assert.match(delta.text, /⟦\?morgen\|50%/);
  assert.equal(delta.text.split(MARKS_LEGEND).length, 2, 'the legend once');
});

test('delta() names an attached recording of a person\'s line too (a to-do\'s, the float bar\'s, a call\'s)', () => {
  const f = fixture();
  const chat = f.chats.create({ title: 'Memo', agentIds: [f.vid.id], createdBy: 'human' });
  const memo = f.chats.send({ conversationId: chat.id, body: 'Hier die Aufnahme', authorId: 'human', attachments: [audio('fil_memo', 'audio/wav')] });
  const delta = f.context.delta({ agent: f.vid, conversationId: chat.id, sinceSeq: 0 });
  assert.deepEqual(delta.voice, [{ fileId: 'fil_memo', name: 'fil_memo.webm', mime: 'audio/wav', seq: memo.seq }]);
});
