// 2.1.84 (21.12.2026): a voice message stored as an extensionless blob went to Codex as `localAudio` at that path; Codex
// reads a recording's format from its file name only, omitted the audio and the model answered about the file instead
// of its words. engines/codex/audio-path.ts names the turn's recordings: a copy with the format's extension, removed when
// the turn ends. Here: the request the default path builds for a 16 kHz mono 16-bit WAV over a scripted app-server.
// Owns: these assertions only. Never starts a real binary or a model; the WAV is made here (no person's recording).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CodexEngine } from '../../../src/runtime/engines/codex/engine.ts';
import { listCodexModels } from '../../../src/runtime/engines/codex/reads.ts';
import { CodexAudio, codexAudioExtension } from '../../../src/runtime/engines/codex/audio-path.ts';
import { encodeWav } from '../../../src/shared/voice/wav.ts';
import { fakeFinder, fakeSpawn, testSupervisor, turnInput } from './fakes.ts';

/** A 16 kHz mono 16-bit WAV as the page records a voice message: one second, or `samples` long. */
function voiceWav(samples = 16_000): Uint8Array {
  const rate = 16_000;
  const wav = encodeWav(Float32Array.from({ length: samples }, (_, n) => 0.2 * Math.sin(n / 12)), rate);
  const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
  assert.equal(Buffer.from(wav.subarray(8, 12)).toString('latin1'), 'WAVE');
  assert.deepEqual([view.getUint16(22, true), view.getUint32(24, true), view.getUint16(34, true)], [1, 16_000, 16], 'mono, 16 kHz, 16 bit');
  return wav;
}

test('codexAudioExtension: the path\'s own extension, else the type\'s, else the name\'s; nothing Codex cannot read', () => {
  assert.equal(codexAudioExtension({ path: 'C:/blobs/3e93', name: 'Dictation 2026-12-21 16-32.wav', mime: 'audio/wav' }), 'wav');
  assert.equal(codexAudioExtension({ path: 'C:/blobs/3e93', name: 'voice', mime: 'audio/x-wav' }), 'wav');
  assert.equal(codexAudioExtension({ path: 'C:/blobs/memo', name: 'memo.m4a', mime: 'audio/mp4' }), 'm4a');
  assert.equal(codexAudioExtension({ path: 'C:/blobs/song', name: 'song', mime: 'audio/mpeg' }), 'mp3');
  assert.equal(codexAudioExtension({ path: 'C:/blobs/call', name: 'call', mime: 'audio/webm;codecs=opus' }), 'webm');
  assert.equal(codexAudioExtension({ path: 'C:/blobs/note', name: 'note.ogg', mime: 'application/octet-stream' }), 'ogg');
  assert.equal(codexAudioExtension({ path: 'C:/tmp/listen-1.wav', name: 'x', mime: 'audio/mpeg' }), 'wav', 'a named path stays as it is');
  assert.equal(codexAudioExtension({ path: 'C:/blobs/a', name: 'a.flac', mime: 'audio/flac' }), undefined, 'Codex reads no FLAC');
});

