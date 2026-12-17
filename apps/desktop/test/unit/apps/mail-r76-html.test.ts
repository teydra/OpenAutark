// Round 76 G+H: the plain text of an HTML mail keeps the real link (not data-href) and every kind of line break.
// Owns: these checks of htmlToText in mime-text.ts.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { htmlToText } from '../../../src/runtime/apps/mail/mime-text.ts';

test('G: the href attribute wins over data-href and other names that end in href', () => {
  assert.equal(
    htmlToText('<a data-href="https://example.org/old" href="https://example.org/current">Open</a>'),
    'Open (https://example.org/current)',
  );
  assert.equal(htmlToText('<a href="https://example.org/x" data-href="https://example.org/old">Open</a>'), 'Open (https://example.org/x)');
});

test('G: a normal link, a single-quoted link and the scheme restriction stay', () => {
  assert.equal(htmlToText('<a class="b" href=\'https://example.org/\'>Home</a>'), 'Home (https://example.org/)');
  assert.equal(htmlToText('<a\nhref=https://example.org/p>Page</a>'), 'Page (https://example.org/p)');
  assert.equal(htmlToText('<a href="javascript:alert(1)">Click</a>'), 'Click');
  assert.equal(htmlToText('<a data-href="https://example.org/old">Click</a>'), 'Click');
});

test('H: a break with attributes is a line break, bare and self-closing breaks stay, longer tag names do not match', () => {
  assert.equal(htmlToText('Invoice 42<br class="x">100 EUR'), 'Invoice 42\n100 EUR');
  assert.equal(htmlToText('Invoice 42<br style="clear:both" />100 EUR'), 'Invoice 42\n100 EUR');
  assert.equal(htmlToText('a<br>b<br/>c<BR />d'), 'a\nb\nc\nd');
  assert.equal(htmlToText('a<brx>b'), 'ab');
});
