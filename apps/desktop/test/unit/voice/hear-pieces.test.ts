// 2.1.114: a recording the hearing model cannot take as it is – over 10 MB, or no WAV/MP3 – is heard in pieces
// (src/runtime/voice/hear-pieces.ts, src/shared/voice/pieces.ts): cut at the quiet places, one after another, each told how
// the one before it ended; a long decode goes on where its last whole piece stopped; a piece that fails leaves no text with
// a hole; the pieces' files are gone afterwards.
// Owns: these assertions only. Never: a real decoder, model or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { heardAs, inPieces, TOO_LONG, type SoundPiece } from '../../../src/runtime/voice/hear-pieces.ts';
import type { MarkedText } from '../../../src/shared/voice/marks.ts';
import { joinPieces, piecePrompt, wavPieces } from '../../../src/shared/voice/pieces.ts';
import { encodeWav, parseWav } from '../../../src/shared/voice/wav.ts';
import { tempDir } from '../store/helpers.ts';

const RATE = 16_000;
const MB = 1024 * 1024;

/** `seconds` of a tone, silent for half a second from each of `quiet`. */
function tone(seconds: number, quiet: number[] = []): Float32Array {
  const samples = new Float32Array(seconds * RATE);
  for (let i = 0; i < samples.length; i++) {
    const at = i / RATE;
    samples[i] = quiet.some((from) => at >= from && at < from + 0.5) ? 0 : 0.3 * Math.sin((2 * Math.PI * 440 * i) / RATE);
  }
  return samples;
}

/** A stored recording: a WAV read here, or a format only the app window decodes (`host`). */
function stored(samples: Float32Array, mime = 'audio/wav', name = 'take.wav') {
  const temp = tempDir();
  const file = path.join(temp.dir, name);
  const bytes = encodeWav(samples, RATE);
  writeFileSync(file, bytes);
  const asked: Array<{ startMs: number; maxMs: number }> = [];
  const services = {
    paths: { temp: temp.dir },
    files: { get: () => ({ id: 'f1', mime, name, size: bytes.byteLength }), read: async () => new Uint8Array(readFileSync(file)), local: async () => file },
    host: { media: { audio: async ({ startMs, maxMs }: { startMs: number; maxMs: number }) => {
      asked.push({ startMs, maxMs });
      const from = Math.round((startMs / 1000) * RATE);
      const to = Math.min(samples.length, from + Math.round((maxMs / 1000) * RATE));
      return { sampleRate: RATE, pcm: encodeWav(samples.subarray(from, to), RATE).subarray(44), durationMs: (samples.length / RATE) * 1000, startMs, partial: to < samples.length };
    } } },
  } as unknown as Parameters<typeof inPieces>[0];
  return { services, asked, temp, left: () => readdirSync(path.join(temp.dir, 'hear-pieces')) };
}

const seconds = (piece: SoundPiece) => parseWav(new Uint8Array(readFileSync(piece.audio.path))).samples.length / RATE;

test('a WAV or MP3 of up to 10 MB goes as it is; a larger one, and every other format this PC decodes, in pieces', () => {
  const app = { host: { media: { audio: async () => undefined } } } as never;
  const headless = { host: { media: {} } } as never;
  assert.equal(heardAs(app, { mime: 'audio/wav', name: 'a.wav', size: 10 * MB }), 'whole');
  assert.equal(heardAs(app, { mime: 'audio/mpeg', name: 'a.mp3', size: 2 * MB }), 'whole');
  assert.equal(heardAs(app, { mime: 'audio/wav', name: 'a.wav', size: 10 * MB + 1 }), 'pieces', 'over 5 min 27 s of a dictation');
  for (const [mime, name] of [['audio/ogg; codecs=opus', 'WhatsApp.ogg'], ['audio/mp4', 'memo.m4a'], ['video/webm', 'talk.webm'], ['video/quicktime', 'clip.mov']]) {
    assert.equal(heardAs(app, { mime, name, size: MB }), 'pieces', name);
    assert.equal(heardAs(headless, { mime, name, size: MB }), undefined, `${name}: nothing decodes it without the app window`);
  }
  assert.equal(heardAs(headless, { mime: 'audio/wav', name: 'a.wav', size: 30 * MB }), 'pieces', 'a WAV needs no window');
  assert.equal(heardAs(app, { mime: 'audio/amr', name: 'old.amr', size: MB }), undefined);
  assert.equal(heardAs(app, { mime: 'audio/wav', name: 'a.wav', size: 0 }), undefined);
});

