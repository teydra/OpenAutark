// The one calm ring tone (shared/model/ringtone.ts): made by code, so its licence is ours. Checks: no clipping, a gentle start and
// end that loop without a click, a pause at the end, a small file – and that the WAV committed for the Android app is exactly what
// the script renders from this file (one definition).
// Owns: these assertions only. Never: plays a sound.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CHIME_NOTES, CHIME_PEAK, CHIME_PERIOD_S, CHIME_RATE, renderChime, ringGain, wavBytes } from '../../../src/shared/model/ringtone.ts';

test('the chime: one 3 s period, peak clear of clipping, three notes, silent pause, no click at the loop point', () => {
  const samples = renderChime();
  assert.equal(samples.length, CHIME_PERIOD_S * CHIME_RATE);
  let peak = 0;
  for (const value of samples) peak = Math.max(peak, Math.abs(value));
  assert.ok(peak <= CHIME_PEAK + 1e-6 && peak > CHIME_PEAK - 0.01, `peak ${peak}`);
  assert.equal(CHIME_NOTES.length, 3);
  assert.ok(Math.abs(samples[0]!) < 0.05, 'starts from silence');
  const pause = samples.subarray(Math.round(2.3 * CHIME_RATE));
  assert.ok(pause.every((value) => value === 0), 'the last 0.7 s are a true pause');
  const window = (from: number, to: number) => Math.max(...Array.from(samples.subarray(Math.round(from * CHIME_RATE), Math.round(to * CHIME_RATE)), Math.abs));
  assert.ok(window(0, 0.28) > 0.2 && window(0.3, 0.58) > 0.2 && window(0.6, 0.9) > 0.2, 'each of the three notes sounds');
  assert.ok(window(2.0, 2.2) < 0.1, 'the tail has faded before the pause');
});

test('the WAV: 16-bit mono, under 100 KB, and the file in the Android app is what the script renders now', () => {
  const bytes = wavBytes(renderChime());
  assert.ok(bytes.length < 100_000, `${bytes.length} bytes`);
  assert.equal(new TextDecoder().decode(bytes.subarray(0, 4)) + new TextDecoder().decode(bytes.subarray(8, 12)), 'RIFFWAVE');
  const shipped = readFileSync(new URL('../../../../android/app/src/main/res/raw/call_chime.wav', import.meta.url));
  assert.deepEqual(new Uint8Array(shipped), bytes, 'run `node tools/make-call-chime.mjs` in apps/android after changing ringtone.ts');
});

test('ringGain: the agent\'s volume 0–100 as a gain – squared, never above 1, a missing one is full', () => {
  assert.deepEqual([ringGain(0), ringGain(50), ringGain(100), ringGain(300), ringGain(-5), ringGain(undefined), ringGain(Number.NaN)], [0, 0.25, 1, 1, 0, 1, 1]);
});
