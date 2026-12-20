// 6A1 (Clara #53 "open the two videos directly on the phone, I can't find them"): phone.push_media puts a playable file
// where the phone's gallery lists it, under a free name, and never replaces anything on the phone.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mediaFolder, mediaName, pushMedia } from '../../../src/runtime/phone/media.ts';
import type { PhoneFileArgs } from '../../../src/runtime/phone/files.ts';

test('a video, photo or song finds its gallery folder; other files do not', () => {
  assert.equal(mediaFolder('C:\\w\\clip.MP4'), 'Movies');
  assert.equal(mediaFolder('/w/shot.jpeg'), 'Pictures');
  assert.equal(mediaFolder('/w/take.m4a'), 'Music');
  assert.equal(mediaFolder('/w/report.pdf'), undefined);
  assert.equal(mediaName('/w/Demo: Teil 1?.mp4'), 'Demo Teil 1.mp4');
  assert.equal(mediaName('/w/clip.mp4', 3), 'clip-3.mp4');
});

test('a taken name gets -2 on the phone; the copy goes through phone.files push', async () => {
  const asked: PhoneFileArgs[] = [];
  const done = await pushMedia('/w/clip.mp4', async (args) => {
    asked.push(args);
    if (asked.length === 1) throw new Error('A file already exists there. Choose a new name.');
    return { bytes: 10 };
  });
  assert.deepEqual(asked.map((a) => [a.action, a.path, a.local]), [['push', 'Movies/clip.mp4', '/w/clip.mp4'], ['push', 'Movies/clip-2.mp4', '/w/clip.mp4']]);
  assert.equal(done.path, 'Movies/clip-2.mp4');
});

test('another failure stops at once, and a document is refused before anything is sent', async () => {
  let calls = 0;
  await assert.rejects(pushMedia('/w/clip.mp4', async () => { calls++; throw new Error('Files are off.'); }), /Files are off/);
  assert.equal(calls, 1);
  await assert.rejects(pushMedia('/w/report.pdf', async () => { calls++; return {}; }), /phone\.files push/);
  assert.equal(calls, 1);
});
