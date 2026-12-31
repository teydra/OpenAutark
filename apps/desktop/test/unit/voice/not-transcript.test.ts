// 2.1.84 (21.12.2026): a model that hears answered "Die Audiodatei konnte nicht angehängt werden. Bitte lade sie als WAV,
// MP3, M4A, WebM oder OGG hoch." for a voice message (41 s, then 2:09: Codex got the recording at a path without extension
// and omitted it, engines/codex/audio-path.ts), and that answer became the person's words. voice/not-transcript.ts tells
// such an answer apart in two kinds: 'model' – what only a model says (about itself, the formats it takes, the file it
// wants to transcribe) – is no transcript: the listening way asks once more on another account, then the chain goes on;
// 'doubt' – a sentence about the recording failing, which a person may dictate too – fails the listening way carrying its
// words: another way hears the recording, and when none does, the words stand. Decided when a text is stored, never again
// on reading it (no hearing on every read); a 'model' text stored before the fix is heard again once.
// Owns: these assertions only. Never: a real model, the network or a person's recording.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WorkforceError } from '../../../src/shared/errors.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { Listener, ListenInput } from '../../../src/runtime/decision/listener.ts';
import { listenWords } from '../../../src/runtime/voice/listen-transcribe.ts';
import { answerKind, doubtedWords, isNotTranscript, NOT_A_TRANSCRIPT, notTranscript, spokenText } from '../../../src/shared/voice/not-transcript.ts';
import { mayPass, storedHearing, storeHearing } from '../../../src/runtime/voice/hear-file.ts';
import { Transcriber, type FetchFn } from '../../../src/runtime/voice/transcribe.ts';
import { quietLog } from './local-fixture.ts';

const INCIDENT = 'Die Audiodatei konnte nicht angehängt werden. Bitte lade sie als WAV, MP3, M4A, WebM oder OGG hoch.';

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

/** Sentences a person dictates (the review's probe): none of them may be thrown away as "no transcript". */
const DICTATIONS = [
  'Ich konnte die Datei nicht öffnen.', 'Die Datei fehlt.', 'Das Audio fehlt.', 'Die Aufnahme ist leer.',
  'Die Sprachnachricht konnte nicht transkribiert werden.', 'Das Diktat wurde nicht transkribiert.', 'Der Anhang fehlt in der Mail.',
  'Ich kann die Aufnahme nicht hören.', 'Die Sprachnachricht kann ich nicht abspielen.', 'Warum kann ich die Sprachnachricht nicht abspielen?',
  'Kannst du die Datei nicht einfach hochladen?', 'Leider konnte ich die Datei nicht finden.', 'Ich kann die Datei nicht finden, schick sie mir bitte nochmal.',
  'Die Aufnahme hat nicht funktioniert.', 'Die Datei konnte nicht hochgeladen werden. Bitte prüf das.', 'Die Datei konnte nicht hochgeladen werden.',
  'Die Aufnahme vom Handy ist nicht angekommen.', 'Die Audiodatei wurde nicht gefunden.', 'Es gibt keine Datei im Ordner.',
  'Das Audio vom Call konnte nicht gespeichert werden.', 'Die Transkription kann nicht stimmen.', 'Der Kunde sagt, die Datei ist beschädigt.',
  'Leider fehlt der Anhang. Kannst du ihn nochmal schicken?', 'Ich kann den Anhang nicht öffnen. Bitte schick ihn mir nochmal.',
  "I can't find the file.", 'The recording is missing.', "The attachment wasn't in the email.", 'The file is not ready yet.',
  "I couldn't open the attachment. Please send it again.", "I didn't get the file.", 'Bitte buche den Zug für Montag.',
  'Die Aufnahme funktioniert nicht.', 'Schick mir bitte die Datei.',
  // what reads like a model but is a person speaking of one, or of later
  'Das Sprachmodell konnte die Audiodatei nicht verarbeiten.', 'The language model could not read the audio file.',
  'Schick mir die Aufnahme, ich transkribiere sie morgen.',
];

