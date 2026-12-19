// C38 (19.12.2026): one person's sound cut into turns while a meeting is recorded (src/shared/voice/turns.ts). A turn starts a
// little before the voice and ends after a pause – a short one once somebody else speaks –, its sound leaves while it is
// spoken, a cough never leaves, and turns of all people share one count.
// Owns: these assertions only. Never: a microphone or the hearing.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TURN_LONG_MS, TURN_MAX_MS, TurnCutter, type TurnPart } from '../../../src/shared/voice/turns.ts';

const BLOCK_MS = 100;
/** 100 ms of 16 kHz PCM16: a tone as loud as a voice, or the hiss of a quiet room. */
function block(loud: boolean): Uint8Array {
  const samples = new Int16Array(1600);
  for (let index = 0; index < samples.length; index++) samples[index] = Math.round(Math.sin(index / 8) * (loud ? 8000 : 20));
  return new Uint8Array(samples.buffer);
}
const counter = () => { let turn = 0; return () => ++turn; };

/** Plays `script` ([voice?, ms] …) into a cutter and collects what leaves, with the time it left. */
function play(cutter: TurnCutter, script: Array<[boolean, number]>, others: boolean | ((at: number) => boolean) = false, from = 0) {
  const out: Array<TurnPart & { left: number }> = [];
  let at = from;
  for (const [loud, ms] of script) for (let gone = 0; gone < ms; gone += BLOCK_MS, at += BLOCK_MS) {
    const part = cutter.push(block(loud), at, typeof others === 'function' ? others(at) : others);
    if (part) out.push({ ...part, left: at + BLOCK_MS });
  }
  return out;
}
const soundMs = (parts: readonly TurnPart[]) => parts.flatMap((part) => part.pcm).reduce((sum, pcm) => sum + pcm.byteLength / 32, 0);

test('a turn starts a little before the voice, leaves while it is spoken, and ends after a long pause when nobody else speaks', () => {
  const parts = play(new TurnCutter(counter()), [[false, 1000], [true, 2000], [false, 4000]]);
  assert.ok(parts.length > 5, 'it does not wait for the end');
  assert.deepEqual([...new Set(parts.map((part) => part.turn))], [1]);
  assert.equal(parts[0]!.at, 700, '300 ms before the first voice');
  assert.ok(parts[0]!.left <= 1400, 'the first sound leaves within half a second');
  assert.deepEqual(parts.map((part) => part.done), [...parts.slice(1).map(() => false), true]);
  assert.equal(parts.at(-1)!.left, 3000 + 2500);
  assert.equal(soundMs(parts), 300 + 2000 + 300, 'the long quiet is not sent');
});

test('once somebody else speaks, a short pause ends the turn', () => {
  const parts = play(new TurnCutter(counter()), [[false, 500], [true, 1000], [false, 3000]], (at) => at >= 1600);
  assert.equal(parts.at(-1)!.done, true);
  assert.equal(parts.at(-1)!.left, 1500 + 700);
});

test('a pause inside a turn stays in its sound, so the hearing gets the real rhythm', () => {
  const parts = play(new TurnCutter(counter()), [[false, 500], [true, 1000], [false, 1500], [true, 1000], [false, 3000]]);
  assert.deepEqual([...new Set(parts.map((part) => part.turn))], [1]);
  assert.equal(soundMs(parts), 300 + 1000 + 1500 + 1000 + 300);
});

test('a cough never leaves and takes no number', () => {
  const next = counter();
  const cutter = new TurnCutter(next);
  assert.deepEqual(play(cutter, [[false, 1000], [true, 200], [false, 4000]]), []);
  assert.equal(next(), 1);
  assert.equal(cutter.flush(), null);
});

test('a long turn ends at the next short pause, and one without any pause at its longest length', () => {
  const long = play(new TurnCutter(counter()), [[false, 500], [true, TURN_LONG_MS], [false, 800]]);
  assert.equal(long.at(-1)!.done, true);
  const endless = play(new TurnCutter(counter()), [[false, 500], [true, TURN_MAX_MS + 5000]]);
  assert.equal(endless.filter((part) => part.done).length, 1);
  assert.deepEqual([...new Set(endless.map((part) => part.turn))], [1, 2], 'the rest is a turn of its own');
  const first = endless.filter((part) => part.turn === 1);
  assert.equal(soundMs(first), TURN_MAX_MS);
  assert.equal(soundMs(endless), 300 + TURN_MAX_MS + 5000, 'nothing is lost between the two');
});

test('two people share one count, and each is known to be speaking only while the voice goes on', () => {
  const next = counter();
  const [anna, ben] = [new TurnCutter(next), new TurnCutter(next)];
  const first = play(anna, [[false, 500], [true, 1000]]);
  assert.equal(anna.speaking, true);
  const second = play(ben, [[false, 500], [true, 1000]], true, 1500);
  play(anna, [[false, 800]], false, 1500);
  assert.equal(anna.speaking, false);
  assert.deepEqual([first[0]!.turn, second[0]!.turn], [1, 2]);
});

test('the end of the recording closes what is open', () => {
  const cutter = new TurnCutter(counter());
  play(cutter, [[false, 500], [true, 1000]]);
  const last = cutter.flush();
  assert.deepEqual([last?.turn, last?.done], [1, true]);
  assert.equal(cutter.flush(), null);
});
