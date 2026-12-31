// Which turns of the phone proof (join.mjs) count as cut off: a turn too many is excused only by a sudden end of the app beside it.
// Owns: these assertions only. Never: adb or an emulator (.github/workflows/phone-pc.yml has them).

import { test } from 'node:test';
import assert from 'node:assert/strict';

const { cutOff } = await import('../../../../android/tools/phonepc/stand-in.mjs');
const ends = [{ from: 100_000, to: 100_400 }];
const turn = (at: number, endedAt?: number) => ({ at, ended: endedAt !== undefined, endedAt });
const cut = (...turns: ReturnType<typeof turn>[]) => cutOff(turns, ends).length;

test('a turn without its last words was cut off', () => {
  assert.equal(cut(turn(90_000), turn(103_000, 104_000)), 1);
});

test('last words just before the app was ended were not kept: that turn was cut off too', () => {
  assert.equal(cut(turn(99_600, 99_800), turn(103_000, 104_000)), 1);
  assert.equal(cut(turn(99_900, 100_200), turn(103_000, 104_000)), 1);
});

test('a second turn with no such end beside the first is one too many', () => {
  assert.equal(cut(turn(80_000, 84_000), turn(103_000, 104_000)), 0, 'the first was over long before');
  assert.equal(cut(turn(98_000, 98_500), turn(99_000, 99_500)), 0, 'both before the end: only the last could be repeated by it, and nothing was');
  assert.equal(cut(turn(110_000, 111_000), turn(112_000, 113_000)), 0, 'both after it');
  assert.equal(cutOff([turn(99_600, 99_800), turn(103_000, 104_000)]).length, 0, 'nothing ended the app');
});

test('one turn just before that end that was kept is not counted away', () => {
  assert.equal(cut(turn(99_600, 99_800)), 0);
});
