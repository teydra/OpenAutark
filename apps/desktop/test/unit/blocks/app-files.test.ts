// Mini-app file hand-back policy (X03, shared/blocks/app-files.ts): which types a to-do app may
// hand back, how a type and a name are normalized, the refusal texts both sides show, the
// mini-app guide's wf.upload bullet (the short prompt keeps its budget) and the blocks.file RPC
// shape merged into Methods.
// Owns: these assertions only. Never: bytes, RPC or the file store.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ParamsOf, ResultOf } from '../../../src/shared/api/methods.ts';
import {
  APP_TYPE_REFUSAL, APP_UPLOAD_LIMITS, APP_UPLOAD_TYPES, appBlockRefusal, appFileRefusal, appUploadMime, appUploadName, sizeText,
} from '../../../src/shared/blocks/app-files.ts';
import { blockHelp, blockPrompt } from '../../../src/shared/blocks/prompt.ts';

const MB = 1024 * 1024;

test('appFileRefusal: empty, too large, a type or an extension that is not allowed', () => {
  assert.equal(appFileRefusal({ name: 'take.wav', mime: 'audio/wav', size: 3_244 }), undefined);
  assert.equal(appFileRefusal({ name: 'take.wav', mime: 'audio/wav', size: 0 }), 'The file is empty.');
  assert.equal(appFileRefusal({ name: 'take.wav', mime: 'audio/wav', size: 100 * MB + 1 }), 'Files from a mini-app can be at most 100 MB.');
  assert.equal(appFileRefusal({ name: 'take.wav', mime: 'audio/wav', size: 100 * MB }), undefined, 'exactly the limit is fine');
  for (const file of [
    { name: 'logo.svg', mime: 'image/svg+xml' }, { name: 'page.html', mime: 'text/html' }, { name: 'blob.bin', mime: 'application/octet-stream' },
    { name: 'take.zip', mime: 'application/zip' }, { name: 'evil.bat', mime: 'text/plain' }, { name: 'take', mime: 'audio/wav' },
    { name: 'take.mp3', mime: 'audio/wav' },
  ]) {
    assert.equal(appFileRefusal({ ...file, size: 10 }), APP_TYPE_REFUSAL, file.name);
  }
  assert.equal(APP_TYPE_REFUSAL, 'Mini-apps can hand back audio, video, images, PDFs and text files.');
  // The store sniffs every WebM as video/webm and many MP4 as video/mp4: the audio twin's extensions still count.
  assert.equal(appFileRefusal({ name: 'take.weba', mime: 'video/webm', size: 10 }), undefined);
  assert.equal(appFileRefusal({ name: 'take.m4a', mime: 'video/mp4', size: 10 }), undefined);
  assert.equal(appFileRefusal({ name: 'take.mov', mime: 'audio/mp4', size: 10 }), APP_TYPE_REFUSAL, 'only the twin of the same container');
  const small = { fileBytes: 1024, blockBytes: 4096, filesPerBlock: 2 };
  assert.equal(appFileRefusal({ name: 'take.wav', mime: 'audio/wav', size: 2048 }, small), 'Files from a mini-app can be at most 1 KB.');
});

test('appBlockRefusal: ten files and 300 MB per block', () => {
  assert.equal(appBlockRefusal({ count: 9, bytes: 0 }, 1), undefined);
  assert.equal(appBlockRefusal({ count: 10, bytes: 0 }, 1), 'This mini-app already stored 10 files.');
  assert.equal(appBlockRefusal({ count: 2, bytes: 250 * MB }, 50 * MB), undefined);
  assert.equal(appBlockRefusal({ count: 2, bytes: 250 * MB }, 50 * MB + 1), 'This mini-app already stored 300 MB.');
  assert.deepEqual(APP_UPLOAD_LIMITS, { fileBytes: 100 * MB, blockBytes: 300 * MB, filesPerBlock: 10 });
  assert.equal(sizeText(100 * MB), '100 MB');
  assert.equal(sizeText(1.5 * MB), '1.5 MB');
  assert.equal(sizeText(2048), '2 KB');
});
