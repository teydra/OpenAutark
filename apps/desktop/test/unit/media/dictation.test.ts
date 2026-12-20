// B-078 (live analysis 06.11.): dictation becomes text (runtime/media/dictation.ts) – a person's message that is only a
// recording gets the (redacted) transcript as its body, marked meta.dictation, once; the agents' context reads that
// text and the attachment only says so (no second transcription); a message with words of its own stays as it is;
// without speech to text nothing changes; a quick task posted with only a recording gets its title from the transcript;
// a message another PC wrote (its recording's bytes not here) is left to that PC and read by its synced meta.dictation.
// B-082: the body is plain; the hearing's unsure places travel as meta.marks and the agent's view writes them in.
// Owns: these assertions only. Never: a network, real timers beyond setImmediate, or a real engine.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import type { Attachment } from '../../../src/shared/model/chat.ts';
import type { FileRef } from '../../../src/shared/model/system.ts';
import { ORIGINS } from '../../../src/shared/model/origin.ts';
import { DICTATED } from '../../../src/runtime/context/attachments.ts';
import { Dictation, dictated } from '../../../src/runtime/media/dictation.ts';
import { MessageRepo } from '../../../src/runtime/chat/message-repo.ts';
import { againIn, PACE } from '../../../src/shared/flow/again.ts';
import { HEAR_TRIES } from '../../../src/runtime/voice/hear-file.ts';
import { encodeWav } from '../../../src/shared/voice/wav.ts';
import { sttSetup, transcriptResponse } from './stt-fixture.ts';
import { voicedWav } from './fixtures.ts';

type Setup = ReturnType<typeof sttSetup>;
const asAttachment = (file: FileRef): Attachment => ({ fileId: file.id, name: file.name, mime: file.mime, size: file.size });
const voice = (t: Setup, file: FileRef, body = '') => t.h.chats.send({ conversationId: t.chat.id, body, authorId: 'human', attachments: [asAttachment(file)] });

async function until(check: () => boolean, label: string): Promise<void> {
  for (let i = 0; i < 200; i++) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.fail(label);
}

test('a voice message becomes its own text, marked as dictation; the agents read that text, not the recording again', async () => {
  const t = sttSetup({ respond: () => transcriptResponse('Please book the venue for Friday. The code is hunter2.') });
  try {
    const file = await t.put(voicedWav(2000), 'voice.wav', 'audio/wav');
    const message = voice(t, file);
    await until(() => Boolean(t.h.chats.message(message.id)?.body), 'the transcript arrives in the body');
    const stored = t.h.chats.message(message.id)!;
    assert.equal(stored.body, 'Please book the venue for Friday. The code is secret://sec_pw.', 'redacted');
    assert.deepEqual(stored.meta.dictation, { fileId: file.id });
    assert.equal(dictated(t.h.db, file.id), true);
    assert.ok(t.h.of('message.updated').some((event) => (event as { id: string }).id === message.id));
    await t.context.prepare({ agentId: 'ag_ada', conversationId: t.chat.id, sinceSeq: 0 });
    const delta = t.context.delta({ agent: t.h.org.require('ag_ada'), conversationId: t.chat.id, sinceSeq: 0 });
    assert.match(delta.text, /Please book the venue for Friday/);
    assert.ok(delta.text.includes(`(${DICTATED})`), 'the attachment only says where its words are');
    assert.equal(delta.text.match(/Please book the venue/g)?.length, 1, 'the words once');
    assert.equal(t.calls.count, 1, 'one transcription for everyone');
  } finally { t.temp.cleanup(); }
});

test('audit 20.12.2026: a long voice message keeps all its words – no cut at 20,000 characters', async () => {
  const said = `${'Wir planen den Launch im März und brauchen dafür noch Zeit. '.repeat(500)}Ende.`; // 30,005 characters
  const t = sttSetup({ respond: () => transcriptResponse(said) });
  try {
    const file = await t.put(voicedWav(2000), 'long.wav', 'audio/wav');
    const message = voice(t, file);
    await until(() => Boolean(t.h.chats.message(message.id)?.body), 'the transcript arrives in the body');
    const body = t.h.chats.message(message.id)!.body;
    assert.ok(body.length > 29_000, `whole: ${body.length}`);
    assert.match(body, /Ende\.$/);
  } finally { t.temp.cleanup(); }
});

