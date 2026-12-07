import { test } from 'node:test';
import assert from 'node:assert/strict';
import { visibleSections, resolveVisibleSection } from '../../src/ui/settings/sections.ts';
import { canRecordLive } from '../../src/ui/blocks/ui/recorder.ts';

// Felix's review of #150: in the iPhone Store build no feedback page and no live recording stay visible.
test('the iPhone Store build hides the Feedback settings page and live recording; other clients keep them', () => {
  const root = globalThis as unknown as { window?: { __AUTARK_IOS_STORE_TEXT_ONLY__?: unknown } };
  const old = root.window;
  const all = () => true;
  try {
    root.window = {};
    assert.ok(visibleSections(all).some((section) => section.id === 'feedback'));
    assert.equal(resolveVisibleSection('feedback', all).id, 'feedback');
    root.window.__AUTARK_IOS_STORE_TEXT_ONLY__ = true;
    assert.ok(!visibleSections(all).some((section) => section.id === 'feedback'));
    assert.notEqual(resolveVisibleSection('feedback', all).id, 'feedback');
    for (const mode of ['audio', 'video', 'screen'] as const) assert.equal(canRecordLive(mode), false, mode);
  } finally { if (old === undefined) delete root.window; else root.window = old; }
});
