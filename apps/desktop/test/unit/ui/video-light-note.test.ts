// 3.1.236: a phone's Video tab that plays a light copy says why, and how to get the full file (video-versions.ts lightCopyLine,
// fed by media-save.ts saveLimit). The limit's number lives in lib/files.ts only: the line never repeats it.
// Owns: these assertions only. Never: the DOM or RPC.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cantSave, saveLimit } from '../../../src/ui/workspace/media-save.ts';
import { lightCopyLine } from '../../../src/ui/workspace/video-versions.ts';

const MB = 1024 * 1024;
/** A phone app on the link that takes up to `max` bytes in one save. */
const app = (max: number) => ({ link: () => true, port: () => true, appMax: () => max });
/** Today's Android app (PhoneDownloads.LIMIT). */
const phone = app(4 * 1024 * MB);

test('a video over 100 MB is saved whole: by today\'s app, and by a page on the link without an app', () => {
  for (const size of [123.1 * MB, 3 * 1024 * MB]) {
    for (const page of [phone, { ...phone, port: () => false, appMax: () => 25 * MB }]) {
      assert.deepEqual([saveLimit(size, page, true), cantSave(size, page, true)], [null, '']);
    }
  }
});

test('an older app (25 MB, 100 MB) says to update it, or use the PC, in two short sentences that name the full video', () => {
  for (const max of [25, 100]) {
    const old = app(max * MB);
    assert.notEqual(cantSave(123.1 * MB, old, true), '', 'the same check that hides the Save button');
    assert.equal(lightCopyLine(123.1 * MB, saveLimit(123.1 * MB, old, true), 'Save to phone'),
      `This is a light copy. The full video is too big for this app (over ${max} MB), so update the Autark app or open it on your PC.`);
  }
});

test('a file over what today\'s Android app takes (4 GB) never says to update it: no newer app takes it either', () => {
  const size = 5 * 1024 * MB;
  for (const page of [phone, app(100 * MB)]) {
    assert.equal(saveLimit(size, page, true)?.update, false);
    assert.match(cantSave(size, page, true), / Open it on your PC, or ask for a smaller copy\.$/);
    assert.match(lightCopyLine(size, saveLimit(size, page, true), 'Save to phone'), /, so open it on your PC\.$/);
  }
  assert.equal(saveLimit(4 * 1024 * MB, app(100 * MB), true)?.update, true, 'up to that an update helps');
});

test('an app no update helps (the iPhone\'s, 25 MB) names the PC only', () => {
  assert.equal(lightCopyLine(60 * MB, saveLimit(60 * MB, app(25 * MB), false), 'Save to phone'),
    'This is a light copy. The full video is too big for the phone (over 25 MB), so open it on your PC.');
});

test('a light copy of a video the phone can save points to the Save button by its own words', () => {
  const size = 60 * MB;
  assert.equal(saveLimit(size, phone, true), null);
  assert.equal(lightCopyLine(size, null, 'Save to phone'), 'This is a light copy of the 60.0 MB video, so it plays smoothly here. For the full video, tap Save to phone.');
  assert.match(lightCopyLine(size, null, 'Download'), /tap Download\.$/, 'a browser says Download');
});

test('a normal clip that gets a light copy is never called too big (Vera #642: every video of 6 MB+ over 4 Mbit/s gets one, and they all play)', () => {
  for (const size of [10 * MB, 60 * MB]) {
    const line = lightCopyLine(size, saveLimit(size, phone, true), 'Save to phone');
    assert.doesNotMatch(line, /too big/);
    assert.match(line, /^This is a light copy of the [\d.]+ MB video, so it plays smoothly here\./);
  }
});
