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

test('a video too big for the phone link (123.1 MB, Sara 0.3.53) says why it is a light version and sends the person to the PC, with no Save button promised', () => {
  const size = 123.1 * MB;
  const canSave = cantSave(size, phone, true) === '';
  assert.equal(canSave, false, 'the same check that hides the Save button');
  const line = lightCopyLine(size, canSave, 'Save to phone');
  assert.equal(line, 'This video is 123.1 MB – too big to play whole here, so this is a light version. For the full file, open it on your PC.');
  assert.ok(!line.includes('Save to phone'), 'no button that would fail');
});

test('a light copy of a video the phone can save points to the Save button by its own words', () => {
  const size = 60 * MB;
  const canSave = cantSave(size, phone, true) === '';
  assert.equal(canSave, true);
  assert.equal(lightCopyLine(size, canSave, 'Save to phone'), 'This video is 60.0 MB – too big to play whole here, so this is a light version. For the full file, tap Save to phone.');
  assert.match(lightCopyLine(size, canSave, 'Download'), /tap Download\.$/, 'a browser says Download');
});

test('the line holds no second copy of the limit', () => {
  const limit = String(Math.round(PHONE_FILE_MAX / MB));
  for (const canSave of [true, false]) assert.ok(!lightCopyLine(123.1 * MB, canSave, 'Save to phone').includes(`${limit} MB`));
});
