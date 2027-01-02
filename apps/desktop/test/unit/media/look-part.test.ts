// media.view on one part of a video (27.12.2026): start and end, or a media: reference's time span, ask the host for frames
// of exactly that part; a model that hears in its own turn gets the part's own sound beside them (a WAV of the same span).
// The clip is silent except for one beep, so frames and sound can be matched. A video file by its path is looked at the
// same way through a copy that leaves the store after an hour, unless it was there before.
// With video: true the complete video comes piece by piece (media-piece.ts), each naming the call for the next.
// Owns: these tests. Never: loads the real sound model, reaches a host or a network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Keyframes } from '../../../src/shared/api/host-bridge.ts';
import type { ModelInfo } from '../../../src/shared/model/providers.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { HostMedia } from '../../../src/runtime/host.ts';
import { setSoundTagger, SoundTagger } from '../../../src/runtime/media/sounds.ts';
import { COPY_HOLD_MS as VIDEO_FILE_HOLD_MS } from '../../../src/runtime/tools/builtin/media-file.ts';
import { COMPLETE_NOTE } from '../../../src/runtime/tools/builtin/media-piece.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { mediaTools } from '../../../src/runtime/tools/builtin/media.ts';
import type { ToolContext, ToolOutput } from '../../../src/runtime/tools/types.ts';
import { parseWav } from '../../../src/shared/voice/wav.ts';
import { MemoryLogger } from '../fakes.ts';
import { webmWithDuration } from './fixtures.ts';
import { decodedSpan, fakeAddon, installFakeTagger, RATE } from './sounds-fixture.ts';
import { sttSetup } from './stt-fixture.ts';

const tool = mediaTools.find((entry) => entry.name === 'media.view')!;
const LENGTH_MS = 90_000;
const BEEP = { from: 41.2, to: 41.5 };

/** The clip's sound: nothing, except a 0.3 s beep at 41.2 s. */
function beepAt(): Float32Array {
  const samples = new Float32Array((LENGTH_MS / 1000) * RATE);
  for (let i = Math.round(BEEP.from * RATE); i < BEEP.to * RATE; i++) samples[i] = 0.5 * Math.sin((2 * Math.PI * 880 * i) / RATE);
  return samples;
}

const model = (id: string, engine: ModelInfo['engine'], caps: ModelInfo['caps']) => ({ id, name: id, model: id, engine, caps }) as ModelInfo;
const MODELS: Record<string, ModelInfo> = {
  movie: model('movie', 'compatible', { vision: true, videoIn: true }),
  ear: model('ear', 'codex', { vision: true, audioIn: true }),
  eyes: model('eyes', 'claude', { vision: true }),
  blind: model('blind', 'compatible', { vision: false }),
};

