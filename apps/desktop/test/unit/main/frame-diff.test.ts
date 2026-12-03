// 0.3.29 (task_ks3th4t1): the comparison of two pictures of a watched side tab (src/main/side-driver/frame-diff.ts) on plain
// synthetic pixels: the smallest rectangle that holds every change (one pixel, far corners, first / last row and column, a
// picture that is not 4-byte aligned in its buffer), nothing when identical, nothing to compare when the sizes or buffers differ;
// the rectangle cut outward onto the 16 px grid and kept inside the picture; `patchOf` choosing between same / whole / patch
// (the half-of-the-picture and 60 %-of-the-characters limits to the character, a codec that throws or answers nothing);
// the Electron adapter `nativeFrames` on a fake nativeImage (a JPEG it cannot read, a bitmap of the wrong size, the crop).
// Owns: these assertions only. Never: Electron, a real JPEG or a timer – the pictures are made up.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  PATCH_GRID, PATCH_MAX_AREA, PATCH_MAX_SHARE, PATCH_QUALITY, aligned, changedRect, nativeFrames, patchOf,
  type DecodedFrame, type NativeImageApi, type Rect,
} from '../../../src/main/side-driver/frame-diff.ts';

/** A made-up picture: every pixel `fill`, `jpeg` answers a text that names the rectangle and quality it was asked for. */
function picture(width: number, height: number, fill = 0, jpeg?: DecodedFrame['jpeg']): DecodedFrame {
  const pixels = new Uint8Array(width * height * 4);
  if (fill) for (let i = 0; i < pixels.length; i++) pixels[i] = fill;
  return { width, height, pixels, jpeg: jpeg ?? ((rect, quality) => `rect:${rect.x},${rect.y},${rect.width},${rect.height}@${quality}`) };
}
/** Sets pixel (x, y) to a colour; returns the picture. */
function paint(frame: DecodedFrame, x: number, y: number, value = 255): DecodedFrame {
  frame.pixels[(y * frame.width + x) * 4 + 1] = value;
  return frame;
}
/** Fills a rectangle of pixels. */
function fillRect(frame: DecodedFrame, rect: Rect, value = 200): DecodedFrame {
  for (let y = rect.y; y < rect.y + rect.height; y++) for (let x = rect.x; x < rect.x + rect.width; x++) paint(frame, x, y, value);
  return frame;
}

test('changedRect: pictures that are pixel for pixel the same have no rectangle (null), even when they are different buffers', () => {
  assert.equal(changedRect(picture(40, 30, 7), picture(40, 30, 7)), null);
  assert.equal(changedRect(picture(1, 1), picture(1, 1)), null);
});

test('changedRect: different sizes or buffers that do not fit the size have nothing to compare (undefined), never a guess', () => {
  assert.equal(changedRect(picture(40, 30), picture(41, 30)), undefined, 'another width');
  assert.equal(changedRect(picture(40, 30), picture(40, 31)), undefined, 'another height');
  assert.equal(changedRect(picture(30, 40), picture(40, 30)), undefined, 'same pixel count, turned');
  const short = { width: 40, height: 30, pixels: new Uint8Array(40 * 30 * 4 - 4) };
  assert.equal(changedRect(short, short), undefined, 'a buffer shorter than the picture');
  assert.equal(changedRect(picture(40, 30), { width: 40, height: 30, pixels: new Uint8Array(40 * 30 * 4 + 8) }), undefined, 'buffers of different lengths');
});

test('changedRect: one changed pixel is a 1 x 1 rectangle exactly there – in every corner and in the middle', () => {
  for (const [x, y] of [[0, 0], [39, 0], [0, 29], [39, 29], [17, 11]] as const) {
    const next = paint(picture(40, 30), x, y);
    assert.deepEqual(changedRect(picture(40, 30), next), { x, y, width: 1, height: 1 }, `${x},${y}`);
  }
});

test('changedRect: the rectangle is the smallest one holding every change – far corners, one row, one column, a whole picture', () => {
  const corners = paint(paint(picture(40, 30), 3, 25), 36, 4);
  assert.deepEqual(changedRect(picture(40, 30), corners), { x: 3, y: 4, width: 34, height: 22 }, 'two pixels far apart on both axes');
  const row = fillRect(picture(40, 30), { x: 0, y: 12, width: 40, height: 1 });
  assert.deepEqual(changedRect(picture(40, 30), row), { x: 0, y: 12, width: 40, height: 1 }, 'one whole row');
  const column = fillRect(picture(40, 30), { x: 39, y: 0, width: 1, height: 30 });
  assert.deepEqual(changedRect(picture(40, 30), column), { x: 39, y: 0, width: 1, height: 30 }, 'the last column');
  const first = fillRect(picture(40, 30), { x: 0, y: 0, width: 1, height: 30 });
  assert.deepEqual(changedRect(picture(40, 30), first), { x: 0, y: 0, width: 1, height: 30 }, 'the first column');
  const all = picture(40, 30, 9);
  assert.deepEqual(changedRect(picture(40, 30), all), { x: 0, y: 0, width: 40, height: 30 });
  // a change in the left of one row and in the right of another: the columns of the two rows are joined
  const staggered = paint(paint(picture(40, 30), 5, 10), 30, 20);
  assert.deepEqual(changedRect(picture(40, 30), staggered), { x: 5, y: 10, width: 26, height: 11 });
});

