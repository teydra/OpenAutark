import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canSendFeedback } from '../../src/ui/feedback/feedback.ts';
import { canRecordLive } from '../../src/ui/blocks/ui/recorder.ts';

// Felix's review of #150: in the iPhone Store build no feedback and no live recording stay visible.
test('the iPhone Store build offers no feedback and no live recording; other clients keep them', () => {
  const root = globalThis as unknown as { window?: { __AUTARK_IOS_STORE_TEXT_ONLY__?: unknown }; __FEEDBACK_RECEIVER__?: unknown };
  const old = root.window;
  root.__FEEDBACK_RECEIVER__ = { project: 'autark-feedback-7', apiKey: 'AIza-test' };
  try {
    root.window = {};
    assert.equal(canSendFeedback(), true);
    root.window.__AUTARK_IOS_STORE_TEXT_ONLY__ = true;
    assert.equal(canSendFeedback(), false);
    for (const mode of ['audio', 'video', 'screen'] as const) assert.equal(canRecordLive(mode), false, mode);
  } finally { delete root.__FEEDBACK_RECEIVER__; if (old === undefined) delete root.window; else root.window = old; }
});
