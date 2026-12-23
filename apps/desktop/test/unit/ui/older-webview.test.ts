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

test('a function the browser has stays its own; an added one is hidden', () => {
  const own = () => 'own';
  const target: Record<string, unknown> = { at: own };
  fillIn(target, { at: () => 'ours', findLast: () => 'ours' });
  assert.equal(target.at, own);
  assert.equal((target.findLast as () => string)(), 'ours');
  assert.deepEqual(Object.keys(target), ['at']);
  assert.match(Function.prototype.toString.call(Array.prototype.at), /native code/);
});

test('main.tsx loads them first', () => {
  assert.match(read('src/ui/main.tsx'), /^(?:\/\/.*\n|\n)*import '\.\/lib\/older-webview\.ts'/);
});

test('without container queries the Tasks page keeps its narrow layout', () => {
  const css = read('src/ui/styles/tasks-page.css');
  const narrow = /\n@container \(max-width: 760px\) \{\n([\s\S]*?)\n\}/.exec(css)?.[1] ?? '';
  const older = /@supports not \(container-type: inline-size\) \{ @media \(max-width: 760px\) \{\n([\s\S]*?)\n\} \}/.exec(css)?.[1];
  assert.ok(narrow.includes('.tasks-switch'));
  assert.equal(older, narrow);
});