/** A stored 90 s clip in Ada's chat, a host that answers the asked part, the sound model installed and a model catalog. */
async function setup(length = LENGTH_MS, decodedLength = length) {
  const t = sttSetup();
  const services = t.services as RuntimeServices;
  const data = path.join(t.temp.dir, 'data');
  const workspace = path.join(t.temp.dir, 'ws');
  mkdirSync(workspace);
  installFakeTagger(data);
  const { addon } = fakeAddon((_index, samples) => (samples.some((value) => value > 0.1) ? [{ name: 'Beep', prob: 0.9 }] : [{ name: 'Silence', prob: 0.7 }]));
  setSoundTagger(data, new SoundTagger({ dataDir: () => data, log: new MemoryLogger(), addon: () => addon, freeMemoryMb: () => 4000, idleMs: 10, install: async () => {} }));
  const sound = beepAt();
  const asked: Array<Parameters<HostMedia['keyframes']>[0]> = [];
  const decoded: Array<{ startMs?: number; maxMs?: number }> = [];
  const still = { on: false };
  const keyframes = async (input: Parameters<HostMedia['keyframes']>[0]): Promise<Keyframes> => {
    asked.push(input);
    const from = input.startMs ?? 0;
    // Two pictures per job, each of its own bytes unless the clip stands still.
    const frames = [from, from + 1_000].map((atMs) => ({ atMs, scene: false, data: new Uint8Array(still.on ? [0xff, 0xd8] : [0xff, 0xd8, atMs >> 16, (atMs >> 8) & 255, atMs & 255]), width: 768, height: 432, mime: 'image/jpeg' as const }));
    return { durationMs: decodedLength, width: 1920, height: 1080, frames };
  };
  const audio: HostMedia['audio'] = async (input) => { decoded.push({ startMs: input.startMs, maxMs: input.maxMs }); return decodedSpan(sound, input); };
  Object.assign(services, {
    paths: { temp: t.temp.dir, data, workspace, blobs: path.join(t.temp.dir, 'blobs') },
    host: { ...services.host, media: { keyframes, audio } },
    catalog: { ...services.catalog, get: (id: string) => MODELS[id] },
  });
  const clip = await t.put(webmWithDuration(length), 'machine.webm', 'video/webm');
  t.attach(t.chat.id, clip);
  await t.media.idle();
  const run = (args: Record<string, unknown>, modelId: string) => {
    const ctx: ToolContext = { agent: t.h.org.require('ag_ada'), runId: 'run_1', conversationId: t.chat.id, mode: 'general', services, signal: new AbortController().signal, status() {}, modelId };
    return tool.run(args.path ? args : { file: clip.id, ...args }, ctx);
  };
  /** A video file in the workspace, as an agent leaves one it rendered; a length of its own makes bytes of its own. */
  const render = (name: string, durationMs = LENGTH_MS - 1) => { const file = path.join(workspace, name); writeFileSync(file, webmWithDuration(durationMs)); return file; };
  /** When the store's clean-up looks at a file again (undefined: it is not queued). */
  const goesAt = (id: string) => t.h.db.get<{ due: number }>(`SELECT updated_at AS due FROM kv WHERE ns = 'files.reclaim' AND key = ?`, [id])?.due;
  const done = () => { setSoundTagger(data, undefined); t.temp.cleanup(); };
  return { t, services, clip, asked, decoded, still, run, render, goesAt, done };
}

const summaryOf = (out: ToolOutput) => out.structured as Record<string, unknown>;
const soundIn = (out: ToolOutput) => out.content.filter((part) => part.type === 'audio');
const lastText = (out: ToolOutput) => (out.content.at(-1) as { text: string }).text;

test('a model that hears gets a part\'s frames and the part\'s own sound, both of exactly the asked span', async () => {
  const s = await setup();
  try {
    const out = await s.run({ start: 40, end: 43, frames: 2 }, 'ear');
    assert.equal(out.isError, undefined, lastText(out));
    assert.deepEqual(s.asked, [{ fileId: s.clip.id, mime: 'video/webm', frames: 2, startMs: 40_000, endMs: 43_000 }]);
    assert.deepEqual(out.content.map((part) => part.type), ['text', 'image', 'text', 'image', 'text', 'audio', 'text']);
    assert.equal((out.content[4] as { text: string }).text, 'The video\'s own sound of 0:40.0–0:43.0; it begins at 0:40.0 of the video.');
    const [sound] = soundIn(out);
    assert.ok(sound.type === 'audio');
    assert.equal(sound.mime, 'audio/wav');
    const wav = parseWav(new Uint8Array(Buffer.from(sound.dataBase64, 'base64')));
    assert.equal(wav.sampleRate, RATE);
    assert.equal(wav.samples.length, 3 * RATE, 'as long as the frames\' span');
    const first = wav.samples.findIndex((value) => Math.abs(value) > 0.1) / RATE;
    assert.ok(Math.abs(40 + first - BEEP.from) < 0.01, `the beep sits where it is in the video, heard at ${40 + first}`);
    const summary = summaryOf(out);
    assert.deepEqual([summary.part, summary.sound], ['0:40.0–0:43.0', '0:40.0–0:43.0']);
    assert.equal(summary.sounds, undefined, 'the model hears it, so no tags');
    assert.equal(summary.transcriptNote, 'media.transcribe gives the words; they are the whole video\'s, without times.');
    assert.equal(s.t.calls.count, 0, 'a part starts no transcription');
  } finally { s.done(); }
});

