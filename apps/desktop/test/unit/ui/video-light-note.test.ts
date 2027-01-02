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
