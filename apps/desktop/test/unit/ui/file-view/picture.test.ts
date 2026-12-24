// The tests compare the sampled pixels, not just file names, canvas sizes or compression tags.
// Owns: made scans, faxes, tile grids, decoder limits and previews. Never: reads a real photo.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deflateSync } from 'node:zlib';
import { fit, type Bytes } from '../../../../src/ui/workspace/file-view/picture/bounds.ts';
import { codec, photo } from '../../../../src/ui/workspace/file-view/picture/heif.ts';
import { jpeg } from '../../../../src/ui/workspace/file-view/picture/jpeg.ts';
import { pagesOf } from '../../../../src/ui/workspace/file-view/picture/parse.ts';
import { pixels } from '../../../../src/ui/workspace/file-view/picture/pixels.ts';
import { exifPreview, scans } from '../../../../src/ui/workspace/file-view/picture/tiff.ts';
import { files, heif, thumbnail, tiff, type Sheet } from './picture-files.ts';

const examples = files();
const signal = new AbortController().signal;
const bytes = (...n: number[]) => new Uint8Array(n);
async function read(tags: Sheet['tags'], blocks: Bytes[], little = true) {
  const [page] = scans(tiff([{ tags: { 256: 2, 257: 1, 258: 8, 262: 1, ...tags }, blocks }], little));
  return [...await pixels(page, page, signal)];
}
const grey = (...values: number[]) => values.flatMap((v) => [v, v, v, 255]);

test('multiple pages, separately sampled, with damaged and JPEG examples', async () => {
  const pages = scans(examples[0].bytes);
  assert.equal(pages.length, 2);
  assert.deepEqual([...await pixels(pages[0], { width: 1, height: 1 }, signal)], [188, 80, 78, 255]);
  assert.deepEqual([...await pixels(pages[1], { width: 1, height: 1 }, signal)], [41, 58, 95, 255]);
  assert.throws(() => scans(examples[2].bytes), /damaged/);
  const [rotated] = scans(examples[3].bytes);
  assert.equal(rotated.orientation, 6);
  assert.equal(jpeg(rotated.blocks[0]).width, 96);
});

test('the bytes choose the reader: a JPEG or PNG called .heic or .tif is a picture the page draws', () => {
  const open = (data: Bytes, name: string) => pagesOf(data, { name, mime: 'image/heic', blob: new Blob([data]) });
  assert.equal(open(thumbnail(), 'photo.heic'), null);
  assert.equal(open(bytes(0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10), 'scan.tif'), null);
  const [heic] = open(examples[1].bytes, 'photo.tif')!;
  assert('full' in heic && heic.full);
  const both = open(examples[0].bytes, 'scan.heic')!;
  assert.equal(both.length, 2);
  assert('scan' in both[0]);
});

test('planar colour tiles and separate strips', async () => {
  const rgb = { 258: [8, 8, 8], 262: 2, 277: 3, 284: 2, 322: 1, 323: 1 };
  assert.deepEqual(await read(rgb, [1, 2, 3, 4, 5, 6].map((n) => bytes(n))), [1, 3, 5, 255, 2, 4, 6, 255]);
  assert.deepEqual(await read({ 257: 2, 278: 1 }, [bytes(1, 2), bytes(3, 4)]), grey(1, 2, 3, 4));
});

test('4-bit palette, CMYK, reversed fill order and both 16-bit byte orders', async () => {
  const palette = Array.from({ length: 48 }, (_, i) => i === 1 || i === 18 ? 65535 : 0);
  assert.deepEqual(await read({ 258: 4, 262: 3, 320: palette }, [bytes(18)]), [255, 0, 0, 255, 0, 255, 0, 255]);
  assert.deepEqual(await read({ 262: 5, 277: 4 }, [bytes(0, 255, 255, 0, 0, 0, 0, 255)]), [255, 0, 0, 255, 0, 0, 0, 255]);
  assert.deepEqual(await read({ 258: 1, 266: 2 }, [bytes(1)]), grey(255, 0));
  for (const le of [true, false]) {
    const data = le ? bytes(255, 0, 0, 255) : bytes(0, 255, 255, 0);
    assert.deepEqual(await read({ 258: 16, 317: 2 }, [data], le), grey(1, 255));
  }
});

test('PackBits and Deflate, horizontal predictor resets at row boundary', async () => {
  const tags = { 257: 2, 317: 2 };
  assert.deepEqual(await read({ ...tags, 259: 32773 }, [bytes(255, 3, 1, 7, 9)]), grey(3, 6, 7, 16));
  const compressed = new Uint8Array(deflateSync(bytes(3, 3, 7, 9)));
  assert.deepEqual(await read({ ...tags, 259: 8 }, [compressed]), grey(3, 6, 7, 16));
});

function binary(bits: string) {
  return new Uint8Array((bits + '0000000').match(/.{8}/g)!.map((s) => parseInt(s, 2)));
}

test('LZW handles a code for the entry being made and the early width change', async () => {
  const code = (n: number, width = 9) => n.toString(2).padStart(width, '0');
  assert.deepEqual(await read({ 256: 3, 259: 5 }, [binary(code(256) + code(12) + code(258))]), grey(12, 12, 12));
  const packed = binary(code(256) + code(5).repeat(254) + code(8, 10));
  assert.deepEqual((await read({ 256: 255, 259: 5 }, [packed])).slice(-8), grey(5, 8));
});

test('Group 3 mixed and Group 4 fax: four white, four black, then the same transitions', async () => {
  const tags = { 256: 8, 257: 2, 258: 1, 262: 0 };
  const expected = grey(...Array(2).fill([255, 255, 255, 255, 0, 0, 0, 0]).flat());
  const runs = '1011011', eol = '000000000001';
  assert.deepEqual(await read({ ...tags, 259: 3, 292: 1 }, [binary(eol + '1' + runs + eol + '011')]), expected);
  assert.deepEqual(await read({ ...tags, 259: 4 }, [binary('001' + runs + '11')]), expected);
  await assert.rejects(read({ ...tags, 259: 4 }, [bytes(0)]), /damaged/);
});

test('grid in idat, crop, anti-clockwise turn, flip and independent JPEG preview', () => {
  const { full, small } = photo(examples[1].bytes);
  assert.equal(full?.tiles.length, 2);
  assert.equal(full?.columns, 2);
  assert.deepEqual(JSON.parse(JSON.stringify(full?.display)), { width: 20, height: 56, matrix: [0, -1, -1, 0, 22, 58] });
  assert.equal(codec(full!.tiles[0].description), 'hvc1.1.6.L93.b0');
  assert.equal(small?.still?.size, thumbnail().length);
  assert.throws(() => photo(heif(true)), /protected/);
  assert.throws(() => photo(heif().subarray(0, 90)), /damaged/);
});

test('Exif second directory contains an independent JPEG', () => {
  const block = thumbnail();
  const data = tiff([{ tags: {}, blocks: [] }, { tags: { 513: 92, 514: block.length }, blocks: [block] }]);
  assert.deepEqual(exifPreview(data), block);
});

test('large page sampled down; absurd size and truncated strip rejected', async () => {
  const [large] = scans(tiff([{ tags: { 256: 10000, 257: 14000, 259: 4 }, blocks: [binary('1'.repeat(14000))] }]));
  const target = fit(large);
  assert.ok(target.width * target.height <= 4_000_000);
  assert.deepEqual([...await pixels(large, { width: 1, height: 1 }, signal)], grey(255));
  await assert.rejects(read({ 256: 100000 }, [bytes(1)]), /large/);
  await assert.rejects(read({}, [bytes(1)]), /damaged/);
});
