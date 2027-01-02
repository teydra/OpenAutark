// 2.1.114: one path from a take to its best words (src/ui/lib/best-words.ts): the PC's hearing model when the PC is there; when it
// is away or could not hear the take, the person's Android phone asks the plan itself (best-direct.ts) with what it knows of the
// chat; an answer about the recording, or an echo of the chat, never becomes the text; without that way the first words stand.
// Owns: these assertions. Never: a real plan, port or network.

import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { notesOf } from '../../../src/shared/voice/heard.ts';
import { bestWords, type TakeSound } from '../../../src/ui/lib/best-words.ts';
import { rpc } from '../../../src/ui/lib/rpc.ts';
import { encodeWav } from '../../../src/shared/voice/wav.ts';
import { settings } from '../../../src/ui/lib/store.ts';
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

test('an answer that is no transcript, or a line of the chat, leaves the first words; words gone from the field are not asked for', async () => {
  pc('away');
  assert.equal(await bestWords(take(), said, async () => heard('The audio file could not be attached. Please upload it as WAV, MP3 or M4A.')), undefined);
  assert.equal(await bestWords(take(), said, async () => `Schreib dem Tomasz\n${TOMASZ}`), undefined, 'not in the form: nobody can tell words from notes');
  assert.equal(await bestWords(take(), said, async () => '[no speech]'), undefined);
  assert.equal(await bestWords(take(), () => undefined, async () => { throw new Error('never asked'); }), undefined);
  assert.equal(await bestWords(take(), said, async () => undefined), undefined, 'no answer');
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
