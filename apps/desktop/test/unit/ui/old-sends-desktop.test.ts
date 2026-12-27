// The desktop knows the author even before a session. It still cannot bind an old line by chat number.
// A file of its own: platform.ts decides desktop or phone once per process. Beside old-sends.test.ts, the phone's side.
// Owns: these assertions (page storage is a map). Never: a runtime or a window.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { KeyValue } from '../../../src/ui/lib/outbox.ts';

(globalThis as Record<string, unknown>).indexedDB = {};
(globalThis as Record<string, unknown>).window = {
  workforce: { platform: 'win32', connect: () => Promise.reject(new Error('not in this test')) }, addEventListener: () => undefined, removeEventListener: () => undefined,
};
const { platform } = await import('../../../src/ui/lib/platform.ts');
const { pageStorage } = await import('../../../src/ui/lib/outbox.ts');
const { conversations, messagesFor } = await import('../../../src/ui/lib/store.ts');
const { startChatOutbox } = await import('../../../src/ui/chat/pending-sends.ts');

const line = (id: string, more: object) => ({ id, conversationId: 'ch_1', at: 1, ...more });
const LINES = [
  line('msg_earlier', { params: { conversationId: 'ch_1', body: 'older', mentions: [], priority: 'normal', clientId: 'msg_earlier' }, draft: { text: 'older', level: 'normal' } }),
  line('msg_today', { text: 'newer', attachments: [], level: 'normal', body: 'newer', mentions: [], as: 'normal' }),
  line('msg_named', { text: 'named', attachments: [], level: 'normal', body: 'named', mentions: [], as: 'normal', recordKey: 'composer:owner:ch_1' }),
];

test('desktop startup keeps both old shapes untouched, without a snapshot', async () => {
  assert.equal(platform, 'desktop');
  const disk = new Map<string, unknown>(LINES.map((old) => [`chat:${old.id}`, old]));
  const kv: KeyValue = {
    async get(key) { return structuredClone(disk.get(key)); },
    async set(key, value) { disk.set(key, structuredClone(value)); },
    async remove(key) { disk.delete(key); },
    async values(prefix) { return [...disk].filter(([key]) => key.startsWith(prefix)).map(([, value]) => structuredClone(value)); },
  };
  Object.assign(pageStorage!, kv);
  conversations.value = [{ id: 'ch_1', chatRef: 'other' }] as never;
  startChatOutbox();
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.deepEqual(messagesFor('ch_1').peek(), []);
  assert.deepEqual([...disk.values()], LINES);
});
