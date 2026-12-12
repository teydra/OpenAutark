// 3.1.236: a phone's Video tab that plays a light copy says why, and how to get the full file (video-versions.ts lightCopyLine,
// fed by media-save.ts saveLimit). The limit's number lives in lib/files.ts only: the line never repeats it.
// Owns: these assertions only. Never: the DOM or RPC.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PHONE_FILE_MAX } from '../../../src/ui/lib/files.ts';
import { cantSave, saveLimit } from '../../../src/ui/workspace/media-save.ts';
import { lightCopyLine } from '../../../src/ui/workspace/video-versions.ts';

const MB = 1024 * 1024;
/** A phone app on the link, with no native port (the S9 test): its limit is PHONE_FILE_MAX. */
const phone = { link: () => true, port: () => false, appMax: () => PHONE_FILE_MAX };

test('a video too big for the phone (123.1 MB) says so in two short sentences that name the full video, with no Save button promised', () => {
  const size = 123.1 * MB;
  assert.notEqual(cantSave(size, phone, true), '', 'the same check that hides the Save button');
  const line = lightCopyLine(size, saveLimit(size, phone, true), 'Save to phone');
  assert.equal(line, 'This is a lighter copy. The full video is too big for the phone (over 100 MB), so open it on your PC.');
});

test('an older app (25 MB) says to update it, or use the PC', () => {
  const old = { link: () => true, port: () => true, appMax: () => 25 * MB };
  assert.equal(lightCopyLine(60 * MB, saveLimit(60 * MB, old, true), 'Save to phone'),
    'This is a lighter copy. The full video is too big for this app (over 25 MB), so update the Autark app or open it on your PC.');
});

test('a light copy of a video the phone can save points to the Save button by its own words', () => {
  const size = 60 * MB;
  assert.equal(saveLimit(size, phone, true), null);
  assert.equal(lightCopyLine(size, null, 'Save to phone'), 'This is a light version of the 60.0 MB video, so it plays smoothly here. For the full file, tap Save to phone.');
  assert.match(lightCopyLine(size, null, 'Download'), /tap Download\.$/, 'a browser says Download');
});

test('a normal clip that gets a light copy is never called too big (Vera #642: every video of 6 MB+ over 4 Mbit/s gets one, and they all play)', () => {
  for (const size of [10 * MB, 60 * MB]) {
    const line = lightCopyLine(size, saveLimit(size, phone, true), 'Save to phone');
    assert.doesNotMatch(line, /too big/);
    assert.match(line, /^This is a light version of the [\d.]+ MB video, so it plays smoothly here\./);
  }
});