test('changedRect: a change in only one colour channel or in the alpha byte still counts', () => {
  for (const channel of [0, 1, 2, 3]) {
    const next = picture(8, 8);
    next.pixels[(3 * 8 + 5) * 4 + channel] = 1;
    assert.deepEqual(changedRect(picture(8, 8), next), { x: 5, y: 3, width: 1, height: 1 }, `channel ${channel}`);
  }
});

test('changedRect: pixels that start at an odd offset of their buffer (not 4-byte aligned) are compared just the same', () => {
  const width = 6, height = 5, bytes = width * height * 4;
  const wrap = (view: (buffer: ArrayBuffer) => Uint8Array) => view(new ArrayBuffer(bytes + 8));
  const prev = wrap((buffer) => new Uint8Array(buffer, 1, bytes));
  const next = wrap((buffer) => new Uint8Array(buffer, 3, bytes));
  next[(2 * width + 4) * 4] = 99;
  assert.deepEqual(changedRect({ width, height, pixels: prev }, { width, height, pixels: next }), { x: 4, y: 2, width: 1, height: 1 });
  assert.equal(changedRect({ width, height, pixels: prev }, { width, height, pixels: new Uint8Array(bytes).fill(0) }), null, 'an aligned one against an odd one');
});

test('aligned: the rectangle grows outward onto the 16 px grid and stays inside the picture', () => {
  assert.equal(PATCH_GRID, 16);
  assert.deepEqual(aligned({ x: 17, y: 33, width: 1, height: 1 }, 100, 100), { x: 16, y: 32, width: 16, height: 16 }, 'a pixel inside a block is that block');
  assert.deepEqual(aligned({ x: 16, y: 16, width: 16, height: 16 }, 100, 100), { x: 16, y: 16, width: 16, height: 16 }, 'a rectangle already on the grid stays');
  assert.deepEqual(aligned({ x: 15, y: 15, width: 2, height: 2 }, 100, 100), { x: 0, y: 0, width: 32, height: 32 }, 'across the corner of four blocks');
  assert.deepEqual(aligned({ x: 90, y: 90, width: 10, height: 10 }, 100, 100), { x: 80, y: 80, width: 20, height: 20 }, 'the last block is cut at the picture edge');
  assert.deepEqual(aligned({ x: 0, y: 0, width: 100, height: 100 }, 100, 100), { x: 0, y: 0, width: 100, height: 100 });
  assert.deepEqual(aligned({ x: 5, y: 5, width: 3, height: 3 }, 10, 10), { x: 0, y: 0, width: 10, height: 10 }, 'a picture smaller than one block');
  assert.deepEqual(aligned({ x: 10, y: 10, width: 10, height: 10 }, 100, 100, 8), { x: 8, y: 8, width: 16, height: 16 }, 'another grid');
});

test('patchOf: identical pictures are "same", pictures that cannot be compared are "whole"', () => {
  assert.deepEqual(patchOf(picture(64, 64), picture(64, 64), 1000), { kind: 'same' });
  assert.deepEqual(patchOf(picture(64, 64), picture(64, 48), 1000), { kind: 'whole' }, 'a new height');
  assert.deepEqual(patchOf(picture(64, 64), picture(32, 64), 1000), { kind: 'whole' }, 'a new width');
});

test('patchOf: a small change is a patch on the grid, cut with the patch quality from the new picture', () => {
  const next = paint(picture(160, 160), 70, 100);
  const found = patchOf(picture(160, 160), next, 1000);
  assert.equal(PATCH_QUALITY, 60);
  assert.deepEqual(found, { kind: 'patch', patch: { x: 64, y: 96, width: 16, height: 16, data: 'rect:64,96,16,16@60' } });
});

test('patchOf: a rectangle of more than half the picture goes whole, one of exactly half is still a patch', () => {
  assert.equal(PATCH_MAX_AREA, 0.5);
  const half = fillRect(picture(64, 64), { x: 0, y: 0, width: 64, height: 32 });
  assert.equal(patchOf(picture(64, 64), half, 1000).kind, 'patch', 'exactly half of the area');
  const more = fillRect(picture(64, 64), { x: 0, y: 0, width: 64, height: 33 }); // 33 rows align to 48
  assert.deepEqual(patchOf(picture(64, 64), more, 1000), { kind: 'whole' });
  const small = picture(8, 8);
  assert.deepEqual(patchOf(picture(8, 8), paint(small, 1, 1), 1000), { kind: 'whole' }, 'a one-pixel change of a picture smaller than a block aligns to all of it');
});

test('patchOf: the patch must be under 60 % of the whole picture\'s characters – at the limit it goes, over it the whole picture goes', () => {
  assert.equal(PATCH_MAX_SHARE, 0.6);
  const next = paint(picture(160, 160), 3, 3);
  const characters = 'rect:0,0,16,16@60'.length;
  assert.equal(patchOf(picture(160, 160), next, characters / 0.6 + 0.001).kind, 'patch', 'just under the share');
  assert.equal(patchOf(picture(160, 160), next, Math.floor((characters - 1) / 0.6)).kind, 'whole', 'a patch longer than the share');
  assert.equal(patchOf(picture(160, 160), next, 0).kind, 'whole', 'a whole picture of no characters is nothing to be smaller than');
});

