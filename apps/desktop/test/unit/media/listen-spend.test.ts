// media.listen (MM10) spend rules beyond the basic flow (listen-tool.test.ts): the estimate counts
// how long the bytes play, so header fields the sender controls (an MP3's Xing frame count, a
// WAV's byte rate and data size) cannot talk the gate down; a paid listen stopped mid-call is an
// 'unknown' effect and still booked when the turn ends paid or the provider reports tokens.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { EngineTurnResult } from '../../../src/runtime/engines/types.ts';
import { concat, mp3Cbr, str, u32be, u32le, wav } from './fixtures.ts';
import { account, call, listenSetup, model, textOf } from './listen-fixture.ts';

const QUESTION = { question: 'What happens in the recording?' };
const paidListener = {
  allowPaid: true, // These tests exercise booking and interruption of a fake paid provider.
  accounts: (base: string) => [account('acc_or', 'openrouter', 'api_key', base)],
  models: () => [model('openrouter:google/gemini-3.8-flash', 'acc_or', { tier: 'small' })],
};

/** 60 s of 128 kbit/s frames whose Xing tag (first frame, after its 32 bytes of side info) claims one frame. */
function forgedMp3(): Uint8Array {
  const bytes = mp3Cbr(960_000);
  bytes.set(concat(str('Xing'), u32be(1), u32be(1)), 100 + 4 + 32);
  return bytes;
}

/** 30 s of 8 kHz mono 16-bit PCM whose byte rate claims 1000 times the real one and whose data size claims 2 bytes. */
function forgedWav(): Uint8Array {
  const bytes = wav(30_000);
  bytes.set(u32le(16_000_000), 28);
  bytes.set(u32le(2), 52);
  return bytes;
}

test('media.listen: a forged Xing frame count or WAV byte rate does not lower the estimate or the booking', async () => {
  const t = await listenSetup(paidListener);
  try {
    const song = await t.put(forgedMp3(), 'forged.mp3');
    const take = await t.put(forgedWav(), 'forged.wav');
    t.attach(t.chat.id, song, take);
    await t.media.idle();
    assert.equal(t.media.get(song.id)?.durationMs, 26); // the probe believes the header …
    assert.ok((t.media.get(take.id)?.durationMs ?? 0) < 100);

    const mp3 = await call({ file: song.id, ...QUESTION }, t.ctx());
    assert.equal(mp3.out.isError, undefined, textOf(mp3.out));
    const pcm = await call({ file: take.id, ...QUESTION }, t.ctx());
    // No provider price in these answers: the honest estimates are booked.
    assert.deepEqual(t.spends.map((entry) => entry.amount), [0.08, 0.04]);
  } finally { await t.close(); }
});

test('media.listen: a paid listen stopped mid-call is unknown, and booked when the turn still ends paid or reports tokens', async () => {
  const t = await listenSetup(paidListener);
  try {
    const song = await t.put(mp3Cbr(160_000), 'song.mp3'); // 10 s: estimate 0.02 USD
    t.attach(t.chat.id, song);
    await t.media.idle();
    let started = () => {};
    let finish: (result: EngineTurnResult) => void = () => {};
    // A provider that answers only after the stop (the HTTP request had already gone out).
    Object.assign(t.h.services, { engines: { get: () => ({ run: () => { started(); return new Promise<EngineTurnResult>((resolve) => { finish = resolve; }); } }) } });
    const stopDuring = async (late: EngineTurnResult) => {
      const running = new Promise<void>((resolve) => { started = resolve; });
      const stop = new AbortController();
      const pending = call({ file: song.id, ...QUESTION }, t.ctx('ag_ada', stop.signal));
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([running, new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('Fake paid engine did not start')), 5000); })]);
      } catch (error) {
        stop.abort();
        throw error;
      } finally { if (timer) clearTimeout(timer); }
      stop.abort();
      const { out } = await pending;
      const bookedBefore = t.spends.length;
      finish(late);
      await new Promise((resolve) => setImmediate(resolve));
      return { out, bookedBefore };
    };

    const ended = await stopDuring({ text: 'Too late.', stop: 'done', usage: { inputTokens: 900, outputTokens: 12, costUsd: 0.0031 } });
    assert.match(textOf(ended.out), /Stopped before the answer was ready\. The provider may already have charged it/);
    assert.deepEqual(ended.out.effect, { status: 'unknown' });
    assert.equal(ended.bookedBefore, 0);
    assert.deepEqual(t.spends.map((entry) => entry.amount), [0.0031]);

    await stopDuring({ text: '', stop: 'interrupted', usage: { inputTokens: 900, outputTokens: 0 } }); // billed, no price: the estimate
    assert.deepEqual(t.spends.map((entry) => entry.amount), [0.0031, 0.02]);
    await stopDuring({ text: '', stop: 'interrupted' }); // nothing reported: nothing to book
    assert.equal(t.spends.length, 2);
  } finally { await t.close(); }
});
