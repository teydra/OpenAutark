// A plugin's page without a word about looks has Autark's font (plugins/base-look.ts), and every rule of its author wins.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sandboxDocument } from '../../../src/runtime/http/sandbox.ts';
import { withLook } from '../../../src/runtime/plugins/base-look.ts';

const OWN = '<style>body{font-family:Own}</style>';
const PAGES = {
  'a few lines': `<h1>Hi</h1>${OWN}`,
  'a whole page': `<!doctype html>\n<html lang="en"><head data-x="1"><title>T</title>${OWN}</head><body>Hi</body></html>`,
  'a page without a head': `<html><body><header>Hi</header>${OWN}</body></html>`,
};

for (const [name, page] of Object.entries(PAGES)) {
  test(`${name}: Autark's font comes first, once, and nothing of the page is lost`, () => {
    const html = withLook(page);
    const look = /<style>html\{font-family:var\(--wf-font.*?<\/style>/.exec(html);
    assert.ok(look);
    assert.equal(html.replace(look[0], ''), page);
    assert.ok(look.index < html.indexOf(OWN), "the author's rules come after it");
    const shown = sandboxDocument(html, 'HELPER');
    assert.ok(shown.indexOf('HELPER') < shown.indexOf(look[0]), 'the helper still runs first');
    assert.ok(shown.indexOf(look[0]) < shown.indexOf(OWN));
  });
}

test('a <header> is no head, and the look sets no size, space or ground', () => {
  assert.match(withLook(PAGES['a page without a head']), /^<html><style>/);
  assert.doesNotMatch(withLook(''), /font-size|margin|padding|background|\bfont:/);
});