/** What models answer instead of a recording's words (the review's probe): each is one of the two kinds, these 7 only a model's. */
const REFUSALS = [
  "Please provide the audio file you'd like me to transcribe.", 'Sure! Please upload the audio file and I will transcribe it.',
  'Bitte lade die Audiodatei hoch, die ich transkribieren soll.', 'I am a text-based model and cannot listen to audio.',
  'Ich bin ein Textmodell und kann keine Audioinhalte anhören.', 'Es wurde keine Audiodatei übermittelt.', 'There is no audio in this message.',
  "I'm unable to process audio files.", 'Ich habe keinen Zugriff auf die Aufnahme.', 'It seems the audio did not come through. Could you try again?',
  'Hier ist kein Audio zu hören, das ich transkribieren könnte.', 'I do not have the ability to hear recordings.',
  'The transcription is not possible because nothing was attached.',
];
const ONLY_A_MODEL = [0, 1, 2, 3, 4, 10, 11];

const SPOKEN_WORDS = [
  'Bitte buche den Zug für Montag.',
  'Die Datei mit dem Angebot schicke ich dir morgen, lade sie dann bitte in den Ordner hoch und sag Anna Bescheid.',
  'Kannst du mir die Audiodatei vom Meeting gestern schicken? Ich brauche sie für das Protokoll.',
  'Please upload the slides before Friday.',
  'Leider kann ich morgen nicht kommen.',
  'Ich habe die WAV-Datei gelöscht, weil sie zu groß war.',
  `${INCIDENT} ${'Danach rufen wir den Kunden an und besprechen, wie wir die Lieferung bis Freitag schaffen. '.repeat(3)}`,
];

test('answerKind: what only a model says is "model" – the incident, the formats, the engine\'s note; a sentence about the file failing is "doubt"', () => {
  for (const answer of ANSWERS_ABOUT_THE_FILE) assert.notEqual(answerKind(answer), undefined, answer);
  assert.deepEqual(ANSWERS_ABOUT_THE_FILE.filter(notTranscript), [ANSWERS_ABOUT_THE_FILE[0], ANSWERS_ABOUT_THE_FILE[4], ANSWERS_ABOUT_THE_FILE[5], ANSWERS_ABOUT_THE_FILE[6]]);
});

test('answerKind: none of the dictated sentences is "model" (0 thrown away); every refusal is one of the two kinds, 7 of 13 only a model\'s', () => {
  assert.deepEqual(DICTATIONS.filter(notTranscript), []);
  assert.deepEqual(REFUSALS.filter((answer) => answerKind(answer) === undefined), [], 'no refusal is taken for words without a second hearing');
  assert.deepEqual(REFUSALS.flatMap((answer, at) => (answerKind(answer) === 'model' ? [at] : [])), ONLY_A_MODEL);
  for (const words of SPOKEN_WORDS) assert.equal(answerKind(words), undefined, words);
  assert.equal(answerKind(''), undefined);
});

test('spokenText: an answer only a model gives is an error; one a person may say carries its words – beside a fast text only the same stands', () => {
  assert.throws(() => spokenText(INCIDENT), (error: unknown) => isNotTranscript(error) && (error as WorkforceError).message === NOT_A_TRANSCRIPT && doubtedWords(error) === undefined);
  assert.throws(() => spokenText(`„${INCIDENT}“`), (error: unknown) => isNotTranscript(error), 'in quotes too');
  assert.equal(spokenText('Bitte buche den Zug für Montag.'), 'Bitte buche den Zug für Montag.');
  assert.equal(spokenText(INCIDENT, 'Die Audiodatei konnte nicht angehängt werden, bitte lade sie als WAV hoch.'), INCIDENT, 'the person said it');
  assert.throws(() => spokenText(INCIDENT, 'Bitte buche den Zug für Montag.'), (error: unknown) => isNotTranscript(error));
  const doubt = 'Ich kann den Anhang nicht öffnen. Bitte schick ihn mir nochmal.';
  assert.throws(() => spokenText(doubt), (error: unknown) => isNotTranscript(error) && doubtedWords(error) === doubt);
  assert.equal(spokenText(doubt, 'Ich kann den Anhang nicht öffnen, bitte schick ihn mir noch mal.'), doubt);
  assert.throws(() => spokenText(doubt, 'Ruf den Vermieter an.'), (error: unknown) => isNotTranscript(error) && doubtedWords(error) === undefined, 'the fast text stays');
  assert.equal(JSON.stringify(notTranscriptOf(doubt)).includes('Anhang'), false, 'the words go nowhere with the error');
  assert.equal(mayPass(new WorkforceError('unavailable', 'busy')), true);
  assert.equal(mayPass(new WorkforceError('unavailable', NOT_A_TRANSCRIPT, { details: { notTranscript: true } })), false, 'no five delayed tries of the same answer');
});

