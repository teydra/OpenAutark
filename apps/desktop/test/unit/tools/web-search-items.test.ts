// Round 65 E+I: a Bing result keeps its own words, and its class may stand anywhere in the class list.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseBing } from '../../../src/runtime/tools/builtin/web-search.ts';

const item = (cls: string, title: string, inner = '', quote = '"') => `<li class=${quote}${cls}${quote}><h2><a href="https://${title}.test/">${title}</a></h2>${inner}</li>`;

test('E: a hotel does not inherit the free cancellation of a sponsored sibling', () => {
  const page = item('b_algo', 'hotel') + '<li class="sponsored"><p>Free cancellation</p></li>';
  assert.deepEqual(parseBing(page).map((r) => [r.title, r.snippet]), [['hotel', '']]);
});