test('a video file by its path, such as a film just rendered: frames and its own sound; the copy leaves the store after an hour', async () => {
  const s = await setup();
  try {
    s.render('out.webm');
    s.render('preview.webm', LENGTH_MS - 2);
    const preview = await s.run({ path: 'preview.webm' }, 'eyes');
    assert.match(String(summaryOf(preview).transcriptNote), /media\.transcribe/);
    assert.equal(s.t.calls.count, 0, 'a path preview never starts speech to text');
    const now = s.t.h.clock.advance(5_000);
    const out = await s.run({ path: 'out.webm', start: 40, end: 43, frames: 2 }, 'ear');
    assert.equal(out.isError, undefined, lastText(out));
    assert.deepEqual(out.content.map((part) => part.type), ['text', 'image', 'text', 'image', 'text', 'audio', 'text']);
    const summary = summaryOf(out);
    const { fileId } = summary.media as { fileId: string };
    assert.notEqual(fileId, s.clip.id);
    assert.deepEqual([summary.path, summary.part, summary.sound], ['out.webm', '0:40.0–0:43.0', '0:40.0–0:43.0']);
    assert.match(String(summary.copyNote), /^media\.fileId is a copy of the file: /);
    assert.doesNotMatch(String(summary.note), /media\.describe/, 'a described copy would stay for good');
    assert.equal(s.goesAt(fileId), now + VIDEO_FILE_HOLD_MS);

    s.t.h.clock.advance(60_000);
    assert.equal((await s.run({ file: fileId, start: 40, end: 43 }, 'ear')).isError, undefined, 'the id works for more looks');
    await s.run({ path: 'out.webm' }, 'ear');
    assert.equal(s.goesAt(fileId), now + VIDEO_FILE_HOLD_MS, 'a second look by path does not start the hour again');
  } finally { s.done(); }
});

test('a video file whose bytes the store already holds is never queued, and says nothing of a chat the agent is not in', async () => {
  const s = await setup();
  try {
    s.render('mine.webm', LENGTH_MS); // the same bytes as the clip in Ada's chat
    s.t.h.clock.advance(5_000);
    const mine = summaryOf(await s.run({ path: 'mine.webm', start: 1, end: 2 }, 'ear'));
    assert.equal((mine.media as { fileId: string }).fileId, s.clip.id);
    assert.equal(s.goesAt(s.clip.id), undefined, 'the chat\'s file stays');

    const theirs = await s.t.put(webmWithDuration(70_000), 'secret-plan.webm', 'video/webm');
    s.t.attach(s.t.other.id, theirs);
    await s.t.media.idle();
    s.t.media.describe!(theirs.id, { description: 'Launch in May', tags: ['launch'] }, 'human');
    s.render('same.webm', 70_000);
    s.t.h.clock.advance(5_000);
    const out = await s.run({ path: 'same.webm', start: 1, end: 2 }, 'ear');
    assert.equal(out.isError, true);
    assert.match(lastText(out), /only view media of chats/);
    assert.doesNotMatch(lastText(out), /secret-plan|Launch|launch/);
    assert.equal(s.goesAt(theirs.id), undefined);
  } finally { s.done(); }
});

test('video:true gives only a confirmed cut to a video model and removes the temporary file, even for an old host', async () => {
  const s = await setup();
  try {
    const file = path.join(s.t.temp.dir, 'cut.mp4');
    const data = Buffer.from('requested part only');
    const asked: unknown[] = [];
    let old = false;
    s.services.host!.media!.preview = async (input) => {
      asked.push(input);
      writeFileSync(file, data);
      return { file, size: data.length, width: 320, height: 240, durationMs: 3000, mime: 'video/mp4', ...(old ? {} : { clip: input.clip }) };
    };
    const args = { video: true, start: 40, end: 43 };
    const out = await s.run(args, 'movie');
    assert.deepEqual(asked, [{ fileId: s.clip.id, mime: 'video/webm', clip: { startMs: 40_000, endMs: 43_000 } }]);
    assert.deepEqual(out.content.slice(1), [{ type: 'video', mime: 'video/mp4', dataBase64: data.toString('base64') }]);
    assert.equal(summaryOf(out).part, '0:40.0–0:43.0');
    assert.equal(summaryOf(out).piece, '0:40.0–0:43.0 of the complete video (1:30.0 long): all of the part asked for; the video goes on after it.');
    assert.equal(existsSync(file), false);
    assert.deepEqual(s.asked, []);
    assert.deepEqual(s.decoded, []);
    assert.equal(summaryOf(await s.run({}, 'movie')).complete, COMPLETE_NOTE.clip);
    old = true;
    const none = await s.run(args, 'movie');
    assert.ok(none.isError);
    assert.ok(!none.content.some((c) => c.type === 'video'));
    Object.assign(s.services, { host: undefined });
    const headless = await s.run(args, 'movie');
    assert.ok(headless.isError);
    assert.match(lastText(headless), /desktop app/);
    assert.equal(existsSync(file), false);
  } finally { s.done(); }
});