test('B-082: the heard text is a plain body, its unsure places meta.marks; the agent reads them written in', async () => {
  const t = sttSetup({ respond: () => transcriptResponse('Book ⟦?Teydra|60%|Tedra 30%⟧ for Friday.') });
  try {
    const file = await t.put(voicedWav(1000), 'voice.wav', 'audio/wav');
    const message = voice(t, file);
    await until(() => Boolean(t.h.chats.message(message.id)?.body), 'the transcript arrives in the body');
    const stored = t.h.chats.message(message.id)!;
    assert.equal(stored.body, 'Book Teydra for Friday.');
    assert.deepEqual(stored.meta.marks, { uncertain: [{ start: 5, end: 11, pct: 60, alts: [{ t: 'Tedra', pct: 30 }] }] });
    assert.deepEqual(stored.meta.dictation, { fileId: file.id });
    await t.context.prepare({ agentId: 'ag_ada', conversationId: t.chat.id, sinceSeq: 0 });
    const delta = t.context.delta({ agent: t.h.org.require('ag_ada'), conversationId: t.chat.id, sinceSeq: 0 });
    assert.ok(delta.text.includes('Book ⟦?Teydra|60%|Tedra 30%⟧ for Friday.'), delta.text);
  } finally { t.temp.cleanup(); }
});

test('C30: a voice message heard on arrival gets its pauses as stamps; the body stays plain, the agent reads them', async () => {
  const text = 'Ich nehme den ersten Entwurf. Nein, doch lieber den zweiten.';
  const t = sttSetup({ respond: () => transcriptResponse(text) });
  try {
    const rate = 16_000;
    const spoken = Float32Array.from({ length: 13 * rate }, (_, n) => (n >= 4 * rate && n < 9 * rate ? 0 : 0.2 * Math.sin(n / 12)));
    const file = await t.put(encodeWav(spoken, rate), 'voice.wav', 'audio/wav');
    const message = voice(t, file);
    await until(() => Boolean(t.h.chats.message(message.id)?.body), 'the transcript arrives in the body');
    const stored = t.h.chats.message(message.id)!;
    assert.equal(stored.body, text);
    assert.deepEqual(stored.meta.marks, { stamps: [{ at: text.indexOf('Nein'), say: 'pause 5 s' }] });
    await t.context.prepare({ agentId: 'ag_ada', conversationId: t.chat.id, sinceSeq: 0 });
    const delta = t.context.delta({ agent: t.h.org.require('ag_ada'), conversationId: t.chat.id, sinceSeq: 0 });
    assert.ok(delta.text.includes('Entwurf. ⟦~pause 5 s⟧ Nein'), delta.text);
  } finally { t.temp.cleanup(); }
});

test('a message with its own words, or without speech to text, stays as it is', async () => {
  const t = sttSetup({ respond: () => transcriptResponse('heard') });
  const off = sttSetup({ stt: 'missing' });
  try {
    const file = await t.put(voicedWav(1000), 'note.wav', 'audio/wav');
    const typed = voice(t, file, 'listen to this');
    const quiet = voice(off, await off.put(voicedWav(1000), 'note.wav', 'audio/wav'));
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.equal(t.h.chats.message(typed.id)!.body, 'listen to this');
    assert.equal(off.h.chats.message(quiet.id)!.body, '');
    assert.equal(off.calls.count, 0);
    assert.deepEqual(off.h.chats.message(quiet.id)!.meta.dictation, { fileId: (quiet.attachments ?? [])[0].fileId, failed: true }, 'nothing waits for it');
  } finally { t.temp.cleanup(); off.temp.cleanup(); }
});

test('a recording that yields no words is marked as heard-nothing at once: the held line goes out, agents read the recording', async () => {
  const t = sttSetup({ respond: () => transcriptResponse('   ') });
  try {
    const file = await t.put(voicedWav(1000), 'silence.wav', 'audio/wav');
    const message = voice(t, file);
    await until(() => Boolean(t.h.chats.message(message.id)?.meta.dictation), 'the end is marked');
    const stored = t.h.chats.message(message.id)!;
    assert.equal(stored.body, '');
    assert.deepEqual(stored.meta.dictation, { fileId: file.id, failed: true });
    assert.equal(dictated(t.h.db, file.id), false, 'no transcript in the body');
    assert.ok(t.h.of('message.updated').some((event) => (event as { id: string }).id === message.id), 'the waiting delivery hears it');
  } finally { t.temp.cleanup(); }
});

test('a quick task posted with only a recording gets its title and notes from the transcript', async () => {
  const t = sttSetup({ respond: () => transcriptResponse('Call the printer about the flyers. They are late again.') });
  try {
    const file = await t.put(voicedWav(1000), 'memo.wav', 'audio/wav');
    // B-080 F5: the quick task's files are on its own row (Task.files).
    const task = t.h.tasks.create({ title: 'memo.wav', origin: ORIGINS.intake, assigneeKind: 'human', createdBy: 'human', files: [asAttachment(file)] });
    await until(() => t.h.tasks.get(task.id)!.title !== 'memo.wav', 'the title follows the transcript');
    const renamed = t.h.tasks.get(task.id)!;
    assert.equal(renamed.title, 'Call the printer about the flyers.');
    assert.equal(renamed.notes, 'Call the printer about the flyers. They are late again.');
  } finally { t.temp.cleanup(); }
});

