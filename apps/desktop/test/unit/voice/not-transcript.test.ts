// 2.1.84 (21.12.2026): a model that hears answered "Die Audiodatei konnte nicht angehängt werden. Bitte lade sie als WAV,
// MP3, M4A, WebM oder OGG hoch." for a 41 s voice message, and that answer became the person's words. voice/not-transcript.ts
// tells such an answer apart (each short sentence about the file failing, or the engine's own note); the listening way
// then asks once more on another account, then the chain goes on (service, login, local); nothing of it is stored with
// the file, and a stored one from before is heard again. When every way only answered about the file, the error does not
// wait for more tries (mayPass) – the message shows its transcript is missing (media/dictation-not-transcript.test.ts).
// Owns: these assertions only. Never: a real model, the network or a person's recording.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WorkforceError } from '../../../src/shared/errors.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { Listener, ListenInput } from '../../../src/runtime/decision/listener.ts';
import { listenWords, spokenText } from '../../../src/runtime/voice/listen-transcribe.ts';
import { isNotTranscript, NOT_A_TRANSCRIPT, notTranscript } from '../../../src/runtime/voice/not-transcript.ts';
import { mayPass, storedHearing } from '../../../src/runtime/voice/hear-file.ts';
import { Transcriber, type FetchFn } from '../../../src/runtime/voice/transcribe.ts';
import { quietLog } from './local-fixture.ts';

const INCIDENT ='Die Audiodatei konnte nicht angehängt werden. Bitte lade sie als WAV, MP3, M4A, WebM oder OGG hoch.';

const ANSWERS_ABOUT_THE_FILE = [
  INCIDENT,
  'Leider konnte ich die Sprachnachricht nicht abspielen. Kannst du sie bitte noch einmal schicken?',
  'Die Datei konnte nicht geladen werden.',
  "I'm sorry, but I can't access the audio file. Could you please upload it again?",
  'The audio could not be attached. Please upload it as WAV, MP3, M4A, WebM or OGG.',
  "I don't see any audio attached to your message. Please share the recording and I'll transcribe it.",
  '[audio content omitted because unsupported audio format; use wav, mp3, m4a, webm, or ogg]',
  "Désolé, je n'ai pas pu lire le fichier audio. Pouvez-vous le renvoyer ?",
  'Lo siento, no puedo acceder al archivo de audio. ¿Puedes subirlo de nuevo?',
  "Mi dispiace, non riesco ad aprire il file audio. Puoi caricarlo di nuovo?",
  'Desculpe, não consegui abrir o arquivo de áudio. Pode enviá-lo novamente?',
  'Het audiobestand kon niet worden geladen. Upload het opnieuw.',
];

const SPOKEN_WORDS = [
  'Bitte buche den Zug für Montag.',
  'Die Datei mit dem Angebot schicke ich dir morgen, lade sie dann bitte in den Ordner hoch und sag Anna Bescheid.',
  'Kannst du mir die Audiodatei vom Meeting gestern schicken? Ich brauche sie für das Protokoll.',
  'Please upload the slides before Friday.',
  'Leider kann ich morgen nicht kommen.',
  'Ich habe die WAV-Datei gelöscht, weil sie zu groß war.',
  `${INCIDENT} ${'Danach rufen wir den Kunden an und besprechen, wie wir die Lieferung bis Freitag schaffen. '.repeat(3)}`,
];

test('notTranscript: an answer about the recording in many languages, the engine\'s own note too', () => {
  for (const answer of ANSWERS_ABOUT_THE_FILE) assert.equal(notTranscript(answer), true, answer);
});

test('notTranscript: spoken words that mention a file, an upload or a failure stay words; so does a longer dictation', () => {
  for (const words of SPOKEN_WORDS) assert.equal(notTranscript(words), false, words);
  assert.equal(notTranscript(''), false);
});

