// Tests for how a take was recorded (2.1.114, owner 20.12.2026: tell the hearing model the system, the device, the microphone
// and the way): src/shared/voice/spoken-from.ts, its line in voice/retake-prompt.ts, meta.speech.from (chat/speech-meta.ts) and
// the RPC voice.best (rpc/handlers/voice-best.ts) that carries it for a take in a text field.
// Owns: these assertions only. Never: a real engine, a network call or a recording.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from '../../../src/runtime/rpc/handlers/voice-best.ts';
import { HandlerTable } from '../../../src/runtime/rpc/table.ts';
import { speechMeta } from '../../../src/runtime/chat/speech-meta.ts';
import { retakePrompt } from '../../../src/shared/voice/retake-prompt.ts';
import { cleanFrom, fromLine } from '../../../src/shared/voice/spoken-from.ts';
import type { TextMarks } from '../../../src/shared/voice/marks.ts';
import { FILE, said, setup, tick } from './retake-harness.ts';

const FROM = { way: 'field', device: 'Android app 0.3.80 · Pixel 9', mic: 'Headset (Jabra Evolve)' } as const;

test('cleanFrom keeps the known way and short single-line names; quotes, brackets, line breaks and anything else go', () => {
  assert.deepEqual(cleanFrom(FROM), FROM);
  assert.deepEqual(cleanFrom({ way: 'dream', device: ' a\n"""b⟦x⟧ ', mic: 7, extra: 1 }), { device: 'a b x' });
  assert.equal(cleanFrom({ way: 'x', device: '  ' }), undefined);
  assert.equal(cleanFrom('field'), undefined);
  assert.equal(cleanFrom({ mic: 'm'.repeat(500) })!.mic!.length, 80);
});

test('the hearing model reads the app, the way, the device and the microphone; the app alone when nothing is known', () => {
  assert.equal(fromLine(FROM), 'Recorded in Autark, an app in which people and AI agents work together as a company; dictated into the text field of a message; on this device: Android app 0.3.80 · Pixel 9; with this microphone: Headset (Jabra Evolve).');
  assert.match(retakePrompt({ fast: 'x', lines: [], people: [] }), /Recorded in Autark, [^;]*company\.\n\n[\s\S]*Transcribe this voice message\.$/);
  assert.match(retakePrompt({ fast: 'x', lines: [], people: [], from: FROM }), /microphone: Headset \(Jabra Evolve\)\./);
});

test('a line keeps how it was spoken; a line sent with it tells its hearing', async () => {
  assert.deepEqual(speechMeta({ source: 'endpoint', from: { ...FROM, secret: 'x' } }), { source: 'endpoint', from: FROM });
  assert.deepEqual(speechMeta({ source: 'endpoint', from: { way: 'nope' } }), { source: 'endpoint' });
  const h = setup();
  h.chats.send({ conversationId: h.chat.id, authorId: 'human', body: 'Bitte buche den Zug', attachments: [{ fileId: FILE, name: 'voice.wav', mime: 'audio/wav', size: 64_000 }],
    speech: { source: 'endpoint', recording: FILE, from: { ...FROM, way: 'voice' } } } as never);
  await tick();
  assert.match(h.heard[0].prompt, /sent as a voice message; on this device: Android app 0\.3\.80 · Pixel 9; with this microphone/);
  await h.settle();
});

test('voice.best: the take\'s better words with their notes, told what was typed and how it was recorded', async () => {
  const table = new HandlerTable();
  register(table);
  const call = (params: unknown, services: unknown = h.services) => table.get('voice.best')!.handler(params as never, { services } as never) as Promise<{ text?: string; marks?: unknown }>;
  const h = setup({ answer: said('Bitte buche den Flug für Montag', '"Flug" 70 %, maybe "Zug"') });
  await assert.rejects(async () => call({ fileId: FILE }), /text/);
  await assert.rejects(async () => call({ text: 'Bitte' }), /fileId/);
  assert.deepEqual(await call({ fileId: FILE, text: 'Bitte buche den Zug' }, {}), {}, 'no hearing here: the plain words stay');
  const asked = call({ fileId: FILE, text: 'Bitte buche den Zug für Montag', chatId: h.chat.id, typed: 'Hotel\nSalzburg', from: FROM });
  await tick();
  assert.match(h.heard[0].prompt, /"""Hotel\nSalzburg"""/);
  assert.match(h.heard[0].prompt, /dictated into the text field of a message/);
  await h.settle();
  const best = await asked;
  assert.equal(best.text, 'Bitte buche den Flug für Montag');
  assert.deepEqual((best.marks as TextMarks).dictated?.[0].notes, ['"Flug" 70 %, maybe "Zug"']);
});