test('a message another PC wrote is transcribed there: here its synced body is read as the text, nothing is pulled or heard', async () => {
  const t = sttSetup({ respond: () => transcriptResponse('heard twice') });
  try {
    const file = await t.put(voicedWav(1000), 'far.wav', 'audio/wav');
    const waits: number[] = [];
    let pulls = 0;
    const services = t.services;
    rmSync(services.files.path(file.id)); // a synced row brings the files row, not the bytes
    Object.assign(services, { devices: { list: () => [], online: () => false, call: async () => { pulls++; return undefined; }, self: () => ({ id: 'dev_self' }) } });
    const dictation = new Dictation({ services: () => services, later: (_fn, ms) => { waits.push(ms); } });
    const message = t.h.chats.send({ conversationId: t.chat.id, body: '', authorId: 'human', attachments: [asAttachment(file)] });
    dictation.onMessage(message);
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.deepEqual(waits, [], 'no waits for bytes another PC holds');
    assert.equal(t.calls.count, 0, 'not transcribed here');
    assert.equal(t.h.chats.message(message.id)!.body, '');
    assert.equal(dictated(t.h.db, file.id), false);
    // The writing PC's transcript arrives with the row (meta.dictation travels; nothing local marks it).
    const row = new MessageRepo(t.h.db).get(message.id)!;
    new MessageRepo(t.h.db).update({ ...row, body: 'Words from the other PC.', meta: { ...row.meta, dictation: { fileId: file.id } } });
    assert.equal(dictated(t.h.db, file.id), true);
    await t.context.prepare({ agentId: 'ag_ada', conversationId: t.chat.id, sinceSeq: 0 });
    const delta = t.context.delta({ agent: t.h.org.require('ag_ada'), conversationId: t.chat.id, sinceSeq: 0 });
    assert.match(delta.text, /Words from the other PC/);
    assert.ok(delta.text.includes(`(${DICTATED})`));
    assert.equal(t.calls.count, 0, 'no second transcription');
    assert.equal(pulls, 0, 'no pull for a dictated recording');
  } finally { t.temp.cleanup(); }
});

test('Einfach-Runde 29.11.2026: the hearing on arrival and an agent share one stored text – the chain runs once per file, whoever asks first', async () => {
  const t = sttSetup({ respond: () => transcriptResponse('Please book the venue for Friday.') });
  try {
    const file = await t.put(voicedWav(2000), 'voice.wav', 'audio/wav');
    const message = voice(t, file);
    await until(() => Boolean(t.h.chats.message(message.id)?.body), 'the transcript arrives in the body');
    assert.equal(t.calls.count, 1);
    const agent = await t.stt.hearFile(file.id, { purpose: 'file' }); // what media.transcribe asks
    assert.equal(agent.text, 'Please book the venue for Friday.');
    assert.equal(t.calls.count, 1, 'the agent was answered from the text stored with the file');

    const other = await t.put(voicedWav(2100), 'second.wav', 'audio/wav'); // the other way round: an agent first, then the voice message
    assert.equal((await t.stt.hearFile(other.id, { purpose: 'file' })).text, 'Please book the venue for Friday.');
    assert.equal(t.calls.count, 2);
    const later = voice(t, other);
    await until(() => Boolean(t.h.chats.message(later.id)?.body), 'the voice message takes the stored text');
    assert.equal(t.h.chats.message(later.id)!.body, 'Please book the venue for Friday.');
    assert.equal(t.calls.count, 2, 'the arrival did not hear it again');
  } finally { t.temp.cleanup(); }
});

test('Einfach-Runde 29.11.2026: a hearing that failed is tried again after PACE.work waits, each longer; after the last try the line goes on', async () => {
  const t = sttSetup({ respond: () => { throw new TypeError('fetch failed'); } }); // no network: a failure that may pass
  try {
    const file = await t.put(voicedWav(1000), 'later.wav', 'audio/wav');
    const waits: Array<{ fn: () => void; ms: number }> = [];
    const dictation = new Dictation({ services: () => t.services, later: (fn, ms) => { waits.push({ fn, ms }); } });
    const message = voice(t, file);
    dictation.onMessage(message);
    for (let tries = 1; tries <= HEAR_TRIES; tries++) {
      await until(() => waits.length === tries, `wait number ${tries} is set`);
      waits[tries - 1].fn();
    }
    await until(() => Boolean(t.h.chats.message(message.id)?.meta.dictation), 'the end is marked once the tries are used up');
    assert.deepEqual(waits.map((wait) => wait.ms), Array.from({ length: HEAR_TRIES }, (_, i) => againIn(i + 1, PACE.work)));
    assert.deepEqual(t.h.chats.message(message.id)!.meta.dictation, { fileId: file.id, failed: true });
    assert.equal(t.h.chats.message(message.id)!.body, '');
  } finally { t.temp.cleanup(); }
});