// Tests for the takes of a line and of a draft (2.1.114, owner 20.12.2026: the hearing model's text everywhere he speaks):
// src/runtime/voice/retake.ts + spoken-takes.ts, shared/voice/span-text.ts, context/heard-line.ts and media/dictation.ts. A take
// ended with Stop gets its better words while it stands in the field; a line of typed and spoken pieces has each take heard and
// written into its own place, the typed words untouched; one recording is heard once, whoever asks first.
// Owns: these assertions only. Never: real engines or speech to text.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import type { TextMarks } from '../../../src/shared/voice/marks.ts';
import { putSpan } from '../../../src/shared/voice/span-text.ts';
import { dictated } from '../../../src/runtime/media/dictation.ts';
import { retakePrompt } from '../../../src/shared/voice/retake-prompt.ts';
import { LOCAL, said, setup, tick, VOICE } from './retake-harness.ts';

const ONE = 'a'.repeat(64);
const TWO = 'b'.repeat(64);
const BODY = 'schreib dem Thomas Freilassing, Hauptstraße und sag ihm Bescheid';
const at = (words: string, file?: string) => ({ start: BODY.indexOf(words), end: BODY.indexOf(words) + words.length, ...(file ? { file } : {}) });
const attached = (...ids: string[]) => ids.map((fileId, i) => ({ ...VOICE[0], fileId, name: `take-${i + 1}.wav` }));

/** A line of two takes with typed words between them, as the composer sends it. */
const mixed = (h: ReturnType<typeof setup>, dictatedSpans = [at('schreib dem Thomas', ONE), at('und sag ihm Bescheid', TWO)]) => h.chats.send({
  conversationId: h.chat.id, authorId: HUMAN_ID, body: BODY, attachments: attached(ONE, TWO),
  speech: { source: 'endpoint' }, marks: { dictated: dictatedSpans },
} as never);

test('a line of typed and spoken pieces: each take is heard, its words stand in its place, the typed ones stay', async () => {
  const h = setup({ accounts: [LOCAL], answer: (input) => (h.heard.indexOf(input) === 0 ? said('Schreib dem Tomasz.', '"Tomasz" 70 %, maybe "Thomas"') : said('Und sag ihm Bescheid.')) });
  const message = mixed(h);
  assert.deepEqual(h.woken(), [], 'held while the takes are heard');
  await tick();
  assert.equal(h.heard.length, 2, 'both takes');
  assert.match(h.heard[0].prompt, /Typed by the person beside it in the same message:\n"""Freilassing, Hauptstraße"""/, 'what he typed helps with names');
  assert.doesNotMatch(h.heard[0].prompt, /sag ihm Bescheid/, 'the plain service\'s words are no hint');
  await h.settle();
  const stored = h.row(message.id);
  assert.equal(stored.body, 'schreib dem Tomasz. Freilassing, Hauptstraße Und sag ihm Bescheid.'.replace('schreib', 'Schreib'));
  const marks = stored.meta!.marks as TextMarks;
  assert.deepEqual(marks.dictated!.map((one) => [stored.body.slice(one.start, one.end), one.file]), [['Schreib dem Tomasz.', ONE], ['Und sag ihm Bescheid.', TWO]]);
  assert.deepEqual(marks.dictated!.map((one) => one.notes), [['"Tomasz" 70 %, maybe "Thomas"'], undefined], 'each take keeps its own notes');
  assert.deepEqual(h.woken(), ['ag_tom'], 'delivered once, with the better words');
  assert.equal(dictated(h.db, ONE), true, 'a take\'s sound is not listed as a file of its own beside the words');
  assert.deepEqual(h.untaken(), []);
});

test('one take of the line fails: the other\'s words are written, the failed one keeps the plain text and says why once', async () => {
  const h = setup({ answer: (input) => (h.heard.indexOf(input) === 0 ? new Error('no network') : said('und sag ihm Bescheid, Danke')) });
  const message = mixed(h);
  await tick();
  await h.settle();
  assert.equal(h.row(message.id).body, 'schreib dem Thomas Freilassing, Hauptstraße und sag ihm Bescheid, Danke');
  assert.equal(h.untaken().length, 1);
  assert.equal(h.untaken()[0]?.reason, 'the hearing failed');
});

