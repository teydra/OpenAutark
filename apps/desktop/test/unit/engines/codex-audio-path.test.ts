// 2.1.84 (21.12.2026): a voice message stored as an extensionless blob went to Codex as `localAudio` at that path; Codex
// reads a recording's format from its file name only, omitted the audio and the model answered about the file instead
// of its words. engines/codex/audio-path.ts names the turn's recordings: a copy with the format's extension, removed when
// the turn ends. Here: the request the default path builds for a 16 kHz mono 16-bit WAV over a scripted app-server.
// Owns: these assertions only. Never starts a real binary or a model; the WAV is made here (no person's recording).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CodexAudio } from '../../../src/runtime/engines/codex/audio-path.ts';
import { encodeWav } from '../../../src/shared/voice/wav.ts';

/** A 16 kHz mono 16-bit WAV as the page records a voice message: one second, or `samples` long. */
function voiceWav(samples = 16_000): Uint8Array {
  const rate = 16_000;
  const wav = encodeWav(Float32Array.from({ length: samples }, (_, n) => 0.2 * Math.sin(n / 12)), rate);
  const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
  assert.equal(Buffer.from(wav.subarray(8, 12)).toString('latin1'), 'WAVE');
  assert.deepEqual([view.getUint16(22, true), view.getUint32(24, true), view.getUint16(34, true)], [1, 16_000, 16], 'mono, 16 kHz, 16 bit');
  return wav;
}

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