test('patchOf: a codec that throws or gives no data makes the whole picture go, it never throws', () => {
  const next = (jpeg: DecodedFrame['jpeg']) => paint(picture(160, 160, 0, jpeg), 3, 3);
  assert.deepEqual(patchOf(picture(160, 160), next(() => { throw new Error('encoder gone'); }), 1000), { kind: 'whole' });
  assert.deepEqual(patchOf(picture(160, 160), next(() => ''), 1000), { kind: 'whole' });
});

test('patchOf: the rectangle is cut from the new picture, not the old one', () => {
  const prev = picture(160, 160, 0, () => 'from-prev');
  const nextPicture = paint(picture(160, 160, 0, () => 'from-next'), 3, 3);
  assert.deepEqual(patchOf(prev, nextPicture, 1000), { kind: 'patch', patch: { x: 0, y: 0, width: 16, height: 16, data: 'from-next' } });
});

// ------------------------------------------------------------------ nativeFrames

/** A fake nativeImage: a size, a bitmap of that size (or another), and a crop that records what it was asked. */
function fakeApi(options: { width?: number; height?: number; bitmapBytes?: number; throwsOn?: 'create' | 'size' | 'bitmap' | 'crop' | 'encode' } = {}) {
  const { width = 20, height = 10, throwsOn } = options;
  const log: { created: Buffer[]; crops: Rect[]; qualities: number[] } = { created: [], crops: [], qualities: [] };
  const api: NativeImageApi = {
    createFromBuffer(buffer) {
      if (throwsOn === 'create') throw new Error('not an image');
      log.created.push(buffer);
      return {
        getSize: () => { if (throwsOn === 'size') throw new Error('size'); return { width, height }; },
        toBitmap: () => { if (throwsOn === 'bitmap') throw new Error('bitmap'); return new Uint8Array(options.bitmapBytes ?? width * height * 4); },
        crop: (rect) => {
          if (throwsOn === 'crop') throw new Error('crop');
          log.crops.push(rect);
          return { toJPEG: (quality) => { if (throwsOn === 'encode') throw new Error('encode'); log.qualities.push(quality); return Buffer.from(`jpeg ${rect.x},${rect.y}`); } };
        },
      };
    },
  };
  return { api, log };
}

test('nativeFrames: a JPEG becomes pixels, its size and a function that cuts a rectangle out as base64', () => {
  const { api, log } = fakeApi({ width: 20, height: 10 });
  const frame = nativeFrames(api).decode(Buffer.from('some jpeg').toString('base64'));
  assert.ok(frame);
  assert.deepEqual([frame.width, frame.height, frame.pixels.length], [20, 10, 800]);
  assert.equal(log.created[0]!.toString(), 'some jpeg', 'the base64 was decoded to the picture\'s bytes');
  assert.equal(frame.jpeg({ x: 4, y: 2, width: 8, height: 6 }, 60), Buffer.from('jpeg 4,2').toString('base64'));
  assert.deepEqual(log.crops, [{ x: 4, y: 2, width: 8, height: 6 }]);
  assert.deepEqual(log.qualities, [60]);
});

test('nativeFrames: a picture it cannot read (an exception, a size of 0, a bitmap of the wrong length) is undefined, never an exception', () => {
  for (const throwsOn of ['create', 'size', 'bitmap'] as const) assert.equal(nativeFrames(fakeApi({ throwsOn }).api).decode('AAAA'), undefined, throwsOn);
  assert.equal(nativeFrames(fakeApi({ width: 0 }).api).decode('AAAA'), undefined, 'width 0');
  assert.equal(nativeFrames(fakeApi({ height: 0 }).api).decode('AAAA'), undefined, 'height 0');
  assert.equal(nativeFrames(fakeApi({ width: Number.NaN }).api).decode('AAAA'), undefined, 'a size that is no number');
  assert.equal(nativeFrames(fakeApi({ width: 20, height: 10, bitmapBytes: 799 }).api).decode('AAAA'), undefined, 'a bitmap that is not width x height x 4');
});

test('nativeFrames: a crop or an encoder that throws surfaces in `jpeg` – patchOf answers whole for it', () => {
  for (const throwsOn of ['crop', 'encode'] as const) {
    const frame = nativeFrames(fakeApi({ width: 64, height: 64, throwsOn }).api).decode('AAAA')!;
    assert.throws(() => frame.jpeg({ x: 0, y: 0, width: 16, height: 16 }, 60), new RegExp(`^Error: ${throwsOn}$`));
    const next = paint({ ...frame, pixels: new Uint8Array(64 * 64 * 4) }, 5, 5);
    assert.deepEqual(patchOf({ ...frame, pixels: new Uint8Array(64 * 64 * 4) }, next, 1000), { kind: 'whole' }, throwsOn);
  }
});
