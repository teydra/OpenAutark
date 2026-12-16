// media.listen hears the part that was asked for, and says so when it cannot (research 50, B and E).
// Owns: these assertions only. Never: the network beyond 127.0.0.1, a real model.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { storeHearing } from '../../../src/runtime/voice/hear-file.ts';
import { mp4, voicedWav } from './fixtures.ts';
import { account, call, listenSetup, model, textOf } from './listen-fixture.ts';

const accounts = (base: string) => [account('acc_local', 'vllm', 'local', base)];
const QUESTION = { question: 'What is said here?' };

test('an asked end is the upper bound: a quarter second sends a quarter second, one too short to hear is refused', async () => {
  const t = await listenSetup({ accounts, models: () => [model('vllm:qwen2.5-omni-7b', 'acc_local')] });
  try {
    const take = await t.put(voicedWav(4000), 'take.wav');
    t.attach(t.chat.id, take);
    await t.media.idle();
    const { out } = await call({ fileId: take.id, start: 1, end: 1.25, ...QUESTION }, t.ctx());
    assert.equal(out.isError, undefined, textOf(out));
    const sent = Buffer.from(t.chats()[0].body.messages[1].content[1].input_audio.data, 'base64');
    assert.equal((sent.length - 44) / 2, 4_000, '250 ms of 16 kHz mono');

    const short = (await call({ fileId: take.id, start: 1, end: 1.05, ...QUESTION }, t.ctx())).out;
    assert.match(textOf(short), /pass end at least 0\.1 s after start/);
    assert.equal(t.chats().length, 1, 'nothing sent for it');
  } finally { await t.close(); }
});

test('a selection that cannot be decoded here: the saved text is labelled as the whole recording', async () => {
  const t = await listenSetup({ accounts, models: () => [model('vllm:llama-3.1-8b', 'acc_local')] });
  try {
    const clip = await t.put(mp4({ durationMs: 45_000, video: { width: 640, height: 480 } }), 'clip.mp4');
    t.attach(t.chat.id, clip);
    await t.media.idle();
    storeHearing(t.h.services, clip.id, 'Opening. Middle. Closing.');
    const report = (await call({ fileId: clip.id, start: 15, end: 20, ...QUESTION }, t.ctx())).out.structured as Record<string, string>;
    assert.match(report.soundsNote, /^No sounds:/);
    assert.equal(report.transcript, 'Opening. Middle. Closing.');
    assert.equal(report.transcriptNote, "It is the whole recording's, without times.");
  } finally { await t.close(); }
});
