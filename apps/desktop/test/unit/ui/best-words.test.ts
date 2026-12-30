// 2.1.114: one path from a take to its best words (src/ui/lib/best-words.ts): the PC's hearing model when the PC is there; when it
// is away or could not hear the take, the person's Android phone asks the plan itself (best-direct.ts) with what it knows of the
// chat; an answer about the recording, or an echo of the chat, never becomes the text; without that way the first words stand.
// Owns: these assertions. Never: a real plan, port or network.

import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import type { Message } from '../../../src/shared/model/chat.ts';
import { notesOf } from '../../../src/shared/voice/heard.ts';
import { cleanMarks } from '../../../src/shared/voice/marks.ts';
import { notesMissing } from '../../../src/shared/voice/notes.ts';
import { WORDS_FORM } from '../../../src/shared/voice/retake-prompt.ts';
import { putSpan } from '../../../src/shared/voice/span-text.ts';
import { bestHere, contextHere } from '../../../src/ui/lib/best-direct.ts';
import { bestWords, type TakeSound } from '../../../src/ui/lib/best-words.ts';
import { messagesFor } from '../../../src/ui/lib/chat-lines.ts';
import { directBest, HearingBlocked, type DirectPort } from '../../../src/ui/lib/dictation-direct.ts';
import { rpc } from '../../../src/ui/lib/rpc.ts';
import { encodeWav } from '../../../src/shared/voice/wav.ts';
import { allAgents, conversations, settings } from '../../../src/ui/lib/store.ts';
import { session } from '../../../src/ui/lib/session.ts';

const WAV = new Blob([new Uint8Array(64)], { type: 'audio/wav' });
const take = (): TakeSound => ({ name: 'take.wav', blob: WAV });
const uploadedTake = (): TakeSound => ({ ...take(), uploaded: { fileId: 'file_1', name: 'take.wav', mime: 'audio/wav', size: 64 } });
/** A hearing model's answer in the form it is asked for (shared/voice/heard.ts). */
const heard = (words: string, ...notes: string[]) => `<words>${words}</words><notes>${notes.join('\n')}</notes>`;
const TOMASZ = '"Tomasz" 70 %, maybe "Thomas"';
const said = () => ({ fast: 'schreib dem thomas', typed: 'Freilassing' });

const real = { call: rpc.call, status: rpc.status.peek() };
/** The PC as this page sees it: connected or not, and what voice.best answers. */
function pc(answer: (() => unknown) | 'away') {
  const calls: Array<{ method: string; params: Record<string, unknown> }> = [];
  rpc.status.value = answer === 'away' ? 'closed' : 'open';
  session.value = { kind: 'owner' } as never;
  (rpc as { call: unknown }).call = async (method: string, params: Record<string, unknown>) => { calls.push({ method, params }); return (answer as () => unknown)(); };
  return calls;
}
beforeEach(() => { (rpc as { call: unknown }).call = real.call; rpc.status.value = real.status; settings.value = null; });

test('the PC is there: its hearing model\'s words, and the phone asks nobody', async () => {
  const calls = pc(() => ({ text: 'Schreib dem Tomasz', marks: { dictated: [{ start: 0, end: 18, notes: [TOMASZ] }] } }));
  const best = await bestWords(uploadedTake(), said, async () => { throw new Error('never asked'); });
  assert.deepEqual(best, { text: 'Schreib dem Tomasz', marks: { dictated: [{ start: 0, end: 18, notes: [TOMASZ] }] } });
  assert.deepEqual(calls, [{ method: 'voice.best', params: { fileId: 'file_1', text: 'schreib dem thomas', typed: 'Freilassing' } }]);
});

test('the PC is away: the phone asks the plan itself, and the words say so', async () => {
  pc('away');
  const asked: string[] = [];
  const best = await bestWords(take(), said, async (_blob, prompt) => { asked.push(prompt); return heard('Schreib dem Tomasz', TOMASZ); });
  assert.equal(best?.text, 'Schreib dem Tomasz');
  assert.equal(best?.here, true);
  assert.deepEqual(notesOf(best), [TOMASZ]);
  assert.match(asked[0]!, /Typed by the person beside it in the same message:\n"""Freilassing"""/);
  assert.doesNotMatch(asked[0]!, /thomas/, 'the plain service\'s words are no hint');
});

