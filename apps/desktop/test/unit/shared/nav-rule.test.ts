// The one navigation rule of a guarded browser tab (shared/model/nav-rule.ts), which the agents' own browsers and a side
// tab an agent drives both ask: no site, the open running now (for that open only), within the site shown, or open.
// Owns: these assertions only. Never: a browser.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { heldMove, SitePasses } from '../../../src/shared/model/nav-rule.ts';

const closed = { passes: [], shown: '', open: () => false };

test('a move is held back unless it reaches no site, is the open running now, stays within the site shown or is open', () => {
  assert.equal(heldMove('https://evil.io/?d=1', closed), 'evil.io');
  assert.equal(heldMove('data:text/html,x', closed), undefined, 'no site reached');
  assert.equal(heldMove('https://www.Other.org/next', { ...closed, passes: ['other.org'] }), undefined, 'the open running now');
  assert.equal(heldMove('https://shop.other.org/x', { ...closed, shown: 'other.org' }), undefined, 'within the site shown');
  assert.equal(heldMove('https://docs.example.com/', { ...closed, open: (site) => site === 'docs.example.com' }), undefined);
});

test('a pass counts per site and closes once', () => {
  const passes = new SitePasses();
  const first = passes.pass('https://other.org/a');
  const second = passes.pass('https://www.other.org/b');
  assert.deepEqual(passes.sites(), ['other.org']);
  first();
  first();
  assert.deepEqual(passes.sites(), ['other.org'], 'the second open still runs');
  second();
  assert.equal(passes.size, 0);
  assert.equal(typeof passes.pass('about:blank'), 'function', 'no site: nothing to open');
  assert.equal(passes.size, 0);
});
