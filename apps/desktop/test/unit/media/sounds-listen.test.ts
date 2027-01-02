// B-058 G9 in the media tools, with a fake sound tagger (media/sounds.ts) and a host that decodes:
// media.listen without a listening model returns the local hearing report (the sound model downloaded on
// first need, sounds, transcript – skipped when no speech was heard, never started after a stop); with one, a video's asked
// span goes out as a 16 kHz WAV never longer than the gate judged, with the tags in the prompt; media.view
// adds the sounds of the video and starts the model's one download when it is missing.
// Owns: these tests. Never: loads the real model or reaches the network beyond 127.0.0.1.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import path from 'node:path';
import type { HostMedia } from '../../../src/runtime/host.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { NO_LISTENER } from '../../../src/runtime/decision/listener.ts';
import { setSoundTagger, SoundTagger, type SoundEvent } from '../../../src/runtime/media/sounds.ts';
import { MemoryLogger } from '../fakes.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';
import { encodeWav } from '../../../src/shared/voice/wav.ts';
import { mp4, webmWithDuration } from './fixtures.ts';
import { account, call, listenSetup, model, textOf } from './listen-fixture.ts';
import { decodedSpan, fakeAddon, installFakeTagger, RATE, toneThenSilence } from './sounds-fixture.ts';

const QUESTION = { question: 'What can be heard?' };
const deafModels = { accounts: (base: string) => [account('acc_local', 'vllm', 'local', base)], models: () => [model('vllm:llama-3.1-8b', 'acc_local')] };
const listening = { accounts: deafModels.accounts, models: () => [model('vllm:qwen2.5-omni-7b', 'acc_local')] };

/** A fake tagger for `dataDir` (installed or downloaded on first need) answering `events` per window. */
function useTagger(dataDir: string, events: (index: number) => SoundEvent[], installed: boolean) {
  if (installed) installFakeTagger(dataDir);
  const installs: string[] = [];
  const { addon, seen } = fakeAddon((index) => events(index));
  setSoundTagger(dataDir, new SoundTagger({
    dataDir: () => dataDir, log: new MemoryLogger(), addon: () => addon, freeMemoryMb: () => 4000, idleMs: 10,
    install: async (model) => { installs.push(model.id); installFakeTagger(dataDir); },
  }));
  return { installs, seen, done: () => setSoundTagger(dataDir, undefined) };
}

function withNotes(ctx: ToolContext): ToolContext & { notes: string[] } {
  const notes: string[] = [];
  return { ...ctx, status: (note: string) => notes.push(note), notes };
}

test('media.listen without a listening model: the local hearing report – sound model fetched once, sounds, transcript', async () => {
  const t = await listenSetup(deafModels);
  const data = path.join(t.temp.dir, 'data');
  const tagger = useTagger(data, (index) => (index < 3 ? [{ name: 'Speech', prob: 0.71 }, { name: 'Music', prob: 0.1 }] : [{ name: 'Silence', prob: 0.6 }]), false);
  let heard = 0;
  Object.assign(t.h.services, { paths: { temp: t.temp.dir, data }, stt: { state: () => 'ready', hearFile: async () => { heard++; return { text: 'Hallo, hier spricht Ada.' }; } } });
  try {
    const take = await t.put(encodeWav(toneThenSilence(3, 3), RATE), 'voice.wav');
    t.attach(t.chat.id, take);
    await t.media.idle();
    const ctx = withNotes(t.ctx());
    const { action, out } = await call({ file: take.id, ...QUESTION }, ctx);
    assert.equal(out.isError, undefined, textOf(out));
    const report = out.structured as Record<string, unknown>;
    assert.match(String(report.note), /^Heard locally \(no listening model\): tags, not a description/);
    assert.equal(report.heardBy, 'this PC (no listening model connected)');
    assert.equal(report.heard, '0:00–0:06 of 0:06');
    assert.equal(report.more, undefined);
    assert.deepEqual(report.sounds, ['Speech 0:00–0:03 (0.71)', 'Silence 0:03–0:06 (0.60)']);
    assert.equal(report.soundsSpan, '0:00–0:06');
    assert.match(String(report.soundsNote), /a tag, not a description/);
    assert.equal(report.loudness, undefined);
    assert.equal(report.transcript, 'Hallo, hier spricht Ada.');
    assert.equal(report.listener, NO_LISTENER);
    assert.deepEqual(tagger.installs, ['ced-mini'], 'the sound model was downloaded on first need');
    assert.ok(ctx.notes.includes('downloading the sound model (10 MB, once)'));
    assert.equal(heard, 1);
    assert.equal(t.chats().length, 0);

    // Music only, the whole recording tagged: nothing new is transcribed.
    const song = await t.put(encodeWav(toneThenSilence(4, 0), RATE), 'song.wav');
    t.attach(t.chat.id, song);
    setSoundTagger(data, undefined);
    useTagger(data, () => [{ name: 'Music', prob: 0.9 }, { name: 'Piano', prob: 0.4 }], true);
    const music = (await call({ file: song.id, ...QUESTION }, t.ctx())).out.structured as Record<string, unknown>;
    assert.deepEqual(music.sounds, ['Music 0:00–0:04 (0.90)', 'Piano 0:00–0:04 (0.40)']);
    assert.match(String(music.transcriptNote), /^No speech was recognised, so nothing was transcribed; media\.transcribe transcribes it anyway\.$/);
    assert.equal(heard, 1);
  } finally { tagger.done(); setSoundTagger(data, undefined); await t.close(); }
});

