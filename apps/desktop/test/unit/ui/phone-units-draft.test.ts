// The phone page's unit store and the PC's tasks table order two states of one draft id the same way (shared/model/task-rank.ts):
// a sent line beats a draft, drafts go by the phone's text version, and only then the version order decides. Review MUST 8 (a).
// Owns: these assertions only. Never: the PC's write (devices/sync-draft-line.test.ts) or the units' other rules (phone-local.test.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PhoneUnits, type Held, type UnitBackend, type UnitWire } from '../../../src/ui/pwa/units.ts';
import { stampOf } from '../../../src/shared/stamp.ts';
import { pid } from '../tasks/draft-id.ts';

const data = new Map<string, unknown>();
const backend: UnitBackend = {
  get: async (key) => data.get(key), set: async (key, value) => { data.set(key, value); }, delete: async (key) => { data.delete(key); },
  entries: async (prefix) => [...data].filter(([key]) => key.startsWith(prefix)),
};
const NOW = 5_000_000;
const id = pid('stale');
const unit = (counter: number, status: string, seq: number | undefined, words: string): UnitWire => ({
  k: 'tasks', id, v: stampOf({ user: 1, device: 1, counter }), at: NOW - 1000 + counter,
  s: { id, status, notes: words, updated_at: NOW, ledger: JSON.stringify(seq === undefined ? {} : { draft: { clientId: 'c', seq } }) },
});
const held = async (): Promise<Held | undefined> => data.get(`unit:tasks/${id}`) as Held | undefined;

test('a stale draft unit that arrives after the sent line does not replace it – whatever its version', async () => {
  data.clear();
  const units = new PhoneUnits(backend, () => NOW);
  await units.take({ units: [unit(3, 'draft', 2, 'half')] });
  await units.take({ units: [unit(4, 'open', undefined, 'whole')] });
  assert.equal((await held())?.s?.status, 'open');
  await units.take({ units: [unit(9, 'draft', 7, 'late draft with a newer version')] });
  assert.equal((await held())?.s?.status, 'open', 'a sent line outranks a draft with any version');
  assert.equal((await held())?.s?.notes, 'whole');
});

test('the sent line replaces a draft that has the newer version, and drafts go by the text version before the version order', async () => {
  data.clear();
  const units = new PhoneUnits(backend, () => NOW);
  await units.take({ units: [unit(9, 'draft', 2, 'draft words')] });
  await units.take({ units: [unit(4, 'open', undefined, 'sent words')] });
  assert.equal((await held())?.s?.notes, 'sent words');
  data.clear();
  await units.take({ units: [unit(3, 'draft', 6, 'newest words')] });
  await units.take({ units: [unit(8, 'draft', 4, 'older words, newer version')] });
  assert.equal((await held())?.s?.notes, 'newest words', 'the higher text version stays');
  await units.take({ units: [unit(9, 'draft', 6, 'same text version, newer unit')] });
  assert.equal((await held())?.s?.notes, 'same text version, newer unit', 'the same rank: the version order');
});
