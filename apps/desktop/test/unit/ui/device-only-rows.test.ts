// 25.12.2026 (16.1.20): rows that exist only on this device, and what every step that writes one owes them (pwa/idb.ts writeOnly
// and idbChange, pwa/takes.ts). On a full phone room is asked for exactly the sound such a step stores, and then it is stored:
// not only when a recording ends, also when it steps aside, becomes a chip, loses that chip or goes along with a line. A row that
// is read and written stays one step against a second window. A step that fails leaves nothing half done and says why.
// Owns: these assertions, with the room given by the test. Never: which kept file gives the room (kept-files.test.ts), the
// recording bar (record-slot-windows.test.ts) or a real storage.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { installFakeIdb } from '../../helpers/fake-idb.ts';

const idb = installFakeIdb(); // before the first import that asks whether this page has storage
const { idbChange, idbPut, idbSetOnly, onFullDisk } = await import('../../../src/ui/pwa/idb.ts');
const { keepAttached, loadTake, newTake, recoverAttached, saveTake, whyUnkept } = await import('../../../src/ui/pwa/takes.ts');

const { recordKeyFor } = await import('../../../src/ui/pwa/take-rows.ts');
const chatRef = 'ref:one';
const KEY = recordKeyFor('owner', chatRef);
const LINE = `chat-v2:${KEY}:msg_1`;
const DRAFT = 'draft-row-v2:owner:ref%3Aone';
const FILE = 'f'.repeat(64);
/** A recording of that many bytes; the time orders them. */
const take = (bytes: number, at: number) => newTake(new Blob([new Uint8Array(bytes)], { type: 'audio/webm' }), 'audio/webm', 3, at);
const rows = () => [...idb.data.keys()].sort();
const size = (key: string) => (idb.data.get(key) as { blob?: Blob; take?: { blob: Blob } } | undefined);
const bytesIn = (key: string) => size(key)?.blob?.size ?? size(key)?.take?.blob.size;

/** A phone with these rows and no room left. `asked`: how many bytes each step wanted; `room` false: nothing can go. */
function fullPhone(t: TestContext, stored: Array<readonly [string, unknown]>, { room = true, meanwhile = () => undefined as void } = {}): number[] {
  const asked: number[] = [];
  idb.data.clear();
  for (const [key, value] of stored) idb.data.set(key, value);
  idb.full = true;
  onFullDisk(async (bytes) => { asked.push(bytes); if (room) { idb.full = false; meanwhile(); } return room; });
  t.after(() => { idb.full = false; onFullDisk(async () => false); });
  return asked;
}

const older = take(30, 1), newer = take(500, 2);
const olderRow = `take-older:${KEY}|1:${older.id}`, chipRow = `take-attached:${KEY}|${newer.id}`;
const chip = { id: newer.id, at: newer.at, fileId: FILE };

for (const [what, stored, step, asks, left] of [
  ['a recording that ends', [], () => saveTake(KEY, newer), 500, { [`take:${KEY}`]: 500 }],
  ['one that ends while another waits', [[`take:${KEY}`, older]], () => saveTake(KEY, newer), 530, { [`take:${KEY}`]: 500, [olderRow]: 30 }],
  ['one that comes back to its place', [[olderRow, older]], () => loadTake(KEY), 30, { [`take:${KEY}`]: 30 }],
  ['one that becomes a chip', [[`take:${KEY}`, newer]], () => keepAttached(KEY, newer, FILE), 500, { [chipRow]: 500 }],
  ['one whose chip is gone', [[chipRow, { take: newer, fileId: FILE, indexed: true }]], () => recoverAttached(KEY, () => false), 500, { [`take:${KEY}`]: 500 }],
  ['one whose chip is there again', [[`take:${KEY}`, { ...newer, recoveredFileId: FILE }]], () => recoverAttached(KEY, () => true), 500, { [chipRow]: 500 }],
  ['one that goes along with a line', [[`take:${KEY}`, { ...newer, recoveredFileId: FILE }]],
    () => idbSetOnly(LINE, { id: 'msg_1', chatRef, recordKey: KEY, recordings: [chip] }), 500, { [chipRow]: 500, [LINE]: undefined, [`take-line:${KEY}|${LINE}`]: undefined }],
  ['one inside a line that waits', [], () => idbSetOnly(LINE, { id: 'msg_1', chatRef, recordKey: KEY, held: { a: older.blob, b: newer.blob } }), 530, { [LINE]: undefined }],
] as Array<[string, Array<[string, unknown]>, () => Promise<unknown>, number, Record<string, number | undefined>]>) {
  test(`a full phone makes room for ${what}: for its sound, and then it is stored`, async (t) => {
    const asked = fullPhone(t, stored);
    await step();
    assert.deepEqual(asked, [asks]);
    assert.deepEqual(Object.fromEntries(rows().map((key) => [key, bytesIn(key)])), left);
    assert.equal(whyUnkept(KEY, newer), null);
  });
}

test('a full phone makes room for a changed row too, and asks again what to write: on the row as it is then', async (t) => {
  const asked = fullPhone(t, [[DRAFT, ['a']]], { meanwhile: () => { idb.data.set(DRAFT, ['a', 'another window']); } });
  assert.equal(await idbChange([DRAFT], ([row]) => [[DRAFT, [...row as string[], 'b']]]), true);
  assert.deepEqual([asked, idb.data.get(DRAFT)], [[0], ['a', 'another window', 'b']]);
});

test('two windows change one row at once: neither writes over what the other wrote', async () => {
  idb.data.clear();
  const add = (word: string) => idbChange(['picked-draft-v2:owner/ref%3Aone', DRAFT], ([, row]) => [[DRAFT, [...(row as string[] | undefined ?? []), word]]]);
  assert.deepEqual(await Promise.all([add('one'), add('two'), add('three')]), [true, true, true]);
  assert.deepEqual(idb.data.get(DRAFT), ['one', 'two', 'three']);
});

test('nothing can give room: the recording waits in memory and says that the phone is full, also where the storage names no reason', async (t) => {
  for (const full of [true, 'unnamed'] as const) {
    const key = recordKeyFor('owner', `${chatRef}:${full}`);
    const asked = fullPhone(t, [], { room: false });
    idb.full = full;
    assert.match(await saveTake(key, newer) ?? '', /no room left/);
    assert.match(whyUnkept(key, newer) ?? '', /no room left/);
    assert.deepEqual([asked, rows()], [[500], []]);
    assert.equal((await loadTake(key))?.blob, newer.blob, 'it is still offered');
  }
});

test('a full phone that can give nothing keeps a recording where it was when it should become a chip', async (t) => {
  fullPhone(t, [[`take:${KEY}`, newer]], { room: false });
  await assert.rejects(keepAttached(KEY, newer, FILE), { name: 'QuotaExceededError' });
  assert.deepEqual(rows(), [`take:${KEY}`]);
});

test('a value the storage cannot take: none of the rows written with it stays, and its own reason is told', async () => {
  idb.data.clear();
  await assert.rejects(idbPut([['file-facts:a', { size: 1 }], ['file:a', () => undefined]]), { name: 'DataCloneError' });
  await idb.idle();
  assert.deepEqual(rows(), []);
});
