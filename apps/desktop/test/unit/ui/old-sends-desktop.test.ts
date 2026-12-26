// 16.1.20 – the desktop window after an update (src/ui/chat/old-sends.ts): it keeps no app snapshot and is always the owner's, so a
// line an earlier version kept there is the owner's without any other evidence.
// A file of its own: platform.ts decides desktop or phone once per process. Beside old-sends.test.ts, the phone's side.
// Owns: these assertions (page storage is a map). Never: a runtime or a window.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { KeyValue } from '../../../src/ui/lib/outbox.ts';

(globalThis as Record<string, unknown>).window = {
  workforce: { platform: 'win32', connect: () => Promise.reject(new Error('not in this test')) }, addEventListener: () => undefined, removeEventListener: () => undefined,
};
const { platform } = await import('../../../src/ui/lib/platform.ts');
const { recordKey } = await import('../../../src/ui/chat/composer/record-take.ts');
const { claimOldLines } = await import('../../../src/ui/chat/old-sends.ts');

const line = (id: string, more: object) => ({ id, conversationId: 'ch_1', at: 1, ...more });
const LINES = [
  line('msg_earlier', { params: { conversationId: 'ch_1', body: 'older', mentions: [], priority: 'normal', clientId: 'msg_earlier' }, draft: { text: 'older', level: 'normal' } }),
  line('msg_today', { text: 'newer', attachments: [], level: 'normal', body: 'newer', mentions: [], as: 'normal' }),
];

test('both old shapes become the owner\'s, without a snapshot', async () => {
  assert.equal(platform, 'desktop');
  const disk = new Map<string, unknown>(LINES.map((old) => [`chat:${old.id}`, old]));
  const kv: KeyValue = {
    async get(key) { return structuredClone(disk.get(key)); },
    async set(key, value) { disk.set(key, structuredClone(value)); },
    async remove(key) { disk.delete(key); },
    async values(prefix) { return [...disk].filter(([key]) => key.startsWith(prefix)).map(([, value]) => structuredClone(value)); },
  };
  await claimOldLines(kv);
  assert.equal(recordKey('ch_1'), 'composer:owner:ch_1', 'what the window itself writes, also before its session answers');
  assert.deepEqual([...disk.values()], LINES.map((old) => ({ ...old, recordKey: 'composer:owner:ch_1' })));
});
