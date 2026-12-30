// Recordings to a model that hears (context/voice-input.ts, delta.ts): a person's voice message or attached recording goes
// along as audio beside its stored fast transcript only when the turn's model hears audio (hearsInTurn, the one check); a
// model without ears gets the text alone; typed-only, agent and status lines carry none; the newest MAX_VOICE_INPUTS;
// a file that cannot be fetched is left out when its line holds its words; delta() names the recordings of the lines it
// shows, not older ones. 2.1.84: for a model that hears, such a line reads as the recording's first and last words around
// its marker, and the recording carries the words the line leaves out (for wherever its sound does not go).
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addFile, fixture } from './fixture.ts';
import { MARKS_LEGEND } from '../../../src/shared/voice/marks.ts';
import { MAX_VOICE_INPUTS, recordingNote, unheardNote, voiceInputs, voiceNote, voiceRecordings, type VoiceRecording } from '../../../src/runtime/context/voice-input.ts';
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

test('a recording\'s transcript (voice/retake.ts) reads plain with its notes under it and the legend, once – one stored before 0.3.78 too', () => {
  const f = fixture();
  const chat = f.chats.create({ title: 'Tagged', agentIds: [f.vid.id], createdBy: 'human' });
  addFile(f.db, 'fil_a', 'memo.wav', 'audio/wav', '⟦@Stan⟧Ruf den ⟦?Vermieter|60%|Vermesser 30%|leise⟧ an.');
  addFile(f.db, 'fil_b', 'memo2.wav', 'audio/wav', '<words>Und morgen den Notar.</words><notes>"morgen" 50 %</notes>');
  f.chats.send({ conversationId: chat.id, body: 'Zwei Aufnahmen', authorId: 'human', attachments: [{ fileId: 'fil_a', name: 'memo.wav', mime: 'audio/wav', size: 1234 }] });
  f.chats.send({ conversationId: chat.id, body: 'Noch eine', authorId: 'human', attachments: [{ fileId: 'fil_b', name: 'memo2.wav', mime: 'audio/wav', size: 1234 }] });
  const delta = f.context.delta({ agent: f.vid, conversationId: chat.id, sinceSeq: 0 });
  assert.match(delta.text, /Transcript:\n\s*⟦@Stan⟧ Ruf den Vermieter an\.\n\s*⟦Heard: "Vermieter" 60%, maybe "Vermesser" 30%; leise⟧/, 'an old stored one');
  assert.match(delta.text, /Und morgen den Notar\.\n\s*⟦Heard: "morgen" 50 %⟧/);
  assert.doesNotMatch(delta.text, /<words|<notes/);
  assert.equal(delta.text.split(MARKS_LEGEND).length, 2, 'the legend once');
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

test('delta() for a model that hears: a partly typed line keeps its typed words, each dictated span becomes its recording\'s ends', () => {
  const f = fixture();
  const chat = f.chats.create({ title: 'Mixed', agentIds: [f.vid.id], createdBy: 'human' });
  const typed = 'Hallo Tim, ';
  const said = 'bitte schau dir das Angebot für die Brille an und sag mir ob es sich lohnt';
  const body = `${typed}${said}`;
  const memo = { fileId: 'fil_said', name: 'take.wav', mime: 'audio/wav', size: 9000, durationMs: 5_000 };
  f.chats.send({ conversationId: chat.id, body, authorId: 'human', attachments: [memo], meta: { marks: { dictated: [{ start: typed.length, end: body.length }] } } });
  const hears = f.context.delta({ agent: f.vid, conversationId: chat.id, sinceSeq: 0, hears: true });
  assert.match(hears.text, /Hallo Tim, bitte schau dir das Angebot … \[recording 1, 0:05, audio attached\] … mir ob es sich lohnt/);
  assert.match(hears.text, /\(recording 1: attached as audio – heard by me, so its transcript is left out here\)/);
  assert.equal(hears.voice?.[0]?.words, said, 'the dictated span, not the typed words');
});

test('delta() for a model that hears: an attached recording carries its transcript as its words', () => {
  const f = fixture();
  const chat = f.chats.create({ title: 'Memo', agentIds: [f.vid.id], createdBy: 'human' });
  addFile(f.db, 'fil_memo', 'memo.wav', 'audio/wav', 'Das Angebot gilt bis Freitag, sag es bitte Tim und dem Notar');
  f.chats.send({ conversationId: chat.id, body: 'Hier die Aufnahme', authorId: 'human', attachments: [{ fileId: 'fil_memo', name: 'memo.wav', mime: 'audio/wav', size: 1234 }] });
  const hears = f.context.delta({ agent: f.vid, conversationId: chat.id, sinceSeq: 0, hears: true });
  assert.doesNotMatch(hears.text, /Notar/, 'the line leaves the transcript out');
  assert.equal(hears.voice?.[0]?.words, 'Das Angebot gilt bis Freitag, sag es bitte Tim und dem Notar');
  const deaf = f.context.delta({ agent: f.vid, conversationId: chat.id, sinceSeq: 0 });
  assert.equal(deaf.voice?.[0]?.words, undefined, 'a model without ears reads the transcript in the line');
});

test('delta() names an attached recording of a person\'s line too (a to-do\'s, the float bar\'s, a call\'s)', () => {
  const f = fixture();
  const chat = f.chats.create({ title: 'Memo', agentIds: [f.vid.id], createdBy: 'human' });
  const memo = f.chats.send({ conversationId: chat.id, body: 'Hier die Aufnahme', authorId: 'human', attachments: [audio('fil_memo', 'audio/wav')] });
  const delta = f.context.delta({ agent: f.vid, conversationId: chat.id, sinceSeq: 0 });
  assert.deepEqual(delta.voice, [{ fileId: 'fil_memo', name: 'fil_memo.webm', mime: 'audio/wav', seq: memo.seq }]);
});