test('CodexAudio: an extensionless recording is copied once to a .wav for the turn and removed after it; a named one is not copied', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'codex-audio-test-'));
  try {
    const blob = path.join(dir, 'blob-3e93');
    const wav = voiceWav();
    writeFileSync(blob, wav);
    const temp = path.join(dir, 'tmp');
    const audio = new CodexAudio(temp);
    const named = await audio.named([{ type: 'text', text: 'Transcribe.' }, { type: 'audio', path: blob, name: 'Dictation.wav', mime: 'audio/wav' }], true);
    const copy = (named[1] as { path: string }).path;
    assert.equal(path.dirname(copy), temp);
    assert.match(path.basename(copy), /^codex-audio-[0-9a-f-]{36}\.wav$/, 'the name own-leftovers.ts clears');
    assert.deepEqual(new Uint8Array(readFileSync(copy)), wav, 'the same bytes');
    assert.deepEqual(named[0], { type: 'text', text: 'Transcribe.' });
    assert.deepEqual(await audio.named([{ type: 'audio', path: blob, name: 'x.wav', mime: 'audio/wav' }], false), [{ type: 'audio', path: blob, name: 'x.wav', mime: 'audio/wav' }], 'a model that cannot hear: as it was');
    const already = path.join(dir, 'listen-1.wav');
    writeFileSync(already, wav);
    assert.equal(((await audio.named([{ type: 'audio', path: already, name: 'a', mime: 'audio/wav' }], true))[0] as { path: string }).path, already);
    const shouted = path.join(dir, 'TAKE.WAV');
    writeFileSync(shouted, wav);
    const upper = ((await audio.named([{ type: 'audio', path: shouted, name: 'TAKE.WAV', mime: 'audio/wav' }], true))[0] as { path: string }).path;
    assert.match(path.basename(upper), /^codex-audio-[0-9a-f-]{36}\.wav$/, 'an upper-case extension is copied to a lower-case one too');
    const missing = await audio.named([{ type: 'audio', path: path.join(dir, 'gone'), name: 'gone.wav', mime: 'audio/wav' }], true);
    assert.equal((missing[0] as { path: string }).path, path.join(dir, 'gone'), 'a copy that fails keeps the path');
    // 2.1.84 review: a recording whose line shows only its ends goes as its words when Codex cannot get its sound
    const instead = '(recording 1, #4: its sound did not come along – what was said:)\nRuf bitte den Vermieter an';
    const lost = await audio.named([{ type: 'audio', path: path.join(dir, 'gone'), name: 'gone.wav', mime: 'audio/wav', text: '(recording 1)', instead }], true);
    assert.deepEqual(lost, [{ type: 'text', text: `[file: gone.wav (audio/wav) at ${path.join(dir, 'gone')}]\n${instead}` }], 'a failed copy: its words');
    const flac = await audio.named([{ type: 'audio', path: path.join(dir, 'a'), name: 'a.flac', mime: 'audio/flac', text: '(recording 1)', instead }], true);
    assert.equal((flac[0] as { text: string }).text, `[file: a.flac (audio/flac) at ${path.join(dir, 'a')}]\n${instead}`, 'a format Codex cannot read: its words');
    await audio.release();
    assert.equal(existsSync(copy), false, 'removed when the turn ends');
    assert.equal(existsSync(upper), false);
    assert.deepEqual(readdirSync(temp), []);
    assert.equal(existsSync(blob), true, 'the stored recording stays');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('the default path: a 16 kHz WAV stored without extension goes to a model that hears as localAudio at a .wav, gone after the turn', async () => {
  await defaultPathTurn(voiceWav(), ['blobs', '3e931cd9'], 'Dictation 2026-12-21 16-32.wav');
});

test('2.1.84, the second voice message (2:09, 4,132,908 bytes, at blobs/e4/a6/<sha256>): the same way – copied whole to a .wav, no length limit of ours', async () => {
  const wav = voiceWav(2_066_432); // 129.15 s
  assert.equal(wav.byteLength, 4_132_908, 'the size of the stored recording');
  await defaultPathTurn(wav, ['blobs', 'e4', 'a6', `e4a6154024d31bd23e25151d0e5c87c5${'0'.repeat(32)}`], 'Dictation 2026-12-21 19-30.wav');
});

/** One Codex turn over a scripted app-server with `wav` stored at `at` (no extension): what turn/start sent, checked. */
async function defaultPathTurn(wav: Uint8Array, at: string[], name: string): Promise<void> {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'codex-audio-turn-'));
  try {
    const blob = path.join(dir, ...at);
    mkdirSync(path.dirname(blob), { recursive: true });
    writeFileSync(blob, wav);
    const page = { request: async () => ({ data: [{ model: 'gpt-7-ear', displayName: 'Ear', inputModalities: ['text', 'audio'] }], nextCursor: null }) } as never;
    await listCodexModels(page, new Map());
    const requests: any[] = [];
    let during: { exists: boolean; bytes?: Uint8Array } | undefined;
    const { spawn } = fakeSpawn(({ child }) => {
      child.onLine = (msg) => {
        if (!msg.method || msg.id === undefined) return;
        requests.push(msg);
        if (msg.method === 'initialize') child.send({ id: msg.id, result: { userAgent: 'workforce/0.165.0 (x)' } });
        else if (msg.method === 'thread/start') child.send({ id: msg.id, result: { thread: { id: 'thr_1' } } });
        else if (msg.method === 'turn/start') {
          const sent = msg.params.input.at(-1).path as string;
          during = { exists: existsSync(sent), bytes: existsSync(sent) ? new Uint8Array(readFileSync(sent)) : undefined };
          child.send({ id: msg.id, result: { turn: { id: 'turn_1', status: 'inProgress' } } });
          setTimeout(() => {
            child.send({ method: 'item/completed', params: { threadId: 'thr_1', turnId: 'turn_1', item: { id: 'm1', type: 'agentMessage', text: 'Hallo' } } });
            child.send({ method: 'turn/completed', params: { threadId: 'thr_1', turn: { id: 'turn_1', status: 'completed' } } });
          }, 5);
        } else child.send({ id: msg.id, result: {} });
      };
    });
    const temp = path.join(dir, 'tmp');
    const engine = new CodexEngine({ supervisor: testSupervisor(spawn), finder: fakeFinder({ codex: '/bin/codex' }), cwd: '/engine-cwd', version: '0.2.0', realpath: async (at) => at, tempDir: temp });
    const { input } = turnInput({ model: 'gpt-7-ear', input: [{ type: 'text', text: 'Transcribe this dictation.' }, { type: 'audio', path: blob, name, mime: 'audio/wav' }] });
    assert.equal((await engine.run(input)).stop, 'done');
    await engine.dispose();
    const start = requests.find((r) => r.method === 'turn/start');
    const audio = start.params.input.at(-1);
    assert.equal(audio.type, 'localAudio');
    assert.match(audio.path, /codex-audio-[0-9a-f-]{36}\.wav$/, 'Codex reads the format from this name');
    assert.notEqual(audio.path, blob, 'not the extensionless blob path');
    assert.equal(during?.exists, true, 'the copy is there while Codex starts the turn');
    assert.deepEqual(during?.bytes, wav);
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(existsSync(audio.path), false, 'and gone after it');
    assert.equal(existsSync(blob), true);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
