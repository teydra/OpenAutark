// The page's one outbox (src/ui/lib/outbox.ts): an entry is there at once, survives a new page over the same storage,
// lists oldest first under its own prefix only, and storage that throws keeps it in memory instead of failing the write.
// Owns: these assertions. Never: IndexedDB itself (a map stands in for it).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Outbox, type KeyValue } from '../../../src/ui/lib/outbox.ts';

interface Entry { id: string; at: number }
const kind = { prefix: 'x:', key: (entry: Entry) => entry.id, at: (entry: Entry) => entry.at, valid: (value: unknown): value is Entry => typeof (value as Entry)?.id === 'string' };

function memoryKv(): KeyValue & { map: Map<string, unknown> } {
  const map = new Map<string, unknown>();
  return {
    map,
    get: async (key) => map.get(key),
    set: async (key, value) => { map.set(key, value); },
    remove: async (key) => { map.delete(key); },
    values: async (prefix) => [...map.entries()].filter(([key]) => key.startsWith(prefix)).map(([, value]) => value),
  };
}

test('an entry survives a new page, lists oldest first and only under its prefix; a removed one is gone for both', async () => {
  const kv = memoryKv();
  kv.map.set('y:other', { id: 'other', at: 0 });
  kv.map.set('x:junk', { nope: true });
  const box = new Outbox(kind, kv);
  await box.put({ id: 'b', at: 2 });
  await box.put({ id: 'a', at: 1 });
  const page = new Outbox(kind, kv);
  assert.deepEqual((await page.list()).map((entry) => entry.id), ['a', 'b']);
  assert.deepEqual(await page.get('b'), { id: 'b', at: 2 });
  await page.remove('a');
  assert.deepEqual((await new Outbox(kind, kv).list()).map((entry) => entry.id), ['b']);
});

test('storage that throws, or none at all, keeps the entry in memory', async () => {
  const broken: KeyValue = { get: async () => { throw new Error('quota'); }, set: async () => { throw new Error('quota'); }, remove: async () => { throw new Error('quota'); }, values: async () => { throw new Error('quota'); } };
  for (const kv of [broken, null]) {
    const box = new Outbox(kind, kv);
    await box.put({ id: 'kept', at: 1 });
    assert.deepEqual((await box.list()).map((entry) => entry.id), ['kept']);
    assert.equal(await box.run((store) => store.get('x:kept')), undefined);
  }
});
