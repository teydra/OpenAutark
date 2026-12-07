import { test } from 'node:test';
import assert from 'node:assert/strict';
import { iosStoreTextOnly, isAudioUpload } from '../../src/ui/lib/store-text-only.ts';

test('Store mode requires explicit true and identifies common audio without blocking photos or documents', () => {
  const root = globalThis as unknown as { window?: { __AUTARK_IOS_STORE_TEXT_ONLY__?: unknown } };
  const old = root.window;
  try {
    root.window = {}; assert.equal(iosStoreTextOnly(), false);
    root.window.__AUTARK_IOS_STORE_TEXT_ONLY__ = 'true'; assert.equal(iosStoreTextOnly(), false);
    root.window.__AUTARK_IOS_STORE_TEXT_ONLY__ = true; assert.equal(iosStoreTextOnly(), true);
    assert.equal(isAudioUpload('audio/mp4', 'take'), true);
    assert.equal(isAudioUpload('', 'NOTE.M4A'), true);
    assert.equal(isAudioUpload('image/jpeg', 'photo.jpg'), false);
    assert.equal(isAudioUpload('application/pdf', 'document.pdf'), false);
  } finally { if (old === undefined) delete root.window; else root.window = old; }
});