test('spokenText: an answer about the file is an error, not text – unless the speech-to-text way heard the same', () => {
  assert.throws(() => spokenText(INCIDENT), (error: unknown) => isNotTranscript(error) && (error as WorkforceError).message === NOT_A_TRANSCRIPT);
  assert.throws(() => spokenText(`„${INCIDENT}“`), (error: unknown) => isNotTranscript(error), 'in quotes too');
  assert.equal(spokenText('Bitte buche den Zug für Montag.'), 'Bitte buche den Zug für Montag.');
  assert.equal(spokenText(INCIDENT, 'Die Audiodatei konnte nicht angehängt werden, bitte lade sie als WAV hoch.'), INCIDENT, 'the person said it');
  assert.throws(() => spokenText(INCIDENT, 'Bitte buche den Zug für Montag.'), (error: unknown) => isNotTranscript(error));
  assert.equal(mayPass(new WorkforceError('unavailable', 'busy')), true);
  assert.equal(mayPass(new WorkforceError('unavailable', NOT_A_TRANSCRIPT, { details: { notTranscript: true } })), false, 'no five delayed tries of the same answer');
});

/** A listener whose accounts answer in turn: `answers[accountId]`; it records what it was asked. */
function listenerOf(answers: Record<string, string>) {
  const asked: ListenInput[] = [];
  const listen: Listener = async (input) => {
    asked.push(input);
    const account = Object.keys(answers).find((id) => !(input.avoid ?? []).includes(id));
    if (!account) throw new WorkforceError('unavailable', 'No model that hears can run now.');
    return { text: answers[account]!, modelId: `ollama:${account}`, accountId: account, paid: false };
  };
  return { listen, asked };
}

const ASK: ListenInput = { audio: { path: '/files/x', name: 'take.wav', mime: 'audio/wav' }, use: 'stt', allowPaid: false, avoid: ['acc_key'], system: 's', prompt: 'p' };

test('listenWords: an answer about the file is asked once more on another account; both answering so: the error stands', async () => {
  const second = listenerOf({ acc_a: INCIDENT, acc_b: 'Bitte buche den Zug für Montag.' });
  assert.equal(await listenWords(second.listen, ASK), 'Bitte buche den Zug für Montag.');
  assert.deepEqual(second.asked.map((input) => input.avoid), [['acc_key'], ['acc_key', 'acc_a']], 'the first account left out, the key still out');

  const both = listenerOf({ acc_a: INCIDENT, acc_b: 'The audio could not be attached. Please upload it again.' });
  await assert.rejects(listenWords(both.listen, ASK), (error: unknown) => isNotTranscript(error));
  assert.equal(both.asked.length, 2);

  const alone = listenerOf({ acc_a: INCIDENT });
  await assert.rejects(listenWords(alone.listen, ASK), (error: unknown) => isNotTranscript(error), 'no other account: the first failure');
  const fine = listenerOf({ acc_a: 'Hallo Welt' });
  assert.equal(await listenWords(fine.listen, ASK), 'Hallo Welt');
  assert.equal(fine.asked.length, 1, 'words are asked once');
});

const FILE_ID = 'e'.repeat(64);