const notTranscriptOf = (answer: string): unknown => { try { spokenText(answer); } catch (error) { return error; } return undefined; };

/** A listener whose accounts answer in turn: `answers[accountId]` (an Error: it fails so); it records what it was asked. */
function listenerOf(answers: Record<string, string | Error>) {
  const asked: ListenInput[] = [];
  const listen: Listener = async (input) => {
    asked.push(input);
    const account = Object.keys(answers).find((id) => !(input.avoid ?? []).includes(id));
    if (!account) throw new WorkforceError('unavailable', 'No model that hears can run now.');
    const answer = answers[account]!;
    if (answer instanceof Error) throw answer;
    return { text: answer, modelId: `ollama:${account}`, accountId: account, paid: false };
  };
  return { listen, asked };
}

const ASK: ListenInput = { audio: { path: '/files/x', name: 'take.wav', mime: 'audio/wav' }, use: 'stt', allowPaid: false, avoid: ['acc_key'], system: 's', prompt: 'p' };
const hear = (listen: Listener, input: ListenInput) => listenWords(listen, input, (answer) => spokenText(answer));

test('listenWords: an answer only a model gives is asked once more on another account; both answering so: the error stands', async () => {
  const second = listenerOf({ acc_a: INCIDENT, acc_b: 'Bitte buche den Zug für Montag.' });
  assert.equal(await hear(second.listen, ASK), 'Bitte buche den Zug für Montag.');
  assert.deepEqual(second.asked.map((input) => input.avoid), [['acc_key'], ['acc_key', 'acc_a']], 'the first account left out, the key still out');

  const both = listenerOf({ acc_a: INCIDENT, acc_b: 'The audio could not be attached. Please upload it as WAV, MP3, M4A, WebM or OGG.' });
  await assert.rejects(hear(both.listen, ASK), (error: unknown) => isNotTranscript(error));
  assert.equal(both.asked.length, 2);

  const alone = listenerOf({ acc_a: INCIDENT });
  await assert.rejects(hear(alone.listen, ASK), (error: unknown) => isNotTranscript(error), 'no other account: the first failure');
  const fine = listenerOf({ acc_a: 'Hallo Welt' });
  assert.equal(await hear(fine.listen, ASK), 'Hallo Welt');
  assert.equal(fine.asked.length, 1, 'words are asked once');

  const doubt = 'Leider fehlt der Anhang. Kannst du ihn nochmal schicken?';
  const once = listenerOf({ acc_a: doubt, acc_b: 'Bitte buche den Zug für Montag.' });
  await assert.rejects(hear(once.listen, ASK), (error: unknown) => isNotTranscript(error) && doubtedWords(error) === doubt);
  assert.equal(once.asked.length, 1, 'a person may say it: the chain\'s next way hears it again, not this one');
});

test('listenWords: the person stopping the second listen is never taken for "no other account"', async () => {
  const cancelled = new WorkforceError('cancelled', 'Stopped.');
  await assert.rejects(hear(listenerOf({ acc_a: INCIDENT, acc_b: cancelled }).listen, ASK), (error: unknown) => error === cancelled);
  const abort = Object.assign(new Error('The operation was aborted.'), { name: 'AbortError' });
  await assert.rejects(hear(listenerOf({ acc_a: INCIDENT, acc_b: abort }).listen, ASK), (error: unknown) => error === abort);
  const stop = new AbortController();
  stop.abort();
  const gone = new WorkforceError('unavailable', 'gone');
  const idle = listenerOf({ acc_a: INCIDENT, acc_b: gone });
  await assert.rejects(hear(idle.listen, { ...ASK, signal: stop.signal }), (error: unknown) => error === stop.signal.reason);
  assert.equal(idle.asked.length, 0);
  const mid = new AbortController();
  await assert.rejects(hear(async (input) => {
    const first = await idle.listen(input);
    mid.abort();
    return first;
  }, { ...ASK, signal: mid.signal }), (error: unknown) => error === mid.signal.reason);
  assert.equal(idle.asked.length, 1, 'no second account after a stop');
  const late = new AbortController();
  await assert.rejects(hear(async (input) => {
    if (input.avoid?.includes('acc_a')) late.abort();
    return idle.listen(input);
  }, { ...ASK, signal: late.signal }), (error: unknown) => error === gone);
  await assert.rejects(hear(listenerOf({ acc_a: INCIDENT, acc_b: gone }).listen, ASK), (error: unknown) => isNotTranscript(error), 'a failure of its own: the first answer\'s');
});

