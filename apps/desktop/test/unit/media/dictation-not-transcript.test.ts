// 2.1.84 (21.12.2026): a voice message whose hearing model answered about the file ("Die Audiodatei konnte nicht angehängt
// werden …") got that answer as its text. Now: the answer is no text (voice/not-transcript.ts) – another account is
// asked, then the chain's other ways; when none heard words the message is marked heard-nothing at once (meta.dictation
// failed: the page shows "Transcribe again" beside the player, agents get the recording), its recording stays attached
// and nothing is stored as its transcript. A sentence a person may dictate too ("Ich kann den Anhang nicht öffnen …") is
// never overruled by a guess: with no other way to hear the recording, it is the message's text.
// Owns: these assertions only. Never: a network, a real model or a person's recording (a made-up WAV).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Attachment } from '../../../src/shared/model/chat.ts';
import type { FileRef } from '../../../src/shared/model/system.ts';
import type { Listener } from '../../../src/runtime/decision/listener.ts';
import { Transcriber } from '../../../src/runtime/voice/transcribe.ts';
import { storedHearing } from '../../../src/runtime/voice/hear-file.ts';
import { sttSetup } from './stt-fixture.ts';
import { voicedWav } from './fixtures.ts';

const REFUSAL = 'Die Audiodatei konnte nicht angehängt werden. Bitte lade sie als WAV, MP3, M4A, WebM oder OGG hoch.';
const HEARER = { id: 'acc_l', provider: 'ollama', label: 'Ollama', auth: 'none', baseUrl: 'http://127.0.0.1:11434/v1', state: 'ok', priority: 0, enabled: true, detected: false, createdAt: 1 };
const LISTENING = { id: 'ollama:gemini-3-flash', provider: 'ollama', model: 'gemini-3-flash', name: 'Gemini', engine: 'compatible', efforts: [], caps: { audioIn: true }, tier: 'strong', strengths: {}, available: true, accounts: ['acc_l'] };

/** The media setup with only a model that hears (no transcription service, no local model); `answers` per account in turn. */
function listening(answers: Record<string, string>) {
  const t = sttSetup();
  const asked: string[][] = [];
  const listener: Listener = async (input) => {
    asked.push([...(input.avoid ?? [])]);
    const account = Object.keys(answers).find((id) => !(input.avoid ?? []).includes(id));
    if (!account) throw new Error('no account left');
    return { text: answers[account]!, modelId: LISTENING.id, accountId: account, paid: false };
  };
  Object.assign(t.services, {
    catalog: { list: () => [LISTENING], get: (id: string) => (id === LISTENING.id ? LISTENING : undefined) },
    accounts: { get: (id: string) => (id === HEARER.id ? HEARER : undefined), candidates: () => [HEARER], apiKey: async () => undefined, list: () => [] },
  });
  t.services.stt = new Transcriber({ services: () => t.services, listener });
  return { ...t, asked };
}

const asAttachment = (file: FileRef): Attachment => ({ fileId: file.id, name: file.name, mime: file.mime, size: file.size });

async function until(check: () => boolean, label: string): Promise<void> {
  for (let i = 0; i < 200; i++) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.fail(label);
}

test('a voice message whose every hearing answered about the file: marked transcript missing at once, recording kept, no refusal as text', async () => {
  const t = listening({ acc_a: REFUSAL, acc_b: 'The audio could not be attached. Please upload it as WAV, MP3, M4A, WebM or OGG.' });
  try {
    const file = await t.put(voicedWav(1000), 'Dictation 2026-12-21 16-32.wav', 'audio/wav');
    const message = t.h.chats.send({ conversationId: t.chat.id, body: '', authorId: 'human', attachments: [asAttachment(file)] });
    await until(() => Boolean(t.h.chats.message(message.id)?.meta.dictation), 'the end is marked');
    const stored = t.h.chats.message(message.id)!;
    assert.equal(stored.body, '', 'no text pretending to be the person\'s words');
    assert.deepEqual(stored.meta.dictation, { fileId: file.id, failed: true }, 'shown as not heard ("Transcribe again")');
    assert.deepEqual(stored.attachments?.map((one) => one.fileId), [file.id], 'the recording stays attached');
    assert.equal(storedHearing(t.h.db, file.id), undefined, 'nothing stored as its transcript');
    assert.deepEqual(t.asked, [[], ['acc_a']], 'asked once more on the other account, then no delayed tries of the same');
    await t.context.prepare({ agentId: 'ag_ada', conversationId: t.chat.id, sinceSeq: 0 });
    const delta = t.context.delta({ agent: t.h.org.require('ag_ada'), conversationId: t.chat.id, sinceSeq: 0 });
    assert.doesNotMatch(delta.text, /konnte nicht angehängt|could not be attached/, 'the agents never read the refusal as the person\'s words');
  } finally { t.temp.cleanup(); }
});

test('a voice message whose first hearing answered about the file and the second heard words: those words are its text', async () => {
  const t = listening({ acc_a: REFUSAL, acc_b: 'Bitte buche den Zug für Montag.' });
  try {
    const file = await t.put(voicedWav(1000), 'voice.wav', 'audio/wav');
    const message = t.h.chats.send({ conversationId: t.chat.id, body: '', authorId: 'human', attachments: [asAttachment(file)] });
    await until(() => Boolean(t.h.chats.message(message.id)?.body), 'the transcript arrives in the body');
    const stored = t.h.chats.message(message.id)!;
    assert.equal(stored.body, 'Bitte buche den Zug für Montag.');
    assert.deepEqual(stored.meta.dictation, { fileId: file.id });
    assert.equal(storedHearing(t.h.db, file.id), 'Bitte buche den Zug für Montag.');
  } finally { t.temp.cleanup(); }
});

test('a voice message whose words read like an answer about a file, with no other way to hear it: the person\'s words are its text', async () => {
  const words = 'Ich kann den Anhang nicht öffnen. Bitte schick ihn mir nochmal.';
  const t = listening({ acc_a: words, acc_b: 'Bitte buche den Zug für Montag.' });
  try {
    const file = await t.put(voicedWav(1000), 'Dictation 2026-12-21 19-30.wav', 'audio/wav');
    const message = t.h.chats.send({ conversationId: t.chat.id, body: '', authorId: 'human', attachments: [asAttachment(file)] });
    await until(() => Boolean(t.h.chats.message(message.id)?.body), 'the words arrive in the body');
    const stored = t.h.chats.message(message.id)!;
    assert.equal(stored.body, words, 'never lost as text');
    assert.deepEqual(stored.meta.dictation, { fileId: file.id });
    assert.equal(storedHearing(t.h.db, file.id), words);
    assert.deepEqual(t.asked, [[]], 'one hearing: a person may say it, no second account asked to overrule it');
  } finally { t.temp.cleanup(); }
});