test('media.listen\'s local report: a stop during the sound tagging fails clearly and starts no transcription', async () => {
  const t = await listenSetup(deafModels);
  const data = path.join(t.temp.dir, 'data');
  const stop = new AbortController();
  const tagger = useTagger(data, () => { stop.abort(); return [{ name: 'Speech', prob: 0.8 }]; }, true);
  let heard = 0;
  Object.assign(t.h.services, { paths: { temp: t.temp.dir, data }, stt: { state: () => 'ready', hearFile: async () => { heard++; return { text: 'words' }; } } });
  try {
    const take = await t.put(encodeWav(toneThenSilence(3, 0), RATE), 'voice.wav');
    t.attach(t.chat.id, take);
    await t.media.idle();
    const { out } = await call({ file: take.id, ...QUESTION }, t.ctx('ag_ada', stop.signal));
    assert.equal(out.isError, true);
    assert.equal(textOf(out), 'Stopped before the recording was heard.');
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(heard, 0, 'a stop never starts speech to text');
  } finally { tagger.done(); await t.close(); }
});

test('media.listen with a listener: a video\'s asked span goes out as a 16 kHz WAV no longer than judged, with the local tags', async () => {
  const t = await listenSetup(listening);
  const paid = await listenSetup({ allowPaid: true, accounts: (base) => [account('acc_or', 'openrouter', 'api_key', base)], models: () => [model('openrouter:google/gemini-3.8-flash', 'acc_or', { tier: 'small' })] });
  const data = path.join(t.temp.dir, 'data');
  const tagger = useTagger(data, () => [{ name: 'Music', prob: 0.9 }], true);
  const sound = toneThenSilence(8, 0);
  const asked: Array<Parameters<NonNullable<HostMedia['audio']>>[0]> = [];
  for (const setup of [t, paid]) {
    const services = setup.h.services as RuntimeServices;
    Object.assign(services, { paths: { temp: setup.temp.dir, data } });
    services.host = { ...services.host, media: { keyframes: async () => { throw new Error('not used'); }, audio: async (input) => { asked.push(input); return decodedSpan(sound, { ...input, maxMs: 1_200_000 }); } } };
  }
  try {
    const clip = await t.put(mp4({ durationMs: 8000, video: { width: 640, height: 360 } }), 'clip.mp4');
    t.attach(t.chat.id, clip);
    await t.media.idle();
    const { out } = await call({ file: `media:${clip.id}#t=2.000,6.000`, ...QUESTION }, t.ctx());
    assert.equal(out.isError, undefined, textOf(out));
    assert.ok(asked.every((input) => input.mime === 'video/mp4'), 'decoded by the host (or from its decode cache)');
    const [request] = t.chats();
    const [text, audio] = request.body.messages[1].content;
    assert.equal(audio.input_audio.format, 'wav');
    assert.equal(Buffer.from(audio.input_audio.data, 'base64').length, 44 + 4 * RATE * 2, 'the asked 4 s went out');
    assert.match(text.text, /^Recording: clip\.mp4 \(video\/mp4, 0:08\.0 long\)\./);
    assert.match(text.text, /I hear 0:02–0:06 of 0:08 as 16 kHz mono; the audio starts at 0:02 of the recording/);
    assert.match(text.text, /A small sound model on this PC tagged .*: Music 0:02–0:06 \(0\.90\)\./);
    const result = out.structured as Record<string, unknown>;
    assert.equal(result.answer, 'A calm solo piano.');
    assert.equal(result.heard, '0:02–0:06 of 0:08');
    assert.match(String(result.more), /goes on after 0:06: call media\.listen again with start 6/);
    assert.deepEqual(result.sounds, ['Music 0:02–0:06 (0.90)']);
    const left = () => readdirSync(t.temp.dir).filter((name) => name.startsWith('listen-'));
    for (let i = 0; i < 100 && left().length; i++) await new Promise((resolve) => setTimeout(resolve, 20));
    assert.deepEqual(left(), [], 'the temporary WAV is gone');

    // A pay-per-use listener is judged on the probed length (a 3 s voice note plus a second of margin), and
    // no more than that goes out although the decoder has 8 s of sound for it.
    const note = await paid.put(webmWithDuration(3000), 'note.webm', 'audio/webm');
    paid.attach(paid.chat.id, note);
    await paid.media.idle();
    const judged = await call({ file: note.id, ...QUESTION }, paid.ctx());
    assert.equal(judged.out.isError, undefined, textOf(judged.out));
    assert.equal(Buffer.from(paid.chats()[0].body.messages[1].content[1].input_audio.data, 'base64').length, 44 + 4 * RATE * 2);
    assert.deepEqual(paid.spends.map((entry) => entry.amount), [0.02]);

    const backwards = await call({ file: clip.id, start: 5, end: 3, ...QUESTION }, t.ctx());
    assert.match(textOf(backwards.out), /span ends before it starts/);
    const outside = await call({ file: clip.id, start: 20, ...QUESTION }, t.ctx());
    assert.match(textOf(outside.out), /only 0:08 long; start inside it/);
    assert.equal(t.chats().length, 1);
  } finally { tagger.done(); await t.close(); await paid.close(); }
});