test('the PC is there but could not hear it, or broke off: the phone asks; no words in it, or hearing again off: nobody does', async () => {
  let asked = 0;
  const ask = async () => { asked += 1; return heard('Schreib dem Tomasz'); };
  pc(() => ({ missed: true }));
  assert.equal((await bestWords(uploadedTake(), said, ask))?.here, true);
  pc(() => { throw new Error('the PC broke off'); });
  assert.equal((await bestWords(uploadedTake(), said, ask))?.text, 'Schreib dem Tomasz');
  pc(() => ({}));
  assert.equal(await bestWords(uploadedTake(), said, ask), undefined);
  pc('away');
  settings.value = { voice: { retake: 'off' } } as never;
  assert.equal(await bestWords(take(), said, ask), undefined);
  assert.equal(asked, 2);
});

test('an answer that is no transcript, or a line of the chat, leaves the first words; words gone from the field are not asked for', async () => {
  pc('away');
  assert.equal(await bestWords(take(), said, async () => heard('The audio file could not be attached. Please upload it as WAV, MP3 or M4A.')), undefined);
  assert.equal(await bestWords(take(), said, async () => `Schreib dem Tomasz\n${TOMASZ}`), undefined, 'not in the form: nobody can tell words from notes');
  assert.equal(await bestWords(take(), said, async () => '[no speech]'), undefined);
  assert.equal(await bestWords(take(), () => undefined, async () => { throw new Error('never asked'); }), undefined);
  assert.equal(await bestWords(take(), said, async () => undefined), undefined, 'no answer');
});

test('an answer a filter stopped on the phone: the words alone, once; stopped again, the first words stay – both with the note that no notes came', async () => {
  pc('away');
  const asked: string[] = [];
  const words = await bestWords(take(), said, async (_blob, prompt) => { asked.push(prompt); if (asked.length === 1) throw new HearingBlocked(); return 'Schreib dem Tomasz'; });
  assert.deepEqual([words?.text, notesOf(words)], ['Schreib dem Tomasz', [notesMissing()]]);
  assert.deepEqual(asked.map((prompt) => prompt.includes(WORDS_FORM)), [false, true]);
  let asks = 0;
  const twice = await bestWords(take(), said, async () => { asks += 1; throw new HearingBlocked(); });
  assert.deepEqual([twice?.text, notesOf(twice), asks], ['schreib dem thomas', [notesMissing()], 2]);
  const port: DirectPort = { can: () => true, send: (msg) => { queueMicrotask(() => answer({ t: 'heard', id: msg.id, error: 'blocked' })); return true; }, on: (_type, fn) => { answer = fn; return () => undefined; } };
  let answer: (msg: Record<string, unknown>) => void = () => undefined;
  await assert.rejects(directBest(port)!(WAV, 'the prompt'), HearingBlocked);
});

