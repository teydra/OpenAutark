// Round 65 C+D: htmlToText keeps where a link really goes (its href, not data-href) and the words of an image (its alt).
// Owns: these assertions only. Never: network, fetching images.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { htmlToText } from '../../../src/runtime/tools/builtin/web.ts';

const flat = (s: string) => s.replace(/\s+/g, ' ').trim();

test('C: the actual href wins over a data-href, in either order and with spaces around the equals sign', () => {
  assert.equal(htmlToText('<a href="/booking/42" data-href="/archive/11">Confirm</a>'), 'Confirm (/booking/42)');
  assert.equal(htmlToText('<a data-href="/archive/11" href="/booking/42">Confirm</a>'), 'Confirm (/booking/42)');
  assert.equal(htmlToText("<a class=x href = '/booking/42'>Confirm</a>"), 'Confirm (/booking/42)');
});

test('D: a nonempty image alternative stays in reading order', () => {
  assert.equal(flat(htmlToText('<p>Order 7: <img alt="CANCELLED" src="/cancel.png"></p>')), 'Order 7: CANCELLED');
  assert.equal(flat(htmlToText("<p>Order 7: <img src='/c.png' alt='CANCELLED' /> today</p>")), 'Order 7: CANCELLED today');
});
