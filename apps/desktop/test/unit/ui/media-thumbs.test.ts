// R41, the page side of the Media list's thumbnails (ui/workspace/media-thumbs.ts, MediaThumb.tsx): one call per file,
// at most THUMB_CALLS on their way, answers kept as data: URLs (LRU of THUMB_KEEP), "none" kept for NONE_KEEP_MS, a failed
// call counted as none; and the wiring – only image and video rows get the cell, it asks once near the screen
// (IntersectionObserver), keeps its size while it loads, and the Media list's cells are one square size.
// Owns: these assertions. Never: a DOM, a runtime or a real image.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { MediaThumb } from '../../../src/shared/model/media.ts';
import { NONE_KEEP_MS, THUMB_CALLS, THUMB_KEEP, thumbStore, thumbUrl } from '../../../src/ui/workspace/media-thumbs.ts';

const source = (path: string) => readFileSync(new URL(`../../../src/${path}`, import.meta.url), 'utf8');
const id = (n: number) => n.toString(16).padStart(64, '0');
const JPEG: MediaThumb = { mime: 'image/jpeg', dataBase64: '/9j/2Q==' };

/** A fetch whose answers the test gives, one per call, in any order. */
function pending() {
  const asked: string[] = [];
  const answers = new Map<string, (thumb: MediaThumb | null | Error) => void>();
  const fetch = (fileId: string) => {
    asked.push(fileId);
    return new Promise<MediaThumb | null>((resolve, reject) => {
      answers.set(fileId, (thumb) => (thumb instanceof Error ? reject(thumb) : resolve(thumb)));
    });
  };
  return { fetch, asked, answer: (fileId: string, thumb: MediaThumb | null | Error) => answers.get(fileId)!(thumb) };
}
const tick = () => new Promise((resolve) => setImmediate(resolve));

test('thumbUrl: a JPEG or PNG thumbnail as a data: URL; anything else is none', () => {
  assert.equal(thumbUrl(JPEG), 'data:image/jpeg;base64,/9j/2Q==');
  assert.equal(thumbUrl({ mime: 'image/png', dataBase64: 'iVBO' }), 'data:image/png;base64,iVBO');
  assert.equal(thumbUrl(null), null);
  assert.equal(thumbUrl({ mime: 'text/html' as 'image/png', dataBase64: 'PHNjcmlwdD4=' }), null, 'never another type in an <img>');
  assert.equal(thumbUrl({ mime: 'image/jpeg', dataBase64: '' }), null);
});

test('one call per file, at most THUMB_CALLS at once, the rest in order; answers kept', async () => {
  const fake = pending();
  const store = thumbStore(fake.fetch);
  const asks = [1, 1, 2, 3, 4, 5].map((n) => store.get(id(n)));
  await tick();
  assert.deepEqual(fake.asked, [id(1), id(2), id(3)].slice(0, THUMB_CALLS), 'the second ask for 1 shares the first');
  fake.answer(id(2), JPEG);
  await tick();
  assert.deepEqual(fake.asked, [id(1), id(2), id(3), id(4)], 'a free slot takes the next');
  fake.answer(id(1), null);
  fake.answer(id(3), new Error('lost connection'));
  await tick();
  fake.answer(id(4), JPEG);
  await tick();
  fake.answer(id(5), JPEG);
  const [one, oneAgain, two, three] = await Promise.all(asks);
  assert.equal(one, null);
  assert.equal(oneAgain, null);
  assert.equal(two, 'data:image/jpeg;base64,/9j/2Q==');
  assert.equal(three, null, 'a failed call is none, never an error in the list');
  assert.equal(store.peek(id(2)), two);
  assert.equal(await store.get(id(2)), two);
  assert.equal(fake.asked.length, 5, 'a kept answer is never asked again');
});

test('"none" holds NONE_KEEP_MS, then the row asks again; drop forgets a file', async () => {
  let now = 1_000;
  const fake = pending();
  const store = thumbStore(fake.fetch, () => now);
  const first = store.get(id(7));
  await tick();
  fake.answer(id(7), null);
  assert.equal(await first, null);
  assert.equal(store.peek(id(7)), null);
  now += NONE_KEEP_MS + 1;
  assert.equal(store.peek(id(7)), undefined, 'asked again after a minute (the analyzer was busy)');
  const second = store.get(id(7));
  await tick();
  fake.answer(id(7), JPEG);
  assert.ok(await second);
  store.drop(id(7));
  assert.equal(store.peek(id(7)), undefined);
});

test('the page keeps at most THUMB_KEEP thumbnails, the least recently shown go first', async () => {
  const store = thumbStore(async () => JPEG);
  for (let n = 0; n <= THUMB_KEEP; n++) await store.get(id(n));
  assert.equal(store.peek(id(0)), undefined, 'the oldest went');
  assert.ok(store.peek(id(1)));
  await store.get(id(THUMB_KEEP + 1)); // 1 was just shown: 2 goes
  assert.ok(store.peek(id(1)));
  assert.equal(store.peek(id(2)), undefined);
});

test('wiring: image and video rows only, asked near the screen, a cell that keeps its size', () => {
  const library = source('ui/workspace/MediaLibrary.tsx');
  assert.match(library, /lead=\{hasThumb\(file\.kind\) \? <MediaThumb fileId=\{file\.fileId\}/);
  assert.match(library, /class="new-tab-list media-list"/);
  const cell = source('ui/workspace/MediaThumb.tsx');
  assert.match(cell, /export const hasThumb = \(kind: MediaInfo\['kind'\]\): boolean => kind === 'image' \|\| kind === 'video';/);
  assert.match(cell, /new IntersectionObserver\(/, 'only rows near the screen ask');
  assert.match(cell, /typeof IntersectionObserver === 'undefined'\) \{ start\(\);/, 'without an observer: at once');
  assert.match(cell, /rpc\.call\('media\.thumb', \{ fileId \}\)/);
  assert.match(cell, /<img src=\{url\} alt="" decoding="async"/);
  assert.match(cell, /onError=\{\(\) => \{ store\.drop\(props\.fileId\); setBroken\(true\); \}\}/, 'a picture that does not load leaves the icon');
  const css = source('ui/styles/workspace-browser.css');
  assert.match(css, /\.media-list \.new-tab-icon \{ width: 28px; height: 28px; \}/, 'one square size, before and after the picture');
  assert.match(css, /\.media-thumb img \{ width: 100%; height: 100%; object-fit: cover; \}/);
});
