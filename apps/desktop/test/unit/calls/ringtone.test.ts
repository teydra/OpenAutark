// The one calm ring tone (shared/model/ringtone.ts): made by code, so its licence is ours. Checks: the bell phrase the desktop
// played since 3.1.188 (five notes, 2.8 s period), no clipping, a start from silence and a rest that loops without a click, a
// small file – and that the WAV committed for the Android app is exactly what the script renders from this file (one tone).
// Owns: these assertions only. Never: plays a sound.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CHIME_NOTES, CHIME_PEAK, CHIME_PERIOD_S, CHIME_RATE, normalise, renderChime, ringGain, wavBytes } from '../../../src/shared/model/ringtone.ts';

test('the chime: one 2.8 s bell phrase, the page level under 0.25, five notes, silent rest, no click at the loop point', () => {
  const samples = renderChime();
  assert.equal(samples.length, Math.round(CHIME_PERIOD_S * CHIME_RATE));
  let peak = 0;
  for (const value of samples) peak = Math.max(peak, Math.abs(value));
  assert.ok(peak > 0.1 && peak < 0.25, `page peak ${peak} (3.1.188: at most 0.229, no clipping)`);
  assert.equal(CHIME_NOTES.length, 5);
  assert.ok(Math.abs(samples[0]!) < 0.01, 'starts from silence');
  const rest = samples.subarray(Math.round(1.7 * CHIME_RATE));
  assert.ok(rest.every((value) => value === 0), 'after 1.7 s the period is a true rest');
  const window = (from: number, to: number) => Math.max(...Array.from(samples.subarray(Math.round(from * CHIME_RATE), Math.round(to * CHIME_RATE)), Math.abs));
  assert.ok(window(0.56, 0.7) > 0.05, 'the top note sounds');
  assert.ok(window(1.6, 1.66) < 0.01, 'the tail has faded before the rest');
});

test('the WAV: 16-bit mono, normalised clear of clipping, under 100 KB, and the file in the Android app is what the script renders now', () => {
  const samples = normalise(renderChime());
  assert.ok(Math.abs(Math.max(...Array.from(samples, Math.abs)) - CHIME_PEAK) < 1e-6);
  const bytes = wavBytes(samples);
  assert.ok(bytes.length < 100_000, `${bytes.length} bytes`);
  assert.equal(new TextDecoder().decode(bytes.subarray(0, 4)) + new TextDecoder().decode(bytes.subarray(8, 12)), 'RIFFWAVE');
  const shipped = readFileSync(new URL('../../../../android/app/src/main/res/raw/call_chime.wav', import.meta.url));
  assert.deepEqual(new Uint8Array(shipped), bytes, 'run `node tools/make-call-chime.mjs` in apps/android after changing ringtone.ts');
});

test('one tone: the page plays the shared samples, not a second synthesis of its own', () => {
  const page = readFileSync(new URL('../../../src/ui/chat/call/call-notices.ts', import.meta.url), 'utf8');
  assert.match(page, /renderChime\(CHIME_RATE\)/);
  assert.doesNotMatch(page, /createOscillator/);
});

test('ringGain: the agent\'s volume 0–100 as a gain – squared, never above 1, a missing one is full', () => {
  assert.deepEqual([ringGain(0), ringGain(50), ringGain(100), ringGain(300), ringGain(-5), ringGain(undefined), ringGain(Number.NaN)], [0, 0.25, 1, 1, 0, 1, 1]);
});
