import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canSendFeedback } from '../../src/ui/feedback/feedback.ts';
import { canRecordLive } from '../../src/ui/blocks/ui/recorder.ts';
import { microphoneProblem, recordingProblem } from '../../src/ui/lib/dictation-notes.ts';
import { openMicrophone } from '../../src/ui/lib/microphone.ts';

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

// 31.12.2026: an agent's call reaches the person on the iPhone, so a call gets the microphone there. Dictation still does not.
test('the iPhone Store build has the microphone for a call and refuses dictation', () => {
  const root = globalThis as unknown as Record<string, unknown>;
  const kept = ['window', 'navigator', 'AudioContext'].map((name) => [name, Object.getOwnPropertyDescriptor(root, name)] as const);
  const set = (name: string, value: unknown) => Object.defineProperty(root, name, { value, configurable: true, writable: true });
  try {
    set('window', { __AUTARK_IOS_STORE_TEXT_ONLY__: true });
    set('navigator', { mediaDevices: { getUserMedia: async () => undefined } });
    set('AudioContext', class {});
    assert.equal(microphoneProblem(), undefined);
    assert.match(recordingProblem() ?? '', /unavailable/);
    set('window', {});
    assert.equal(recordingProblem(), undefined, 'every other app dictates');
  } finally { for (const [name, was] of kept) if (was) Object.defineProperty(root, name, was); else delete root[name]; }
});

// WebKit keeps a refused microphone for the page's life: asked without a call, it would leave the next real call without one.
test('the iPhone Store build asks for the microphone only for a call', async () => {
  const root = globalThis as unknown as Record<string, unknown>;
  const kept = ['window', 'navigator'].map((name) => [name, Object.getOwnPropertyDescriptor(root, name)] as const);
  const set = (name: string, value: unknown) => Object.defineProperty(root, name, { value, configurable: true, writable: true });
  let asked = 0;
  try {
    set('window', { __AUTARK_IOS_STORE_TEXT_ONLY__: true });
    set('navigator', { mediaDevices: { getUserMedia: async () => { asked++; return { getTracks: () => [], getAudioTracks: () => [] }; } } });
    await assert.rejects(openMicrophone(), { name: 'NotAllowedError' });
    assert.equal(asked, 0);
    await openMicrophone(undefined, { call: true });
    assert.equal(asked, 1);
    set('window', {});
    await openMicrophone();
    assert.equal(asked, 2, 'every other app opens it as before');
  } finally { for (const [name, was] of kept) if (was) Object.defineProperty(root, name, was); else delete root[name]; }
});