test('a long dictation: cut where nobody speaks, heard in turn, each piece told how the one before ended; no file stays', async () => {
  const { services, temp, left } = stored(tone(25, [9.2, 18.4]));
  try {
    const pieces: Array<{ index: number; before: string; seconds: number; mime: string }> = [];
    const answers: MarkedText[] = [
      { text: 'Ruf bitte bei Teydra an', marks: { speakers: [{ at: 0, name: 'Stan' }], dictated: [{ start: 0, end: 23, notes: ['sounds in a hurry'] }] } },
      { text: '' },
      { text: 'und sag Freilassing.', marks: { dictated: [{ start: 0, end: 20, notes: ['"Freilassing" 80 %, maybe "Verlassing"'] }] } },
    ];
    const heard = await inPieces(services, 'f1', async (piece) => {
      pieces.push({ index: piece.index, before: piece.before, seconds: seconds(piece), mime: piece.audio.mime });
      return answers[piece.index];
    }, { pieceMs: 10_000 });
    assert.equal(heard.text, 'Ruf bitte bei Teydra an und sag Freilassing.', 'one plain text; a silent piece adds nothing');
    assert.deepEqual(heard.marks?.dictated?.[0].notes, ['sounds in a hurry', '"Freilassing" 80 %, maybe "Verlassing"'], 'the notes of all pieces together');
    assert.deepEqual(heard.marks?.speakers, [{ at: 0, name: 'Stan' }]);
    assert.deepEqual(pieces.map((piece) => piece.before), ['', 'Stan: Ruf bitte bei Teydra an', 'Stan: Ruf bitte bei Teydra an']);
    assert.ok(pieces[0].seconds > 9.2 && pieces[0].seconds < 9.7, `the first ends in the pause: ${pieces[0].seconds}`);
    assert.ok(pieces[0].seconds + pieces[1].seconds > 18.4 && pieces[0].seconds + pieces[1].seconds < 18.9, 'the second too');
    assert.ok(Math.abs(pieces.reduce((sum, piece) => sum + piece.seconds, 0) - 25) < 0.001, 'nothing of the sound is lost or doubled');
    assert.deepEqual(left(), []);
  } finally { temp.cleanup(); }
});

test('a recording longer than one decode goes on where its last whole piece stopped, so no word is cut at the seam', async () => {
  const { services, asked, temp } = stored(tone(50, [9.5, 19, 28.5, 38]), 'audio/webm', 'talk.webm');
  try {
    let total = 0;
    const { text } = await inPieces(services, 'f1', async (piece) => { total += seconds(piece); return { text: `p${piece.index}` }; }, { pieceMs: 10_000, spanMs: 25_000 });
    assert.equal(asked.length > 1, true);
    assert.equal(asked[0].startMs, 0);
    assert.ok(asked[1].startMs > 19_000 && asked[1].startMs < 19_500, `the second decode starts in the pause: ${asked[1].startMs}`);
    assert.ok(Math.abs(total - 50) < 0.01, `every second once: ${total}`);
    assert.equal(text, joinPieces(Array.from({ length: 6 }, (_, index) => `p${index}`)).slice(0, text.length));
  } finally { temp.cleanup(); }
});

test('all or nothing: a piece that was not heard ends it, a recording over the longest is not begun; no file stays', async () => {
  const { services, temp, left } = stored(tone(25));
  try {
    let asked = 0;
    await assert.rejects(inPieces(services, 'f1', async () => { asked++; if (asked === 2) throw new Error('no network'); return { text: 'words' }; }, { pieceMs: 10_000 }), /no network/);
    assert.equal(asked, 2);
    await assert.rejects(inPieces(services, 'f1', async () => { asked++; return { text: 'words' }; }, { longestMs: 20_000 }), (error: Error) => error.message === TOO_LONG);
    assert.equal(asked, 2, 'not one piece was sent');
    assert.deepEqual(left(), []);
  } finally { temp.cleanup(); }
});

test('over half an hour in a format the app window decodes nothing is heard: its later part would be refused after the first pieces', async () => {
  const heard = async () => { throw new Error('a piece is heard'); };
  for (const [minutes, name, mime, said] of [[30, 'talk.ogg', 'audio/ogg', 'a piece is heard'], [31, 'talk.ogg', 'audio/ogg', TOO_LONG], [31, 'talk.mp3', 'audio/mpeg', TOO_LONG], [31, 'talk.m4a', 'audio/mp4', TOO_LONG], [31, 'talk.wav', 'audio/wav', 'a piece is heard']] as const) {
    const { services, temp, left } = stored(tone(2), mime, name);
    try {
      if (mime === 'audio/wav') writeFileSync(path.join(temp.dir, name), encodeWav(new Float32Array(minutes * 60 * 1_000).fill(0.3), 1_000)); // read here, any part of it
      const { audio } = services.host.media as unknown as { audio: (span: { startMs: number; maxMs: number }) => Promise<object> };
      const long = { ...services, host: { media: { audio: async (span: { startMs: number; maxMs: number }) => ({ ...await audio(span), durationMs: minutes * 60_000 }) } } } as unknown as typeof services;
      await assert.rejects(inPieces(long, 'f1', heard, { spanMs: 10_000 }), (error: Error) => error.message === said, `${minutes} minutes, ${name}`);
      assert.deepEqual(left(), []);
    } finally { temp.cleanup(); }
  }
});

test('the phone\'s cut of a WAV and the ask of a later piece', () => {
  const pieces = wavPieces(encodeWav(tone(25, [9]), RATE), 10_000)!;
  assert.equal(pieces.length, 3);
  assert.ok(Math.abs(pieces.reduce((sum, piece) => sum + parseWav(piece).samples.length, 0) - 25 * RATE) < 1);
  assert.equal(wavPieces(new Uint8Array(50), 10_000), undefined, 'no WAV: no pieces');
  assert.match(piecePrompt('Transcribe this voice message.', 0, ''), /^Transcribe this voice message\. It is the first piece/);
  const later = piecePrompt('Transcribe this voice message.', 1, `${'x'.repeat(700)} ⟦@Stan⟧ruf an`);
  assert.match(later, /⟦@Stan⟧ruf an"""$/);
  assert.ok(later.length < 1_000, 'only the end of what came before');
  assert.ok(!existsSync('hear-pieces'));
});