test('a video model gets the complete video as cuts of 30 s, each with the call for the next', async () => {
  const s = await setup();
  try {
    const cuts: unknown[] = [];
    s.services.host!.media!.preview = async (input) => {
      cuts.push(input.clip);
      const file = path.join(s.t.temp.dir, 'cut.mp4');
      writeFileSync(file, 'cut');
      return { file, size: 3, width: 320, height: 240, durationMs: input.clip!.endMs - input.clip!.startMs, mime: 'video/mp4', clip: input.clip };
    };
    let args: Record<string, unknown> | undefined = { video: true };
    let last = '';
    while (args) {
      const summary = summaryOf(await s.run(args, 'movie'));
      last = String(summary.piece);
      args = summary.next as Record<string, unknown> | undefined;
    }
    assert.deepEqual(cuts, [[0, 30_000], [30_000, 60_000], [60_000, 90_000]].map(([startMs, endMs]) => ({ startMs, endMs })));
    assert.equal(last, '1:00.0–1:30.0 of the complete video (1:30.0 long): the last piece.');
  } finally { s.done(); }
});

test('long video: decode just the cut, even after 30 minutes, with the original start and the end of the last piece', async () => {
  const s = await setup(1_893_000);
  try {
    const calls: Array<Parameters<NonNullable<HostMedia['audio']>>[0]> = [];
    s.services.host!.media!.audio = async (input) => {
      calls.push(input);
      const samples = new Float32Array(RATE * input.maxMs! / 1000);
      return { ...decodedSpan(samples, {}), startMs: input.startMs!, durationMs: 1_893_000 };
    };
    const first = await s.run({ video: true, start: 1860 }, 'ear');
    assert.equal(first.isError, undefined, lastText(first));
    assert.equal(summaryOf(first).sound, '31:00.0–31:30.0');
    assert.deepEqual(summaryOf(first).next, { file: s.clip.id, start: 1890, video: true });
    const last = await s.run(summaryOf(first).next as Record<string, unknown>, 'ear');
    assert.equal(summaryOf(last).sound, '31:30.0–31:33.0');
    assert.equal(summaryOf(last).next, undefined);
    const tags = summaryOf(await s.run({ video: true, start: 1860, fps: 0.1 }, 'eyes'));
    assert.deepEqual(tags.next, { file: s.clip.id, start: 1890, video: true, fps: 0.1 });
    assert.equal(tags.soundNote, 'Tags only, my model does not hear sound.');
    assert.deepEqual(calls, [
      { fileId: s.clip.id, mime: 'video/webm', startMs: 1_860_000, maxMs: 30_000, clip: true },
      { fileId: s.clip.id, mime: 'video/webm', startMs: 1_890_000, maxMs: 3_000, clip: true },
      { fileId: s.clip.id, mime: 'video/webm', startMs: 1_860_000, maxMs: 30_000, clip: true },
    ]);
  } finally { s.done(); }
});

test('a model that only sees gets the complete video too, 12 s at a time; what stands still is left out; a failed job says so', async () => {
  const s = await setup();
  try {
    const seen = summaryOf(await s.run({ video: true, start: 5 }, 'eyes'));
    assert.deepEqual(s.asked, [{ fileId: s.clip.id, mime: 'video/webm', frames: 12, adaptive: true, startMs: 5_000, endMs: 17_000 }]);
    assert.deepEqual(seen.next, { file: s.clip.id, video: true, start: 17 });
    assert.match(String(seen.soundNote), /^Tags only, my model does not hear sound/);

    s.still.on = true;
    const still = await s.run({ video: true, end: 24 }, 'ear');
    assert.equal(still.content.filter((part) => part.type === 'image').length, 1);
    assert.equal(summaryOf(still).unchangedSkipped, '3: a picture that equals the one before it is left out.');
    assert.equal(summaryOf(still).sound, '0:00.0–0:24.0', 'its sound is whole');

    const frames = s.services.host!.media!.keyframes;
    s.services.host!.media!.keyframes = async (input) => { if (input.startMs) throw new WorkforceError('timeout', 'The video took too long.'); return frames(input); };
    const broken = await s.run({ video: true }, 'ear');
    assert.equal(broken.isError, true, 'never a piece with a hole nobody named');
    assert.equal(lastText(broken), 'The video took too long.');
  } finally { s.done(); }
});
