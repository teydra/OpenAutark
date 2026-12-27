// Whether this phone's person knows the volume keys (feedback/shortcut.ts): taught only in the Android app, which alone
// has them; once learned it is kept on the phone, and the header rows' megaphone cell is gone (feedback/cell.tsx).
import assert from 'node:assert/strict';
import { test } from 'node:test';

const stored = new Map<string, string>();
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => { stored.set(key, value); }, removeItem: (key: string) => { stored.delete(key); } } });
const agent = (value: string) => Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { userAgent: value } });
agent('Mozilla/5.0 AutarkAndroid/0.0.0-test');

const { feedbackInSettings, learnKeys, resetKeys, teachKeys } = await import('../../../src/ui/feedback/shortcut.ts');

test('the Android app teaches the keys until they are known, then feedback stands in Settings', () => {
  assert.deepEqual([teachKeys(), feedbackInSettings()], [true, false]);
  learnKeys();
  assert.deepEqual([teachKeys(), feedbackInSettings()], [false, true]);
  resetKeys(); // a new start of the page reads what the phone keeps
  assert.deepEqual([teachKeys(), feedbackInSettings()], [false, true]);
});

test('without the keys (a browser, an iPhone, a PC) nothing is taught and nothing moves', () => {
  agent('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)');
  assert.deepEqual([teachKeys(), feedbackInSettings()], [false, false]);
});
