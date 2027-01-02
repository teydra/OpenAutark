// Voice-over (record block with video + cues; task_2xr88cmc): the lines, the moment, the pace, the tape and the WAV.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CUE_LIMITS, parseCues, secondsOf } from '../../../src/shared/blocks/cues.ts';
import { encodeWav } from '../../../src/shared/voice/wav.ts';
import { openIfWanted } from '../../../src/ui/blocks/ui/recorder.ts';
import { SampleTape, momentAt, paceHint, targetWpm, wavSeconds, wordCount } from '../../../src/ui/blocks/ui/voiceover.ts';

const cues = [
  { text: 'Welcome to the drone test.', start: 0, end: 3 },
  { text: 'Here the camera turns to the left and shows the whole valley below.', start: 3.5, end: 9 },
  { text: 'Thanks for watching.', start: 12, end: 14 },
];

test('parseCues: seconds, m:ss and decimal commas; sorted by start; the lines come back trimmed', () => {
  const result = parseCues([
    { text: ' Second ', start: '0:04', end: '0:06,5' },
    { text: 'First', start: 1, end: '3' },
  ]);
  assert.deepEqual(result.cues, [{ text: 'First', start: 1, end: 3 }, { text: 'Second', start: 4, end: 6.5 }]);
  assert.equal(secondsOf('1:02:03.5'), 3723.5);
  assert.equal(secondsOf('abc'), undefined);
});

test('parseCues: overlap up to 0.3 s is rounding, more is a problem that names both lines', () => {
  assert.ok(parseCues([{ text: 'a', start: 0, end: 3 }, { text: 'b', start: 2.8, end: 5 }]).cues);
  const bad = parseCues([{ text: 'b', start: 2, end: 5 }, { text: 'a', start: 0, end: 3 }]);
  assert.match(bad.problem ?? '', /^cue 1 starts at 2 s while cue 2 runs until 3 s/);
});

test('a microphone that opens after the person left or cancelled is closed at once; one still wanted stays open', async () => {
  let wanted = true;
  let allow: (stream: string) => void = () => undefined;
  const closed: string[] = [];
  const prompt = () => openIfWanted(new Promise<string>((resolve) => { allow = resolve; }), () => wanted, (stream) => closed.push(stream));
  const stays = prompt();
  allow('first');
  assert.equal(await stays, 'first');
  assert.deepEqual(closed, []);
  const late = prompt();
  wanted = false; // the widget went away while the permission prompt was open
  allow('second');
  assert.equal(await late, undefined);
  assert.deepEqual(closed, ['second']);
  await assert.rejects(openIfWanted(Promise.reject(new Error('denied')), () => true, () => undefined), /denied/);
});

test('encodeWav: a 44-byte header, 16-bit mono, clipped samples, exact length', () => {
  const wav = encodeWav(Float32Array.from([0, 1, -1, 2, -2, 0.5]), 48000);
  assert.equal(wav.length, 44 + 12);
  const view = new DataView(wav.buffer);
  const word = (at: number) => String.fromCharCode(...wav.subarray(at, at + 4));
  assert.deepEqual([word(0), word(8), word(12), word(36)], ['RIFF', 'WAVE', 'fmt ', 'data']);
  assert.equal(view.getUint32(4, true), 36 + 12);
  assert.equal(view.getUint16(20, true), 1, 'PCM');
  assert.equal(view.getUint16(22, true), 1, 'mono');
  assert.equal(view.getUint32(24, true), 48000);
  assert.equal(view.getUint32(28, true), 96000);
  assert.equal(view.getUint16(34, true), 16);
  assert.equal(view.getUint32(40, true), 12);
  assert.deepEqual([0, 1, 2, 3, 4, 5].map((i) => view.getInt16(44 + i * 2, true)), [0, 32767, -32768, 32767, -32768, 16384]);
  assert.equal(wavSeconds(96000, 48000), 2);
  assert.equal(wavSeconds(10, 0), 0);
});
