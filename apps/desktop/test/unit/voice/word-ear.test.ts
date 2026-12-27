// The PC's "Hey Autark" ear (src/shared/voice/word-ear.ts) with the phone's own net and clips (apps/android): the same
// numbers as hotword/front.py, the words heard once as they end, silence and a hum heard as nothing.
// Owns: these assertions only. Never: a microphone or a real person.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MELS, WordEar } from '../../../src/shared/voice/word-ear.ts';
import { clips, net, pcm } from './hey-clips.ts';

const rate = 16_000;

/** Where the words were heard, in samples. */
function heardAt(ear: WordEar, sound: Int16Array, size = 320): number[] {
  const out: number[] = [];
  let last = -rate;
  for (let at = 0; at < sound.length; at += size) {
    const block = sound.subarray(at, Math.min(sound.length, at + size));
    if (!ear.heard(block)) continue;
    if (at + block.length - last > 640) out.push(at + block.length);
    last = at + block.length;
  }
  return out;
}

test('the numbers are front.py\'s', () => {
  const rows = readFileSync(new URL('../../../../android/test/phoneuse/hotword/rows.u8', import.meta.url));
  const ear = new WordEar(net());
  let row = 0, off = 0;
  for (const sample of pcm(clips[0]!.file)) {
    const numbers = ear.add(sample);
    if (!numbers) continue;
    for (let m = 0; m < MELS; m++) {
      const far = Math.abs(Math.round(numbers[m]! * 64) - rows[row * MELS + m]!);
      assert.ok(far <= 1, `row ${row}, pitch ${m}: ${far} off`);
      off += far;
    }
    row++;
  }
  assert.equal(row * MELS, rows.length);
  assert.ok(off < rows.length / 500, `${off} of ${rows.length} off by one`);
});

test('the words are heard once as they end, other sentences are not', () => {
  const ear = new WordEar(net());
  let yes = 0, no = 0;
  for (const clip of clips) {
    ear.clear();
    const sound = pcm(clip.file);
    const at = heardAt(ear, sound);
    if (clip.end === '~') { no++; assert.ok(at.length > 0, `${clip.file} is taken by the ear: the text check refuses it`); }
    else if (clip.end === '-') { no++; assert.deepEqual(at, [], `${clip.file} (“${clip.said}”) heard`); }
    else {
      yes++;
      const end = Number(clip.end);
      assert.ok(at.length > 0 && at.at(-1)! - at[0]! <= rate / 2, `${clip.file} is heard once, not ${at}`);
      assert.ok(at[0]! > end - 3200 && at[0]! < end + 8000, `${clip.file} heard at ${at[0]}, words end ${end}`);
      ear.clear();
      const small = heardAt(ear, sound, 7);
      assert.ok(Math.abs(small[0]! - at[0]!) <= 320, `blocks of 7 samples: ${small} ${at}`);
    }
  }
  assert.ok(yes >= 4 && no >= 4, `clips of both kinds: ${yes} ${no}`);
});

test('silence and a hum say nothing; another file is refused', () => {
  const ear = new WordEar(net());
  assert.deepEqual(heardAt(ear, new Int16Array(rate * 5)), []);
  const hum = Int16Array.from({ length: rate * 5 }, (_, i) => 12_000 * Math.sin(i * 0.08));
  assert.deepEqual(heardAt(ear, hum), []);
  const other = net().slice();
  other[0] = 'X'.charCodeAt(0);
  assert.throws(() => new WordEar(other), /hey_autark/);
});
