// Owns: the page's fallbacks for an older phone's WebView (ui/lib/older-webview.ts, 3.1.59): they answer like the browser's own,
// never replace one, and stand before everything else the page loads.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fillIn, lists } from '../../../src/ui/lib/older-webview.ts';

const read = (path: string) => readFileSync(new URL(`../../../${path}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');

test('the fallbacks answer like the built-ins', () => {
  const items = [1, 2, 3, 4];
  for (const index of [0, 3, 4, -1, -4, -5, 1.7, -1.7, NaN]) assert.equal(lists.at.call(items, index), items.at(index), `at(${index})`);
  assert.equal(lists.at.call('abc', -1), 'c');
  assert.equal(lists.at.call(new Uint8Array([7, 8]), -2), 7);
  const even = (item: unknown) => (item as number) % 2 === 0;
  assert.equal(lists.findLast.call([1, 2, 4, 5], even), 4);
  assert.equal(lists.findLastIndex.call([1, 2, 4, 5], even), 2);
  assert.equal(lists.findLast.call([1, 3], even), undefined);
  assert.equal(lists.findLastIndex.call([], even), -1);
});

test('the page loads them first, as a file of their own: main.js runs its chunks before its own body', () => {
  assert.deepEqual([...read('src/ui/index.html').matchAll(/<script type="module" src="([^"]+)"/g)].map((m) => m[1]), ['older-webview.js', 'main.js']);
  assert.match(read('scripts/build.mjs'), /entryPoints: \['src\/ui\/lib\/older-webview\.ts'\], outfile: output\('older-webview\.js'\)/);
  assert.match(read('src/ui/pwa/sw.ts'), /const SHELL = .*'\/older-webview\.js'/);
});
