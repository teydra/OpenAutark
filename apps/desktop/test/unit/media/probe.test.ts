// Media probe (src/runtime/media/probe*.ts): the header parsers – WAV, MP3 (CBR / Xing / VBRI), MP4 (moov at the
// end, 64-bit mdat, video size, audio-only), late-SOF JPEG, PDF pages via the injected counter.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bytesSource, probeSource } from '../../../src/runtime/media/probe.ts';
import { mp3Duration, wavDuration } from '../../../src/runtime/media/probe-audio.ts';
import { mp4Facts } from '../../../src/runtime/media/probe-container.ts';
import { countPdfPages, type PdfPageCounter } from '../../../src/runtime/media/pdf-pages.ts';
import { fakePdf, jpegLateSof, mp3Cbr, mp3Vbri, mp3Xing, mp4, png, realPdf, str, wav, zeros } from './fixtures.ts';

const noPdf: { pdfPages: PdfPageCounter } = { pdfPages: async () => undefined };
const probe = (bytes: Uint8Array, mime: string, deps = noPdf) => probeSource(bytesSource(bytes), mime, deps);

test('WAV: data bytes / byte rate, chunks before data are skipped (word aligned)', async () => {
  assert.deepEqual(await probe(wav(2000), 'audio/wav'), { durationMs: 2000 });
  assert.equal(await wavDuration(bytesSource(str('RIFF....AVI '))), undefined);
});

test('MP3: CBR estimate (ID3v2 skipped, ID3v1 excluded), Xing and VBRI frame counts', async () => {
  assert.deepEqual(await probe(mp3Cbr(48000), 'audio/mpeg'), { durationMs: 3000 });
  assert.deepEqual(await probe(mp3Xing(1000), 'audio/mpeg'), { durationMs: 26122 }); // 1000 × 1152 / 44.1 kHz
  assert.deepEqual(await probe(mp3Vbri(500), 'audio/mpeg'), { durationMs: 13061 });
  assert.equal(await mp3Duration(bytesSource(zeros(5000))), undefined);
});

test('MP4: moov after a 64-bit mdat gives duration and video size; audio-only video/mp4 becomes audio', async () => {
  assert.deepEqual(await probe(mp4({ durationMs: 12345, video: { width: 1920, height: 1080 } }), 'video/mp4'), { durationMs: 12345, width: 1920, height: 1080 });
  assert.deepEqual(await probe(mp4({ durationMs: 4000 }), 'video/mp4'), { durationMs: 4000, kind: 'audio' });
  assert.deepEqual(await probe(mp4({ durationMs: 4000 }), 'audio/mp4'), { durationMs: 4000 });
  assert.equal(await mp4Facts(bytesSource(zeros(64))), undefined);
});

test('images: header size, also when the JPEG frame header sits beyond 64 KiB', async () => {
  assert.deepEqual(await probe(png(640, 480), 'image/png'), { width: 640, height: 480 });
  assert.deepEqual(await probe(jpegLateSof(4000, 3000), 'image/jpeg'), { width: 4000, height: 3000 });
  assert.deepEqual(await probe(png(1, 1), 'image/heic'), {});
});

test('PDF pages come from the injected counter; unknown types and garbage yield no facts', async () => {
  let seen = 0;
  const facts = await probe(fakePdf(), 'application/pdf', { pdfPages: async (bytes) => { seen = bytes.length; return 12; } });
  assert.deepEqual(facts, { pages: 12 });
  assert.equal(seen, fakePdf().length);
  assert.deepEqual(await probe(fakePdf(), 'application/pdf'), {});
  assert.deepEqual(await probe(zeros(100), 'application/zip'), {});
  assert.deepEqual(await probe(zeros(100), 'video/mp4'), {});
  assert.deepEqual(await probe(zeros(100), 'audio/wav'), {});
});

test('countPdfPages: real pdf.js page count; damaged PDFs give undefined instead of throwing', async () => {
  assert.equal(await countPdfPages(realPdf(3)), 3);
  assert.equal(await countPdfPages(str('%PDF-1.4 garbage')), undefined);
});
