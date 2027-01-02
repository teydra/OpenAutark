// Round 65 F+H: a comparison sign in text is not markup (a discount condition survives), and a search listing shows the first field with readable text.
// Owns: these assertions only. Never: network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { htmlToText } from '../../../src/runtime/tools/builtin/web.ts';

const flat = (s: string) => s.replace(/\s+/g, ' ').trim();

test('F: a single comparison before a closing tag stays, and real tags still go', () => {
  assert.equal(flat(htmlToText('<p>Quantity < 10</p><p>Next</p>')), 'Quantity < 10 Next');
  assert.equal(flat(htmlToText('<p>Total > 5 <b>EUR</b> and 3 < 4</p>')), 'Total > 5 EUR and 3 < 4');
  assert.equal(flat(htmlToText('<div class="a">x</div><!DOCTYPE html>')), 'x');
});
