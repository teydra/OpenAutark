// The iPhone Store build in a meeting without an agent (ui/chat/composer/voice.ts startVoice, conversation-audio.ts peopleCapture): the
// person gets in for the people there, the microphone opens as a call's and nothing of it is recorded; a chat with an agent still needs a
// live voice. Owns: these assertions only. Never: a real microphone.

import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { conversations } from '../../../src/ui/lib/store.ts';
import { toasts } from '../../../src/ui/lib/toasts.ts';
import { peopleCapture } from '../../../src/ui/chat/composer/conversation-audio.ts';
import { startVoice } from '../../../src/ui/chat/composer/voice.ts';

const root = globalThis as unknown as Record<string, unknown>;
const kept = ['window', 'navigator'].map((name) => [name, Object.getOwnPropertyDescriptor(root, name)] as const);
const set = (name: string, value: unknown) => Object.defineProperty(root, name, { value, configurable: true, writable: true });
let asked = 0;

beforeEach(() => {
  asked = 0;
  set('window', { __AUTARK_IOS_STORE_TEXT_ONLY__: true });
  set('navigator', { mediaDevices: { getUserMedia: async () => { asked++; return { getTracks: () => [], getAudioTracks: () => [] }; } } });
  toasts.value = [];
});
afterEach(() => {
  conversations.value = [];
  toasts.value = [];
  for (const [name, was] of kept) if (was) Object.defineProperty(root, name, was); else delete root[name];
});

const refused = () => toasts.value.some((toast) => toast.title === 'No live voice for this call');

test('a chat with an agent still needs a live voice there', async () => {
  conversations.value = [{ id: 'c1', chatRef: '1.1.9', settings: {} }] as never;
  assert.equal(await startVoice('c1'), false);
  assert.equal(refused(), true);
  assert.equal(asked, 0);
});

test('a meeting without an agent is not refused there', async () => {
  conversations.value = [{ id: 'c1', chatRef: '1.1.9', settings: { room: true } }] as never;
  await startVoice('c1'); // no microphone processing in this process: how it ends is not this test's
  assert.equal(refused(), false);
});

test('its microphone is a call\'s, and it loads nothing that hears lines', async () => {
  const mic = await peopleCapture.openMicrophone(undefined as never);
  mic.close();
  assert.equal(asked, 1);
  assert.equal(peopleCapture.peopleOnly, true);
  assert.equal(peopleCapture.turnModels, undefined);
});
