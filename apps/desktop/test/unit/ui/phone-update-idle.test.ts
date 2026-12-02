import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isPhoneUpdateReady } from '../../../src/ui/boot/readiness.ts';

const idle = { hidden: true, view: 'chat', overlayOpen: false, composerDirty: false, listening: false, unfinishedWork: false };

test('only a hidden idle page is ready for its Android app to restart', () => {
  assert.equal(isPhoneUpdateReady(idle), true);
  assert.equal(isPhoneUpdateReady({ ...idle, hidden: false }), false);
  assert.equal(isPhoneUpdateReady({ ...idle, view: 'settings' }), false);
  assert.equal(isPhoneUpdateReady({ ...idle, overlayOpen: true }), false);
});

test('voice, a draft or an unsent take keeps a stopped app from updating', () => {
  assert.equal(isPhoneUpdateReady({ ...idle, listening: true }), false);
  assert.equal(isPhoneUpdateReady({ ...idle, composerDirty: true }), false);
  assert.equal(isPhoneUpdateReady({ ...idle, unfinishedWork: true }), false);
});
