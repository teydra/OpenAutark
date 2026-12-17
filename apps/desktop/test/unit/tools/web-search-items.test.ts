// Round 65 E+I: a Bing result keeps its own words, and its class may stand anywhere in the class list.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseBing } from '../../../src/runtime/tools/builtin/web-search.ts';

const item = (cls: string, title: string, inner = '', quote = '"') => `<li class=${quote}${cls}${quote}><h2><a href="https://${title}.test/">${title}</a></h2>${inner}</li>`;

test('E: a hotel does not inherit the free cancellation of a sponsored sibling', () => {
  const page = item('b_algo', 'hotel') + '<li class="sponsored"><p>Free cancellation</p></li>';
  assert.deepEqual(parseBing(page).map((r) => [r.title, r.snippet]), [['hotel', '']]);
});

test('E: a nested list stays inside its result; the next result keeps its own paragraph', () => {
  const page = item('b_algo', 'one', '<ul><li>room</li><li>pool</li></ul><p>Own words</p>') + item('b_algo', 'two', '<p>Second words</p>') + '<li class="ad"><p>Buy now</p></li>';
  assert.deepEqual(parseBing(page).map((r) => [r.title, r.snippet]), [['one', 'Own words'], ['two', 'Second words']]);
});

test('I: the class token may stand anywhere, in single quotes too; longer names do not match', () => {
  const page = item('featured b_algo', 'rail', '', '"') + item('b_algo', 'bus', '', "'") + item('b_algo_extra', 'nope') + item('x b_algo y', 'tram') + item('b_algo', 'bus');
  assert.deepEqual(parseBing(page).map((r) => r.title), ['rail', 'bus', 'tram']);
  assert.deepEqual(parseBing(page, 2).map((r) => r.title), ['rail', 'bus']);
});