const FILE_ID = 'e'.repeat(64);

/**
 * A transcriber with a listening model (accounts' answers), the transcription service (`service`: its text, or the HTTP
 * status it fails with) and the person's choice of speech to text (`choice`, default auto). The db keeps the file's text and kv.
 */
function rig(listenAnswers: Record<string, string | Error>, service?: string | number, choice?: string) {
  const asked: string[] = [];
  const stored = new Map<string, string>();
  const kv = new Map<string, string>();
  const account = { id: 'acc_1', provider: 'compatible', label: 'Groq', auth: 'api_key', baseUrl: 'https://api.groq.example/v1', state: 'ok', priority: 0, enabled: true, detected: false, createdAt: 1 };
  const hearer = { id: 'acc_l', provider: 'ollama', label: 'Ollama', auth: 'none', baseUrl: 'http://127.0.0.1:11434/v1', state: 'ok', priority: 0, enabled: true, detected: false, createdAt: 1 };
  const sttModel = { id: 'compatible:whisper-1', provider: 'compatible', model: 'whisper-1', name: 'whisper-1', engine: 'compatible', efforts: [], caps: {}, tier: 'strong', strengths: {}, available: true, accounts: ['acc_1'], functions: ['stt'] };
  const listening = { id: 'ollama:gemini-3-flash', provider: 'ollama', model: 'gemini-3-flash', name: 'Gemini', engine: 'compatible', efforts: [], caps: { audioIn: true }, tier: 'strong', strengths: {}, available: true, accounts: ['acc_l'] };
  const settings = { profile: { language: 'de-DE' }, voice: { vocabulary: [] }, routing: { functions: {}, allowPaidFallback: true, ...(choice ? { stt: choice } : {}) } };
  const db = {
    get: (sql: string, params: unknown[]) => {
      if (sql.includes('FROM kv')) { const value = kv.get(`${params[0]} ${params[1]}`); return value === undefined ? undefined : { 1: 1, value }; }
      return sql.includes('text_preview') && stored.has(String(params[0])) ? { text_preview: stored.get(String(params[0])) } : undefined;
    },
    run: (sql: string, params: unknown[]) => {
      if (sql.startsWith('INSERT INTO kv')) kv.set(`${params[0]} ${params[1]}`, String(params[2]));
      else if (sql.includes('SET text_preview = NULL')) stored.delete(String(params[0]));
      else if (sql.startsWith('UPDATE files SET text_preview')) stored.set(String(params[1]), String(params[0]));
      return { changes: 1 };
    },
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
  const fetch: FetchFn = async () => {
    asked.push('service');
    return typeof service === 'number' ? new Response(JSON.stringify({ error: { message: 'limit' } }), { status: service }) : new Response(JSON.stringify({ text: service }));
  };
  const fake = listenerOf(listenAnswers);
  const listener: Listener = async (input) => { asked.push(`listener ${(input.avoid ?? []).join(',')}`.trim()); return fake.listen(input); };
  const transcriber = new Transcriber({ services: () => services, fetch, listener, systemLocale: () => 'de-AT' });
  return { transcriber, asked, stored, kv, services };
}

test('hearFile: the listener\'s answer only a model gives is never the text – asked again elsewhere, then the next way; nothing of it stored', async () => {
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

test('hearFile: a sentence a person may say is heard again by the next way – and when there is none, it is the person\'s words', async () => {
  const doubt = 'Ich kann den Anhang nicht öffnen. Bitte schick ihn mir nochmal.';
  const alone = rig({ acc_a: doubt, acc_b: 'Bitte buche den Zug für Montag.' });
  const words = await alone.transcriber.hearFile(FILE_ID, { purpose: 'dictation' });
  assert.deepEqual([words.text, words.by], [doubt, 'listener']);
  assert.deepEqual(alone.asked, ['listener'], 'one hearing, no second account');
  assert.equal(alone.stored.get(FILE_ID), doubt);
  assert.equal(storedHearing(alone.services.db, FILE_ID), doubt);

  const heardElse = rig({ acc_a: 'Es wurde keine Audiodatei übermittelt.' }, 'Ruf den Vermieter an.');
  const service = await heardElse.transcriber.hearFile(FILE_ID, { purpose: 'dictation' });
  assert.deepEqual([service.text, service.by], ['Ruf den Vermieter an.', 'service']);
  assert.deepEqual(heardElse.asked, ['listener', 'service']);
});

test('hearFile: when every way only answered about the file, it fails at once with that reason and stores nothing', async () => {
  const none = rig({ acc_a: INCIDENT });
  await assert.rejects(none.transcriber.hearFile(FILE_ID, { purpose: 'dictation' }), (error: unknown) => isNotTranscript(error) && !mayPass(error));
  await assert.rejects(none.transcriber.hearFile(FILE_ID, { purpose: 'file' }), (error: unknown) => isNotTranscript(error), 'an agent asking gets no refusal as text either');
  assert.equal(none.stored.size, 0);
});

test('hearFile: the service at its limit and the listener answering about the file – the limit is the reason, so the hearing is tried again later', async () => {
  const limited = rig({ acc_a: INCIDENT }, 429, 'compatible:whisper-1');
  await assert.rejects(limited.transcriber.hearFile(FILE_ID, { purpose: 'dictation' }), (error: unknown) => (error as WorkforceError).code === 'rate_limited' && mayPass(error));
  assert.deepEqual(limited.asked, ['service', 'listener', 'listener acc_a'], 'the service first (the person picked it), the listener last');
  assert.equal(limited.stored.size, 0);
});

test('a text only a model gives that a speech-to-text way heard is stored as the words and read as they are – no hearing on every read', async () => {
  const t = rig({}, INCIDENT);
  assert.equal((await t.transcriber.hearFile(FILE_ID, { purpose: 'file' })).text, INCIDENT);
  const ways = [...t.asked];
  for (let read = 0; read < 3; read++) assert.equal(storedHearing(t.services.db, FILE_ID), INCIDENT);
  assert.equal((await t.transcriber.hearFile(FILE_ID, { purpose: 'file' })).text, INCIDENT);
  assert.deepEqual(t.asked, ways, 'heard once');
  storeHearing(t.services, 'f'.repeat(64), 'Bitte buche den Zug für Montag.');
  assert.equal(t.kv.size, 1, 'only such a text is marked');
});

test('a refusal stored as a file\'s text before 2.1.84 is taken away once: the recording is heard again, and never a third time', async () => {
  const t = rig({ acc_a: 'Bitte buche den Zug für Montag.' });
  t.stored.set(FILE_ID, INCIDENT);
  assert.equal(storedHearing(t.services.db, FILE_ID), undefined);
  assert.equal(t.stored.has(FILE_ID), false, 'cleared');
  assert.equal((await t.transcriber.hearFile(FILE_ID, { purpose: 'file' })).text, 'Bitte buche den Zug für Montag.');
  assert.equal((await t.transcriber.hearFile(FILE_ID, { purpose: 'file' })).text, 'Bitte buche den Zug für Montag.');
  assert.deepEqual(t.asked, ['listener']);
  assert.equal(storedHearing(t.services.db, FILE_ID), 'Bitte buche den Zug für Montag.', 'replaced by the words');
  t.stored.set(FILE_ID, 'Die Datei konnte nicht hochgeladen werden. Bitte prüf das.');
  assert.equal(storedHearing(t.services.db, FILE_ID), 'Die Datei konnte nicht hochgeladen werden. Bitte prüf das.', 'a sentence a person may say stays');
});
