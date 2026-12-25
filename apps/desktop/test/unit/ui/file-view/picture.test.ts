// The tests compare the sampled pixels, not just file names, canvas sizes or compression tags.
// Owns: made scans, faxes, tile grids, decoder limits and previews. Never: reads a real photo.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deflateSync } from 'node:zlib';
import { fit, type Bytes } from '../../../../src/ui/workspace/file-view/picture/bounds.ts';
import { layout, orient } from '../../../../src/ui/workspace/file-view/picture/geometry.ts';
import { codec, photo } from '../../../../src/ui/workspace/file-view/picture/heif.ts';
import { jpeg } from '../../../../src/ui/workspace/file-view/picture/jpeg.ts';
import { pagesOf } from '../../../../src/ui/workspace/file-view/picture/parse.ts';
import { pixels } from '../../../../src/ui/workspace/file-view/picture/pixels.ts';
import { exifPreview, scans } from '../../../../src/ui/workspace/file-view/picture/tiff.ts';
import { video } from '../../../../src/ui/workspace/file-view/picture/video.ts';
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

test('the tiles of a scaled photo meet on whole pixels and end with the picture, however it is turned: no line between them, none at the edge', async (t) => {
  t.after(() => { for (const name of ['VideoDecoder', 'EncodedVideoChunk', 'document']) Reflect.deleteProperty(globalThis, name); });
  Object.assign(globalThis, {
    // A canvas between frame and picture: it knows whose frame it holds once all of it was drawn and a pixel was read (Android draws only then).
    document: { createElement: () => {
      let drawn = -1;
      const canvas: { width: number; height: number; timestamp: number; getContext(): object } = {
        width: 0, height: 0, timestamp: -1,
        getContext: () => ({
          canvas, getImageData() { canvas.timestamp = drawn; }, getTransform: () => ({ transformPoint: (point: object) => point }),
          drawImage(frame: { timestamp: number }, ...place: number[]) { canvas.timestamp = -1; drawn = String(place) === '0,0,512,512' ? frame.timestamp : -1; },
        }),
      };
      return canvas;
    } },
    EncodedVideoChunk: class { timestamp: number; constructor(of: { timestamp: number }) { this.timestamp = of.timestamp; } },
    VideoDecoder: class {
      static async isConfigSupported(): Promise<{ supported: boolean }> { return { supported: true }; }
      state = 'configured';
      to: { output(frame: object): void };
      constructor(to: { output(frame: object): void }) { this.to = to; }
      configure() {}
      decode({ timestamp }: { timestamp: number }) { this.to.output({ timestamp, displayWidth: 512, displayHeight: 512, close() {} }); }
      async flush() {}
      close() { this.state = 'closed'; }
    },
  });
  const description = bytes(1, ...new Array<number>(22).fill(0));
  const stored = { width: 4032, height: 3024 };
  const tiles = Array.from({ length: 48 }, () => ({ width: 512, height: 512, description, data: bytes(0) }));
  for (let turn = 1; turn <= 8; turn++) {
    const display = orient(layout(stored), turn);
    const canvas = fit(display);
    const [across, down] = [canvas.width / display.width, canvas.height / display.height];
    const [a, b, c, d, e, f] = display.matrix.map((n, i) => n * (i % 2 ? down : across));
    const transformPoint = ({ x, y }: { x: number; y: number }) => ({ x: a * x + c * y + e, y: b * x + d * y + f });
    let covered = 0;
    const between: number[] = [], filling: number[][] = []; // told after the photo is done: what goes wrong while a tile is drawn, video() takes for the device's fault
    const context = {
      canvas, getImageData() {}, getTransform: () => ({ a, b, c, d, e, f, transformPoint }),
      drawImage(frame: { timestamp: number; displayWidth?: number; width?: number; height?: number }, left: number, top: number, wide: number, high: number, x: number, y: number, width: number, height: number) {
        const from = transformPoint({ x, y }), to = transformPoint({ x: x + width, y: y + height });
        // The last column holds 448 pixels of the photo, the last row 464; what comes after them is filling.
        const own = [0, 0, frame.timestamp % 8 < 7 ? 512 : 448, frame.timestamp < 40 ? 512 : 464];
        if ([left, top, wide, high].some((n, i) => n !== own[i])) filling.push([frame.timestamp, left, top, wide, high]);
        // Safari draws all of a frame, whatever part is asked for: a part has to come from a canvas, and one that holds nothing else.
        if (wide < 512 || high < 512 ? frame.width !== wide || frame.height !== high : !frame.displayWidth) filling.push([frame.timestamp]);
        const past = (one: number, other: number, size: number) => Math.min(one, other) < -1e-6 || Math.max(one, other) > size + 1e-6;
        if (past(from.x, to.x, canvas.width) || past(from.y, to.y, canvas.height)) filling.push([frame.timestamp, from.x, from.y, to.x, to.y]);
        between.push(...[from.x, from.y, to.x, to.y].filter((edge) => Math.abs(edge - Math.round(edge)) > 1e-6));
        const inside = (one: number, other: number, size: number) => Math.min(size, Math.max(one, other)) - Math.max(0, Math.min(one, other));
        covered += Math.round(inside(from.x, to.x, canvas.width)) * Math.round(inside(from.y, to.y, canvas.height));
      },
    };
    await video({ ...stored, display, columns: 8, tiles }, context as unknown as CanvasRenderingContext2D, signal);
    assert.deepEqual(between, [], `turn ${turn}: edges inside a pixel`);
    assert.deepEqual(filling, [], `turn ${turn}: filling drawn into the photo`);
    assert.equal(covered, canvas.width * canvas.height, `turn ${turn}`);
  }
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
