// Which rows of the devices list are one device (2.1.163, 22.12.2026; devices/twins.ts): the same mark, person and kind, and
// which of them goes. Every case where a real device could be cut off keeps both rows.
// Owns: these assertions.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SETTLE_MS, UNUSED_MS, mergesOf, type TwinRow } from '../../../src/runtime/devices/twins.ts';

const T = 1_000_000_000;
const DAY = 86_400_000;
const row = (key: string, extra: Partial<TwinRow> = {}): TwinRow => ({ key, user: 1, kind: 'phone', addedAt: T, mark: 'M', ...extra });
const ends = (...rows: TwinRow[]) => {
  const merges = mergesOf(rows);
  assert.deepEqual(mergesOf([...rows].reverse()), merges, 'the order of the rows changes nothing');
  return merges.map(({ end, into }) => `${end}>${into}`).sort();
};

test('a phone installed again: the row it used before goes once the new one links', () => {
  const old = row('old', { linkedAt: T + DAY });
  assert.deepEqual(ends(old, row('new', { addedAt: T + 2 * DAY })), [], 'not before it links');
  assert.deepEqual(ends(old, row('new', { addedAt: T + 2 * DAY, linkedAt: T + 2 * DAY + 5 })), ['old>new']);
});

test('a row nothing ever linked from goes, whether it was made before or after the one in use', () => {
  const used = row('used', { addedAt: T, linkedAt: T + 3 * DAY, online: true });
  assert.deepEqual(ends(used, row('later', { addedAt: T + DAY }), row('earlier', { addedAt: T - DAY })), ['earlier>used', 'later>used']);
  assert.deepEqual(ends(used, row('justnow', { addedAt: T + 3 * DAY - SETTLE_MS + 1 })), [], 'one made a moment ago gets time to link');
  assert.deepEqual(ends(row('a'), row('b', { addedAt: T + DAY })), [], 'two that never linked: nobody knows which one is used');
});

test('a row this PC heard of just now gets its time, whatever the clock of the PC that made it says', () => {
  const used = row('used', { addedAt: T + DAY, linkedAt: T + 3 * DAY, knownAt: T + DAY, online: true });
  const heard = (extra: Partial<TwinRow>) => row('heard', { knownAt: T + 3 * DAY - SETTLE_MS, ...extra });
  assert.deepEqual(ends(used, heard({ addedAt: T + 2 * DAY })), [], 'made long ago by a slow clock');
  assert.deepEqual(ends(used, heard({ addedAt: T })), [], 'also when that clock says it is the older one');
  assert.deepEqual(ends(used, heard({ addedAt: T, knownAt: T + 3 * DAY - SETTLE_MS - 1 })), ['heard>used'], 'then it goes');
  assert.deepEqual(ends(used, row('before', { addedAt: T, knownAt: T })), ['before>used'], 'the older one by both clocks goes at once');
});

test('both stay where they are not surely one device of one person', () => {
  const used = row('used', { addedAt: T + DAY, linkedAt: T + 2 * DAY });
  assert.deepEqual(ends(used, row('other', { mark: 'N' })), [], 'two phones of one model');
  assert.deepEqual(ends(used, row('nomark', { mark: undefined })), [], 'an app from before says no mark');
  assert.deepEqual(ends(row('x', { mark: undefined }), row('y', { mark: undefined, linkedAt: T + DAY })), []);
  assert.deepEqual(ends(used, row('anna', { user: 5 })), [], 'one phone two people use');
  assert.deepEqual(ends(used, row('pc', { kind: 'pc' })), []);
});