/** A transcriber with a listening model (two accounts' answers), the transcription service (`service`: its text, or a 500). */
function rig(listenAnswers: Record<string, string>, service?: string) {
  const asked: string[] = [];
  const stored = new Map<string, string>();
  const account = { id: 'acc_1', provider: 'compatible', label: 'Groq', auth: 'api_key', baseUrl: 'https://api.groq.example/v1', state: 'ok', priority: 0, enabled: true, detected: false, createdAt: 1 };
  const hearer = { id: 'acc_l', provider: 'ollama', label: 'Ollama', auth: 'none', baseUrl: 'http://127.0.0.1:11434/v1', state: 'ok', priority: 0, enabled: true, detected: false, createdAt: 1 };
  const sttModel = { id: 'compatible:whisper-1', provider: 'compatible', model: 'whisper-1', name: 'whisper-1', engine: 'compatible', efforts: [], caps: {}, tier: 'strong', strengths: {}, available: true, accounts: ['acc_1'], functions: ['stt'] };
  const listening = { id: 'ollama:gemini-3-flash', provider: 'ollama', model: 'gemini-3-flash', name: 'Gemini', engine: 'compatible', efforts: [], caps: { audioIn: true }, tier: 'strong', strengths: {}, available: true, accounts: ['acc_l'] };
  const settings = { profile: { language: 'de-DE' }, voice: { vocabulary: [] }, routing: { functions: {}, allowPaidFallback: true } };
  const db = {
    get: (sql: string, params: unknown[]) => (sql.includes('text_preview') && stored.has(String(params[0])) ? { text_preview: stored.get(String(params[0])) } : undefined),
    run: (sql: string, params: unknown[]) => { if (sql.startsWith('UPDATE files SET text_preview')) stored.set(String(params[1]), String(params[0])); return { changes: 1 }; },
  };
  const services = {
    paths: { data: '/data', temp: '/data' }, log: quietLog, clock: { now: () => 10 }, host: { media: {} },
    settings: { get: () => settings, update: () => settings },
    catalog: { list: () => (service === undefined ? [listening] : [sttModel, listening]) },
    accounts: {
      get: (id: string) => (id === 'acc_1' ? account : id === 'acc_l' ? hearer : undefined),
      candidates: (_engine?: string, model?: string) => (model === 'gemini-3-flash' ? [hearer] : [account]),
      apiKey: async () => 'sk-test', list: () => [],
    },
    files: { get: (id: string) => (id === FILE_ID ? { id, mime: 'audio/wav', name: 'Dictation.wav', size: 100, createdAt: 1 } : undefined), read: async () => new Uint8Array(100), path: (id: string) => `/files/${id}`, local: async (id: string) => `/files/${id}` },
    secrets: { redact: (text: string) => text }, db,
  } as unknown as RuntimeServices;
  const fetch: FetchFn = async () => { asked.push('service'); return new Response(JSON.stringify({ text: service })); };
  const fake = listenerOf(listenAnswers);
  const listener: Listener = async (input) => { asked.push(`listener ${(input.avoid ?? []).join(',')}`.trim()); return fake.listen(input); };
  const transcriber = new Transcriber({ services: () => services, fetch, listener, systemLocale: () => 'de-AT' });
  return { transcriber, asked, stored, services };
}

test('hearFile: the listener\'s answer about the file is never the text – asked again elsewhere, then the next way; nothing of it stored', async () => {
  const again = rig({ acc_a: INCIDENT, acc_b: 'Bitte buche den Zug für Montag.' });
  assert.equal((await again.transcriber.hearFile(FILE_ID, { purpose: 'dictation' })).text, 'Bitte buche den Zug für Montag.');
  assert.deepEqual(again.asked, ['listener', 'listener acc_a']);
  assert.equal(again.stored.get(FILE_ID), 'Bitte buche den Zug für Montag.');

  const next = rig({ acc_a: INCIDENT, acc_b: INCIDENT }, 'Ruf den Vermieter an.');
  const heard = await next.transcriber.hearFile(FILE_ID, { purpose: 'dictation' });
  assert.deepEqual([heard.text, heard.by], ['Ruf den Vermieter an.', 'service']);
  assert.deepEqual(next.asked, ['listener', 'listener acc_a', 'service'], 'the service after the listener (the chain\'s own order)');
  assert.equal(next.stored.get(FILE_ID), 'Ruf den Vermieter an.', 'the service\'s words stored, never the refusal');
});

test('hearFile: when every way only answered about the file, it fails at once with that reason and stores nothing', async () => {
  const none = rig({ acc_a: INCIDENT });
  await assert.rejects(none.transcriber.hearFile(FILE_ID, { purpose: 'dictation' }), (error: unknown) => isNotTranscript(error) && !mayPass(error));
  await assert.rejects(none.transcriber.hearFile(FILE_ID, { purpose: 'file' }), (error: unknown) => isNotTranscript(error), 'an agent asking gets no refusal as text either');
  assert.equal(none.stored.size, 0);
});

test('a refusal stored as a file\'s text before 2.1.84 is no stored transcript: the recording is heard again', async () => {
  const t = rig({ acc_a: 'Bitte buche den Zug für Montag.' });
  t.stored.set(FILE_ID, INCIDENT);
  assert.equal(storedHearing(t.services.db, FILE_ID), undefined);
  assert.equal((await t.transcriber.hearFile(FILE_ID, { purpose: 'file' })).text, 'Bitte buche den Zug für Montag.');
  assert.deepEqual(t.asked, ['listener']);
  assert.equal(storedHearing(t.services.db, FILE_ID), 'Bitte buche den Zug für Montag.', 'replaced by the words');
  t.stored.set(FILE_ID, 'Ruf Anna an.');
  assert.equal(storedHearing(t.services.db, FILE_ID), 'Ruf Anna an.');
});
