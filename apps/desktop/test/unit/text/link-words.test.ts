// One reading of a Markdown link as plain words (shared/text/clean.ts linkWords): a push and a spoken line keep the label,
// a messenger that cannot show links gets the url after it.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { linkWords } from '../../../src/shared/text/clean.ts';

test('a link is its label; several links in one text; a link without a label part stays', () => {
  assert.equal(linkWords('change it in [Settings › Security](#/settings/security) or [the docs](https://example.org/a b)'), 'change it in Settings › Security or the docs');
  assert.equal(linkWords('no link [here] (not one) and []() stays'), 'no link [here] (not one) and []() stays');
});

test('with keepUrl the url follows the label, alone when the label is the url, without a quoted title', () => {
  assert.equal(linkWords('[docs](https://example.org "Title") and [https://a.org](https://a.org)', true), 'docs (https://example.org) and https://a.org');
  assert.equal(linkWords('[x]()', true), '[x]()');
});
