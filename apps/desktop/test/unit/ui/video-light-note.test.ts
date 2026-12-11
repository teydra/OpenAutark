// 3.1.236: a phone's Video tab that plays a light copy says why, and how to get the full file (video-versions.ts lightCopyLine,
// fed by media-save.ts cantSave). The limit's number lives in lib/files.ts only: the line never repeats it.
// Owns: these assertions only. Never: the DOM or RPC.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PHONE_FILE_MAX } from '../../../src/ui/lib/files.ts';
import { cantSave } from '../../../src/ui/workspace/media-save.ts';
import { lightCopyLine } from '../../../src/ui/workspace/video-versions.ts';

const MB = 1024 * 1024;
/** A phone app on the link, with no native port (the S9 test): its limit is PHONE_FILE_MAX. */
const phone = { link: () => true, port: () => false, appMax: () => PHONE_FILE_MAX };

test('a video too big for the phone link (123.1 MB, a tester on 0.3.53) says it is a light version and gives cantSave\'s own way out, with no Save button promised', () => {
  const size = 123.1 * MB;
  const no = cantSave(size, phone, true);
  assert.notEqual(no, '', 'the same check that hides the Save button');
  const line = lightCopyLine(size, no, 'Save to phone');
  assert.equal(line, `This is a light version of the 123.1 MB video, so it plays smoothly here. ${no}`);
  assert.match(line, /Open it on your PC/, 'the way out comes whole from media-save.ts');
  assert.ok(!line.includes('Save to phone'), 'no button that would fail');
});

test('a light copy of a video the phone can save points to the Save button by its own words', () => {
  const size = 60 * MB;
  assert.equal(cantSave(size, phone, true), '');
  assert.equal(lightCopyLine(size, '', 'Save to phone'), 'This is a light version of the 60.0 MB video, so it plays smoothly here. For the full file, tap Save to phone.');
  assert.match(lightCopyLine(size, '', 'Download'), /tap Download\.$/, 'a browser says Download');
});

test('a normal clip that gets a light copy is never called too big (Vera #642: every video of 6 MB+ over 4 Mbit/s gets one, and they all play)', () => {
  for (const size of [10 * MB, 60 * MB, 123.1 * MB]) {
    const line = lightCopyLine(size, cantSave(size, phone, true), 'Save to phone');
    assert.doesNotMatch(line, /too big to play/);
    assert.match(line, /^This is a light version of the [\d.]+ MB video, so it plays smoothly here\./);
  }
});

test('the line keeps no second copy of the limit: its only number past the size is the one cantSave writes', () => {
  const limit = String(Math.round(PHONE_FILE_MAX / MB));
  assert.ok(!lightCopyLine(123.1 * MB, '', 'Save to phone').includes(`${limit} MB`));
  const no = cantSave(123.1 * MB, phone, true);
  assert.equal(lightCopyLine(123.1 * MB, no, 'Save to phone').replace(no, '').includes(`${limit} MB`), false);
});
