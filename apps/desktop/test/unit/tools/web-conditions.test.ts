// Round 65 F+H: a comparison sign in text is not markup (a discount condition survives), and a search listing shows the first field with readable text.
// Owns: these assertions only. Never: network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { htmlToText } from '../../../src/runtime/tools/builtin/web.ts';
import { parseProviderJson } from '../../../src/runtime/tools/builtin/web-search.ts';

const flat = (s: string) => s.replace(/\s+/g, ' ').trim();

test('F: both comparisons and the text between them stay', () => {
  assert.equal(flat(htmlToText('<p>Quantity < 10: no discount; quantity > 50: half price</p>')), 'Quantity < 10: no discount; quantity > 50: half price');
});

test('F: a single comparison before a closing tag stays, and real tags still go', () => {
  assert.equal(flat(htmlToText('<p>Quantity < 10</p><p>Next</p>')), 'Quantity < 10 Next');
  assert.equal(flat(htmlToText('<p>Total > 5 <b>EUR</b> and 3 < 4</p>')), 'Total > 5 EUR and 3 < 4');
  assert.equal(flat(htmlToText('<div class="a">x</div><!DOCTYPE html>')), 'x');
});

test('F: a comparison in a search title or snippet stays too', () => {
  const [hit] = parseProviderJson('brave', { web: { results: [{ url: 'https://a.test/', title: 'Age < 18 or > 65', description: 'Pay <b>less</b> when n < 10' }] } });
  assert.deepEqual([hit.title, hit.snippet], ['Age < 18 or > 65', 'Pay less when n < 10']);
});

test('H: a blank first field gives way to the next field with readable text', () => {
  const hit = (fields: Record<string, unknown>) => parseProviderJson('keenable', { results: [{ url: 'https://a.test/', title: 'Timetable', ...fields }] })[0].snippet;
  assert.equal(hit({ description: '  ', snippet: 'Last bus 22:30' }), 'Last bus 22:30');
  assert.equal(hit({ description: '<br> <span></span>', content: '&nbsp;', snippet: 'Last bus 22:30' }), 'Last bus 22:30');
  assert.equal(hit({ description: 'Genuine', snippet: 'Last bus 22:30' }), 'Genuine');
  assert.equal(hit({ description: ' ', content: ' ' }), '');
});