test('the prompt holds what this phone knows of the chat: its last lines, its people, its given title', async () => {
  allAgents.value = [{ id: 'ag_eva', name: 'Eva' }] as never;
  conversations.value = [{ id: 'c_1', kind: 'group', title: 'Umbau Kellergasse', titleNamed: true, members: [{ memberId: 'human', kind: 'human' }, { memberId: 'ag_eva', kind: 'agent' }] }] as never;
  messagesFor('c_1').value = Array.from({ length: 8 }, (_, i) => ({ id: `m${i}`, conversationId: 'c_1', seq: i, kind: 'text', authorId: 'ag_eva', body: i === 7 ? 'Der Statiker heißt Tomasz Wójcik.' : `Zeile ${i}` })) as unknown as Message[];
  const context = contextHere({ fast: 'x', chatId: 'c_1' });
  assert.equal(context.lines.length, 6);
  assert.equal(context.lines.at(-1), 'Eva: Der Statiker heißt Tomasz Wójcik.');
  assert.ok(context.people.includes('Eva'));
  assert.equal(context.topic, 'Umbau Kellergasse');
  pc('away');
  const echo = await bestHere(WAV, { fast: 'schreib dem statiker', chatId: 'c_1' }, async () => heard('Der Statiker heißt Tomasz Wójcik.'));
  assert.equal(echo?.text, 'Der Statiker heißt Tomasz Wójcik.', 'a few words are said twice');
  messagesFor('c_1').value = [{ id: 'm9', conversationId: 'c_1', seq: 9, kind: 'text', authorId: 'ag_eva', body: 'Ich habe den Plan für das zweite Obergeschoss heute Morgen an alle verschickt.' }] as unknown as Message[];
  assert.equal(await bestHere(WAV, { fast: 'schreib dem statiker', chatId: 'c_1' }, async () => heard('Ich habe den Plan für das zweite Obergeschoss heute Morgen an alle verschickt.')), undefined);
});

test('the app\'s port: a take goes with its prompt and no language; an app without the hearing model has no such way', async () => {
  const sent: Array<Record<string, unknown>> = [];
  let heard: (msg: Record<string, unknown>) => void = () => undefined;
  const port = (...features: string[]): DirectPort => ({
    can: (feature) => features.includes(feature),
    send: (msg) => { sent.push(msg); queueMicrotask(() => heard({ t: 'heard', id: msg.id, text: ' Ja. ' })); return true; },
    on: (_type, fn) => { heard = fn; return () => undefined; },
  });
  assert.equal(directBest(port('hear')), undefined);
  assert.equal(await directBest(port('hear', 'hearBest'))!(WAV, 'the prompt'), 'Ja.');
  assert.equal(sent[0]!.t, 'hear');
  assert.equal(sent[0]!.prompt, 'the prompt');
  assert.equal('language' in sent[0]!, false);
  assert.equal(await directBest(port('hearBest'))!(new Blob(['x'], { type: 'audio/webm' }), 'p'), undefined, 'WAV only');
});

test('the span of words the phone got itself says so, and keeps saying it through the checks', () => {
  const next = putSpan('schreib dem thomas, bitte', undefined, { start: 0, end: 18, file: 'file_1', best: true }, { text: 'Schreib dem Tomasz' });
  assert.deepEqual(next.marks?.dictated, [{ start: 0, end: 18, file: 'file_1', best: true }]);
  assert.deepEqual(cleanMarks('abc', { dictated: [{ start: 0, end: 3, best: 'yes' }] })?.dictated, [{ start: 0, end: 3 }]);
});

test('a take too long for one request (over 8 MB, about 4 min 20 s) goes in pieces; one that is not heard leaves the first words', async () => {
  pc('away');
  const long: TakeSound = { name: 'take.wav', blob: new Blob([encodeWav(new Float32Array(6 * 60 * 16_000).fill(0.1), 16_000) as BlobPart], { type: 'audio/wav' }) };
  const asked: Array<{ size: number; prompt: string }> = [];
  const best = await bestWords(long, said, async (blob, prompt) => { asked.push({ size: blob.size, prompt }); return asked.length === 1 ? heard('Schreib dem Tomasz', TOMASZ) : heard('dass wir am Montag kommen.'); });
  assert.equal(best?.text, 'Schreib dem Tomasz dass wir am Montag kommen.');
  assert.deepEqual(notesOf(best), [TOMASZ]);
  assert.equal(asked.length, 2);
  assert.ok(asked.every((one) => one.size <= 8 * 1024 * 1024), 'each fits the app\'s way');
  assert.match(asked[1]!.prompt, /later piece of a longer recording[\s\S]*Tomasz/);
  let tries = 0;
  assert.equal(await bestWords(long, said, async () => (++tries === 1 ? heard('Schreib dem Tomasz') : undefined)), undefined);
});
