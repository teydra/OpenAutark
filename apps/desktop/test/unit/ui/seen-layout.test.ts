// Several videos in one picture (ui/chat/call/seen-layout.ts, 22.12.2026): the arrangement follows the formats, nothing is
// stretched, cut or covered, a screen gets more room than a face, and the picture stays within what a vision model takes.
// Owns: these assertions only. Never: a canvas or a stream.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SEEN_GAP, SEEN_LABEL, SEEN_SIDE, seenLayout, voiceSize, type SeenBox, type SeenTile } from '../../../src/ui/chat/call/seen-layout.ts';

const screen = (width = 1280, height = 720): SeenTile => ({ width, height, kind: 'screen' });
const camera = (width = 640, height = 360): SeenTile => ({ width, height, kind: 'camera' });
const area = (box: SeenBox) => box.width * box.height;
const right = (box: SeenBox) => box.x + box.width;
const bottom = (box: SeenBox) => box.y + box.height;

/** What holds for every picture, whatever is in it. */
function sound(tiles: SeenTile[]) {
  const layout = seenLayout(tiles);
  assert.equal(layout.tiles.length, tiles.length);
  assert.ok(layout.width <= SEEN_SIDE && layout.height <= SEEN_SIDE, `${layout.width}x${layout.height} is too large`);
  const whole = layout.tiles.map(({ picture, label }, index) => {
    const tile = tiles[index];
    assert.ok(picture.width <= tile.width && picture.height <= tile.height, 'never larger than the video itself');
    assert.ok(Math.abs(picture.width - picture.height * tile.width / tile.height) <= 2, `tile ${index} is stretched`);
    assert.deepEqual([label.x, bottom(label), label.width, label.height], [picture.x, picture.y, picture.width, SEEN_LABEL], 'its name stands right above it');
    assert.ok(label.x >= 0 && label.y >= 0 && right(picture) <= layout.width && bottom(picture) <= layout.height, `tile ${index} leaves the picture`);
    return { x: label.x, y: label.y, width: label.width, height: label.height + picture.height };
  });
  whole.forEach((a, i) => whole.slice(i + 1).forEach((b) => {
    const apart = Math.max(b.x - right(a), a.x - right(b), b.y - bottom(a), a.y - bottom(b));
    assert.ok(apart >= SEEN_GAP, 'two tiles touch or cover each other');
  }));
  return layout.tiles.map((tile) => tile.picture);
}

test('two landscape screens stand on top of each other, the portrait one beside them – in whatever order they were named', () => {
  for (const order of [[0, 1, 2], [2, 0, 1], [1, 2, 0]]) {
    const all = [screen(), screen(), screen(720, 1280)];
    const boxes = sound(order.map((index) => all[index]));
    const [a, b, portrait] = [0, 1, 2].map((index) => boxes[order.indexOf(index)]);
    assert.equal(a.x, b.x);
    assert.ok(bottom(a) < b.y || bottom(b) < a.y, 'stacked');
    assert.ok(portrait.x > Math.max(right(a), right(b)), 'beside both');
  }
});

test('three landscape screens go below each other, four become two by two, two portrait ones stand side by side', () => {
  const three = sound([screen(), screen(), screen()]);
  assert.equal(new Set(three.map((box) => box.x)).size, 1);
  const four = sound([screen(), screen(), screen(), screen()]);
  assert.deepEqual([new Set(four.map((box) => box.x)).size, new Set(four.map((box) => box.y)).size], [2, 2]);
  const phones = sound([screen(720, 1280), screen(720, 1280)]);
  assert.equal(phones[0].y, phones[1].y);
});

test('a screen keeps its size and gets more room than a face; a large own camera does not take it away', () => {
  const [shown, face] = sound([screen(), camera(1920, 1080)]);
  assert.deepEqual([shown.width, shown.height], [1280, 720]);
  assert.ok(area(shown) >= 3 * area(face));
  const [wide, ...faces] = sound([screen(1920, 1080), camera(), camera(), camera()]);
  assert.ok(wide.width >= 1280, `the screen is ${wide.width} wide`);
  assert.ok(faces.every((box) => area(wide) > 3 * area(box)));
});

test('who drops out leaves no hole: the rest is laid out anew, and nobody is no picture', () => {
  assert.ok(area(sound([screen(), screen()])[0]) > 1.5 * area(sound([screen(), screen(), screen()])[0]));
  assert.deepEqual(seenLayout([]), { width: 0, height: 0, tiles: [] });
  sound([screen()]);
});

test('every mix up to eight is sound, and eight are laid out in no time', () => {
  const formats = [screen(), screen(1080, 2400), screen(2560, 1440), camera(), camera(360, 640), camera(480, 480), screen(3440, 1440), camera(1920, 1080)];
  for (let mask = 1; mask < 256; mask++) sound(formats.filter((_, index) => mask & (1 << index)));
  const start = performance.now();
  seenLayout(formats);
  assert.ok(performance.now() - start < 1_000);
});

test('a picture for the live voice fits 1280 × 720 worth of blocks, in whole blocks, and is never enlarged', () => {
  assert.deepEqual(voiceSize({ width: 1280, height: 720 }), { width: 1280, height: 720 });
  assert.deepEqual(voiceSize({ width: 650, height: 410 }), { width: 640, height: 400 });
  for (const [width, height] of [[1568, 970], [1568, 1568], [480, 1568], [1568, 200]]) {
    const size = voiceSize({ width, height });
    assert.ok(size.width % 16 === 0 && size.height % 16 === 0 && (size.width / 16) * (size.height / 16) <= 3_600, JSON.stringify(size));
    assert.ok(Math.abs((size.width / size.height) / (width / height) - 1) < 0.08, JSON.stringify(size));
  }
});
