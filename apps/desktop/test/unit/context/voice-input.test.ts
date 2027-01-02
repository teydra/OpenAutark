// Recordings to a model that hears (context/voice-input.ts, delta.ts): a person's voice message or attached recording goes
// along as audio beside its stored fast transcript only when the turn's model hears audio (hearsInTurn, the one check); a
// model without ears gets the text alone; typed-only, agent and status lines carry none; the newest MAX_VOICE_INPUTS;
// a file that cannot be fetched is left out when its line holds its words; delta() names the recordings of the lines it
// shows, not older ones. 2.1.84: for a model that hears, such a line reads as the recording's first and last words around
// its marker, and the recording carries the words the line leaves out (for wherever its sound does not go).
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './fixture.ts';
import { recordingNote, unheardNote, voiceInputs, voiceNote, type VoiceRecording } from '../../../src/runtime/context/voice-input.ts';
import type { EngineId } from '../../../src/shared/model/providers.ts';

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

// 2.1.84 review (finding 1): the words are the floor, the sound the extra – a recording whose line shows only its ends
// carries its words, read wherever its sound does not reach the model; a file that cannot be fetched goes as its words.
test('voiceInputs: a heard recording carries its full words; one that cannot be fetched goes as those words, never as nothing', async () => {
  const said = 'Ruf bitte morgen den Vermieter an und frag nach dem Schlüssel für den Keller';
  const numbered: VoiceRecording[] = [
    { fileId: 'fil_1', name: 'voice.webm', mime: 'audio/webm', seq: 4, spoken: true, n: 1, words: said },
    { fileId: 'fil_gone', name: 'old.webm', mime: 'audio/webm', seq: 6, spoken: true, n: 2, words: 'Das Angebot gilt bis Freitag, sag es bitte Tim' },
    { fileId: 'fil_memo', name: 'memo.wav', mime: 'audio/wav', seq: 7, n: 3, words: 'Transkript des Memos' },
    { fileId: 'fil_gone', name: 'empty.webm', mime: 'audio/webm', seq: 8, n: 4 },
  ];
  const items = await voiceInputs({ files }, numbered, hearing);
  assert.deepEqual(items[0], { type: 'audio', path: 'C:/blobs/fil_1', name: 'voice.webm', mime: 'audio/webm', text: voiceNote(4, 1), instead: unheardNote(numbered[0]) });
  assert.equal(unheardNote(numbered[0]), `(recording 1, #4: its sound did not come along – here is what was said, as the speech service heard it; line #4 shows only its first and last words)\n${said}`);
  assert.deepEqual(items[1], { type: 'text', text: unheardNote(numbered[1]) }, 'the file is not on this PC: its words in its place');
  assert.match((items[1] as { text: string }).text, /Das Angebot gilt bis Freitag, sag es bitte Tim/);
  assert.equal(unheardNote(numbered[2]), '(recording 3, #7: memo.wav – its sound did not come along; here is its transcript)\nTranskript des Memos');
  assert.deepEqual(items[3], { type: 'text', text: '(recording 4, #8: empty.webm could not be attached – its file is not on this PC and could not be fetched, and it has no words yet)' }, 'never left out in silence');
  assert.equal(items.length, 4);
});

// 2.1.84 (owner 21.12.2026, 1.1.2 #359): a model that hears does not read the plain service's long text of a recording it
// gets as audio – only its first and last words, as the person sees them, around "[recording N, m:ss, audio attached]".
test('delta() for a model that hears: a voice message reads as its ends around the recording marker, typed lines as typed', () => {
  const f = fixture();
  const chat = f.chats.create({ title: 'Voice', agentIds: [f.vid.id], createdBy: 'human' });
  const long = 'Okay also ich wollte sagen dass wir morgen früh nach Verona fahren und dort das Paket für die Brille abholen müssen bevor der Laden schließt';
  const take = { fileId: 'fil_long', name: 'take.wav', mime: 'audio/wav', size: 9000, durationMs: 101_000 };
  const first = f.chats.send({ conversationId: chat.id, body: 'Vorher getippt', authorId: 'human' });
  const voice = f.chats.send({ conversationId: chat.id, body: long, authorId: 'human', attachments: [take], meta: { dictation: { fileId: 'fil_long' } } });
  f.chats.send({ conversationId: chat.id, body: 'Und noch getippt', authorId: 'human' });
  const hears = f.context.delta({ agent: f.vid, conversationId: chat.id, sinceSeq: first.seq - 1, hears: true });
  assert.match(hears.text, /Okay also ich wollte sagen dass … \[recording 1, 1:41, audio attached\] … abholen müssen bevor der Laden schließt/);
  assert.doesNotMatch(hears.text, /Verona/, 'the long plain text stays out: the model hears the words itself');
  assert.doesNotMatch(hears.text, /⟦Diktat⟧/);
  assert.match(hears.text, /Vorher getippt/);
  assert.match(hears.text, /Und noch getippt/, 'typed lines stand as typed');
  assert.deepEqual(hears.voice, [{ fileId: 'fil_long', name: 'take.wav', mime: 'audio/wav', seq: voice.seq, spoken: true, n: 1, words: long }], 'the words the line leaves out go with the recording');
  assert.match(voiceNote(voice.seq, 1), /recording 1, #\d+: the voice message itself – line #\d+ shows only its first and last words/);
  const deafDelta = f.context.delta({ agent: f.vid, conversationId: chat.id, sinceSeq: first.seq - 1 });
  assert.match(deafDelta.text, /nach Verona fahren/, 'a model without ears reads the whole text');
  assert.doesNotMatch(deafDelta.text, /audio attached/);
});