test('a take in a draft: heard once with the typed words beside it; the sent line that holds those words is not heard again', async () => {
  const h = setup({ answer: said('Schreib dem Tomasz', '"Tomasz" 70 %, maybe "Thomas"') });
  const first = h.retake.best(ONE, { fast: 'schreib dem Thomas', conversationId: h.chat.id, typed: 'Freilassing' });
  await tick();
  assert.equal(h.heard.length, 1);
  assert.match(h.heard[0].prompt, /Freilassing/);
  assert.match(h.heard[0].prompt, /Tom/, 'the people of the chat');
  await h.settle();
  const best = (await first).better;
  assert.equal(best?.text, 'Schreib dem Tomasz');
  assert.deepEqual(best?.marks?.dictated?.[0].notes, ['"Tomasz" 70 %, maybe "Thomas"']);
  const body = 'schreib dem Tomasz, Freilassing';
  const sent = h.chats.send({ conversationId: h.chat.id, authorId: HUMAN_ID, body, attachments: attached(ONE), speech: { source: 'endpoint' }, marks: { ...best!.marks, dictated: [{ start: 0, end: 18, file: ONE }] } } as never);
  await h.settle();
  assert.equal(h.heard.length, 1, 'never twice');
  assert.deepEqual(h.woken(), ['ag_tom'], 'delivered at once');
  assert.equal(h.row(sent.id).body, body);
  assert.deepEqual((h.row(sent.id).meta!.marks as TextMarks).dictated?.[0].notes, ['"Tomasz" 70 %, maybe "Thomas"'], 'the notes come to the line, its own letters stay');
  assert.deepEqual(h.untaken(), [], 'its words are the hearing model\'s: nothing to explain');
});

test('sent while the draft\'s take is still being heard: the line waits for that one hearing and gets its words', async () => {
  const h = setup({ answer: said('und sag ihm Bescheid, Tomasz') });
  const draft = h.retake.best(TWO, { fast: 'und sag ihm Bescheid', conversationId: h.chat.id });
  await tick();
  const message = mixed(h, [at('und sag ihm Bescheid', TWO)]);
  assert.deepEqual(h.woken(), []);
  await h.settle();
  assert.equal(h.heard.length, 1);
  assert.equal((await draft).better?.text, 'und sag ihm Bescheid, Tomasz');
  assert.match(h.row(message.id).body, /^schreib dem Thomas Freilassing, Hauptstraße und sag ihm Bescheid, Tomasz$/);
  assert.deepEqual(h.woken(), ['ag_tom']);
});

test('a draft\'s hearing that broke off gets its second try with the sent line; without one the plain words stay', async () => {
  const h = setup({ answer: new Error('no network') });
  await h.settle();
  assert.deepEqual(await h.retake.best(TWO, { fast: 'und sag ihm Bescheid' }), { missed: true }, 'the plain words stay in the field; the phone may ask by itself');
  h.setAnswer(said('und sag ihm Bescheid, Tomasz'));
  const message = mixed(h, [at('und sag ihm Bescheid', TWO)]);
  await tick();
  await h.settle();
  assert.equal(h.heard.length, 2);
  assert.match(h.row(message.id).body, /Tomasz$/);
  const off = setup({ voice: { retake: 'off' } });
  assert.deepEqual(await off.retake.best(ONE, { fast: 'schreib' }), {}, 'off: never, on the phone neither');
  assert.equal(off.heard.length, 0);
});

test('a dictated span without its recording, or one that names a file the line does not carry, is not heard', async () => {
  const h = setup();
  const message = mixed(h, [at('schreib dem Thomas'), at('und sag ihm Bescheid', 'c'.repeat(64))]);
  await h.settle();
  assert.equal(h.heard.length, 0);
  assert.equal(h.row(message.id).body, BODY);
  assert.deepEqual(h.woken(), ['ag_tom'], 'no wait');
  assert.equal((h.row(message.id).meta!.marks as TextMarks).dictated!.some((one) => one.file), false, 'a foreign recording is not kept');
});

test('putSpan: the takes beside it move along, its own notes are the new ones, the draft\'s capital and the open sentence stay', () => {
  const text = 'Hallo. Kauf Brot morgen in Wien';
  const next = putSpan(text, { dictated: [{ start: 7, end: 16, file: ONE, notes: ['"Brot" 60 %'] }, { start: 24, end: 31, file: TWO, notes: ['"Wien" 50 %'] }] },
    { start: 7, end: 16, file: ONE }, { text: 'kauf zwei Brote.', marks: { dictated: [{ start: 0, end: 16, notes: ['"Brote" 80 %'] }] } });
  assert.equal(next.text, 'Hallo. Kauf zwei Brote morgen in Wien');
  assert.deepEqual(next.marks!.dictated, [{ start: 7, end: 22, file: ONE, notes: ['"Brote" 80 %'] }, { start: 30, end: 37, file: TWO, notes: ['"Wien" 50 %'] }]);
});

test('the prompt names what he typed beside the take only when there is any', () => {
  assert.doesNotMatch(retakePrompt({ fast: 'x', lines: [], people: [] }), /Typed by/);
});