test('a phone\'s row from before marks that nothing ever linked with goes after a day, for its person\'s phone of that name', () => {
  const pc = row('pc', { kind: 'pc', mark: 'PC', name: 'Desk', addedAt: T - DAY, self: true });
  const used = row('used', { name: 'S23', linkedAt: T + 3 * DAY, online: true });
  const left = (extra: Partial<TwinRow> = {}) => row('left', { name: 'S23', mark: undefined, addedAt: T + DAY, ...extra });
  assert.deepEqual(ends(pc, used, left(), row('left2', { name: 'S23', mark: undefined, addedAt: T - 1 })), ['left2>used', 'left>used'], 'made before or after the one in use');
  assert.deepEqual(ends(pc, used, left({ addedAt: T + 3 * DAY - UNUSED_MS })), [], 'not before the day is over');
  assert.deepEqual(ends(pc, used, left({ knownAt: T + 3 * DAY - UNUSED_MS })), [], 'a day by this PC\'s clock too');
  assert.deepEqual(ends(pc, used, left({ linkedAt: T + DAY })), [], 'it linked once');
  assert.deepEqual(ends(pc, used, left({ seenAt: T + DAY })), [], 'it was seen once');
  assert.deepEqual(ends(pc, used, left({ online: true })), []);
  assert.deepEqual(ends(pc, used, left({ name: 'S9' })), [], 'another model');
  assert.deepEqual(ends(pc, used, left({ user: 5 })), [], 'another person\'s');
  assert.deepEqual(ends(pc, used, left({ kind: 'pc' })), [], 'a PC');
  assert.deepEqual(ends(pc, row('used', { name: 'S23' }), left()), [], 'no phone of that name is in use');
  assert.deepEqual(ends(pc, row('used', { name: 'S23', mark: undefined, linkedAt: T + 3 * DAY }), left()), [], 'and none whose mark is known');
  assert.deepEqual(ends({ ...pc, addedAt: T + 2 * DAY }, used, left()), [], 'a PC that came later does not know what linked before');
  assert.deepEqual(ends(used, left()), [], 'nor one that does not find itself in the list');
});

test('a row that is in use stays', () => {
  const used = row('used', { addedAt: T + DAY, linkedAt: T + 3 * DAY, online: true });
  assert.deepEqual(ends(used, row('both', { online: true, linkedAt: T + 3 * DAY })), [], 'both linked now');
  assert.deepEqual(ends(used, row('me', { self: true })), [], 'this PC itself');
  assert.deepEqual(ends(used, row('since', { linkedAt: T + 2 * DAY })), [], 'it went on linking long after the other one was made');
  assert.deepEqual(ends(used, row('since', { seenAt: T + 2 * DAY })), [], 'also where only its last sight is known');
  assert.deepEqual(ends(used, row('settling', { linkedAt: T + DAY + SETTLE_MS })), ['settling>used'], 'a phone may still finish on its old link');
});

test('a dead link noticed late never ends the entry the phone uses', () => {
  const [MINUTE, HOUR] = [60_000, 3_600_000];
  const first = (extra: Partial<TwinRow>) => row('first', { saidAt: T, ...extra });
  const used = (extra: Partial<TwinRow> = {}) => row('used', { addedAt: T + 4 * MINUTE, saidAt: T + 4 * MINUTE, linkedAt: T + 8 * MINUTE, ...extra });
  assert.deepEqual(ends(first({ linkedAt: T + 30 * MINUTE }), used()), [], 'the older one carries the later stamp');
  assert.deepEqual(ends(first({ linkedAt: T + 30 * MINUTE, online: true }), used()), [], 'or still looks linked');
  assert.deepEqual(ends(first({ linkedAt: T + 30 * MINUTE }), used({ addedAt: T - MINUTE })), [], 'also where the clock of the PC that let the newer one in is behind');
  assert.deepEqual(ends(first({ linkedAt: T + 30 * MINUTE, addedAt: T + HOUR }), used()), [], 'or that of the other one is ahead');
  assert.deepEqual(ends(first({ linkedAt: T, seenAt: T + 5 * MINUTE }), used()), ['first>used'], 'by when its link began it is the one that goes');
});

test('two PCs from one copied disk go on linking and stay two; a PC set up again is one', () => {
  const pc = (key: string, extra: Partial<TwinRow>) => row(key, { kind: 'pc', ...extra });
  assert.deepEqual(ends(pc('one', { linkedAt: T + DAY + 1 }), pc('two', { addedAt: T + DAY, linkedAt: T + DAY + 2 })), []);
  assert.deepEqual(ends(pc('one', { linkedAt: T + DAY }), pc('two', { addedAt: T + 2 * DAY, linkedAt: T + 2 * DAY })), ['one>two']);
});
