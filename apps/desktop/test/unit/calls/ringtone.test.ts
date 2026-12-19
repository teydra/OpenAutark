// The calm ring tones (shared/model/ringtone.ts): made by code, so their licence is ours. Checks for each: one 2.8 s period,
// no clipping, a start from silence and a rest that loops without a click, about the loudness of the bell; the bell stays the
// default, and the WAV committed for the Android app is exactly what the script renders from it. Then how the page plays them
// (ui/chat/call/ring-tone.ts) on a fake AudioContext: a ring takes the person's tone, a tone tried out sounds once.
// Owns: these assertions only. Never: plays a sound.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CHIME_PEAK, CHIME_PERIOD_S, CHIME_RATE, DEFAULT_RINGTONE, normalise, renderChime, RINGTONE_NAMES, RINGTONES, ringGain, wavBytes } from '../../../src/shared/model/ringtone.ts';
import { playRing, stopRing, tryTone } from '../../../src/ui/chat/call/ring-tone.ts';

const loudness = (samples: Float32Array) => Math.sqrt(samples.reduce((sum, value) => sum + value * value, 0) / samples.length);

test('every tone: one 2.8 s period at the page level under 0.25, a silent rest, no click, about as loud as the bell', () => {
  assert.deepEqual([RINGTONE_NAMES.length, DEFAULT_RINGTONE, RINGTONE_NAMES[0]], [3, 'bell', 'bell']);
  for (const name of RINGTONE_NAMES) {
    const samples = renderChime(CHIME_RATE, name);
    assert.equal(samples.length, Math.round(CHIME_PERIOD_S * CHIME_RATE), name);
    const peak = samples.reduce((top, value) => Math.max(top, Math.abs(value)), 0);
    assert.ok(peak > 0.1 && peak < 0.25, `${name}: page peak ${peak} (3.1.188: at most 0.229, no clipping)`);
    assert.ok(Math.abs(samples[0]!) < 0.01, `${name} starts from silence`);
    const rest = samples.subarray(Math.round(1.7 * CHIME_RATE));
    assert.ok(rest.every((value) => value === 0), `${name}: after 1.7 s the period is a true rest`);
    const ratio = loudness(samples) / loudness(renderChime());
    assert.ok(ratio > 0.8 && ratio < 1.25, `${name} is ${ratio} times as loud as the bell`);
  }
});

test('the bell: five notes, the top one sounds, the tail has faded before the rest', () => {
  const samples = renderChime();
  assert.equal(RINGTONES.bell.notes.length, 5);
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

/** What the page hands to WebAudio: each context's samples and stop time, and whether it was closed. */
function fakeAudio() {
  const made: { samples?: Float32Array; loop?: boolean; closed: boolean; ended?: () => void }[] = [];
  class Fake {
    currentTime = 0;
    destination = {};
    made: (typeof made)[number] = { closed: false };
    constructor() { made.push(this.made); }
    resume() { return Promise.resolve(); }
    close() { this.made.closed = true; return Promise.resolve(); }
    createBuffer() { return { copyToChannel: (samples: Float32Array) => { this.made.samples = samples; } }; }
    createGain() { return { gain: { setValueAtTime() {}, linearRampToValueAtTime() {} }, connect() {} }; }
    createBufferSource() {
      const { made: own } = this;
      return { connect() {}, start() {}, stop() {}, set loop(value: boolean) { own.loop = value; }, set onended(value: () => void) { own.ended = value; } };
    }
  }
  (globalThis as { AudioContext?: unknown }).AudioContext = Fake;
  return made;
}

test('wish 18.12.2026: a ring plays the tone the person chose, the bell without a choice, and changes when they choose another', () => {
  const made = fakeAudio();
  const until = Date.now() + 30_000;
  playRing(until, 100);
  playRing(until, 100);
  assert.equal(made.length, 1, 'the same ring goes on as it is');
  assert.deepEqual(made[0]!.samples, renderChime());
  playRing(until, 100, 'marimba');
  assert.deepEqual([made.length, made[0]!.closed, made[1]!.closed], [2, true, false]);
  assert.deepEqual(made[1]!.samples, renderChime(CHIME_RATE, 'marimba'));
  tryTone('breeze');
  assert.equal(made.length, 2, 'a ring goes first');
  stopRing();
  assert.equal(made[1]!.closed, true);
});

test('wish 18.12.2026: a tone tried out sounds once to its end, the next one replaces it, a ring comes before it', () => {
  const made = fakeAudio();
  tryTone('marimba');
  stopRing(); // the call list changed meanwhile: no call rings
  assert.equal(made[0]!.closed, false);
  tryTone('breeze');
  assert.deepEqual([made.length, made[0]!.closed, made[1]!.closed], [2, true, false]);
  made[0]!.ended!(); // the replaced one ends late
  assert.equal(made[1]!.closed, false);
  made[1]!.ended!();
  assert.equal(made[1]!.closed, true);
  tryTone('bell');
  playRing(Date.now() + 30_000, 100);
  assert.deepEqual([made.length, made[2]!.closed, made[3]!.closed], [4, true, false]);
  stopRing();
});

test('the page has the shared samples only, no second synthesis of its own', () => {
  for (const file of ['call-notices.ts', 'ring-tone.ts']) {
    assert.doesNotMatch(readFileSync(new URL(`../../../src/ui/chat/call/${file}`, import.meta.url), 'utf8'), /createOscillator/);
  }
});

test('ringGain: the agent\'s volume 0–100 as a gain – squared, never above 1, a missing one is full', () => {
  assert.deepEqual([ringGain(0), ringGain(50), ringGain(100), ringGain(300), ringGain(-5), ringGain(undefined), ringGain(Number.NaN)], [0, 0.25, 1, 1, 0, 1, 1]);
});
