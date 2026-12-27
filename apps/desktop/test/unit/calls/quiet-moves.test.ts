// 7.1.35: a person sits in a call with two devices, and the quiet one is on its way to another PC when they press End. In a call
// of people it leaves with its person, as a quiet device that is in does (quiet-out.ts); in a room each device leaves alone.
// Owns: these assertions only. Never: a device that moves alone (moved-away.test.ts), quiet devices that stay (quiet-out.test.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AVA_LEG, HANDSET_3, ON_AVA2, ON_AVA3, ON_BEN, ON_BEN2, PHONE_1, PHONE_2, setup } from './away-stage.ts';

/** Ben's tablet sits in the call quiet beside his phone, which has his sound. */
const TABLET = { ...ON_BEN, participant: 'device:tablet', name: 'tablet', stay: 'tablet-1' };
const TABLET_2 = { ...TABLET, pc: 'dev_ben2', stay: 'tablet-2' };
type Setup = ReturnType<typeof setup>;
/** Two ways to leave with a quiet device on its way to another PC: Ava's window, which holds the call, or Ben's phone by its note. */
const QUIET_MOVES: ReadonlyArray<{ who: string; moves: (h: Setup) => void; ends: (h: Setup) => void; comes: { pc: string }; leg: string; left: string[] }> = [
  { who: 'Ava at the holder', moves: (h) => { h.note(ON_AVA2); h.note({ ...ON_AVA2, next: 'handset-2' }, { left: true }); }, ends: (h) => h.log.end(h.callId, 'pc'), comes: { ...ON_AVA3, stay: 'handset-2' } as { pc: string }, leg: HANDSET_3, left: [PHONE_1] },
  { who: 'Ben by a note', moves: (h) => { h.note(TABLET); h.note({ ...TABLET, next: TABLET_2.stay }, { left: true }); }, ends: (h) => { h.note(ON_BEN, { left: true, hungUp: true }); }, comes: TABLET_2, leg: 'dev_ben2/device:tablet', left: [AVA_LEG] },
];

test('7.1.35: End while the person’s own quiet device moves to another PC: a call of two is over at once', (t) => {
  for (const { who, moves, ends } of QUIET_MOVES) {
    const h = setup(t, 'two');
    moves(h);
    h.pass(5);
    ends(h);
    assert.deepEqual([h.over(), h.record().lost], [true, undefined], who);
  }
});

test('7.1.35: the same in a group: the call goes on for the others, and the quiet device that arrives late is not in again', (t) => {
  for (const { who, moves, ends, comes, left } of QUIET_MOVES) {
    const h = setup(t, 'group');
    moves(h);
    ends(h);
    assert.deepEqual([h.over(), h.legs()], [false, left], who);
    h.note(comes);
    h.pass(120);
    assert.deepEqual([h.over(), h.legs()], [false, left], who);
  }
});

test('7.1.35: in a room every device leaves alone: the quiet one on its way still comes in', (t) => {
  for (const { who, moves, ends, comes, leg, left } of QUIET_MOVES) {
    const h = setup(t, 'room');
    moves(h);
    ends(h);
    h.pass(5);
    h.note(comes);
    h.pass(120);
    assert.deepEqual([h.over(), h.legs()], [false, [...left, leg]], who);
  }
});

test('7.1.35: End on the quiet device while the one with the sound moves, also twice: the call of two waits for it', (t) => {
  for (const twice of [false, true]) {
    const h = setup(t, 'two');
    h.note(TABLET);
    h.moved();
    if (twice) h.note({ ...ON_BEN2, next: 'phone-3' }, { left: true });
    h.note(TABLET, { left: true, hungUp: true });
    assert.equal(h.over(), false);
    h.note(twice ? { ...ON_BEN, stay: 'phone-3' } : ON_BEN2);
    h.pass(120);
    assert.deepEqual([h.over(), h.legs()], [false, [AVA_LEG, twice ? PHONE_1 : PHONE_2]]);
  }
});

test('7.1.35: his phone loses its link and he presses End on it later, while his quiet tablet moves: it leaves with him', (t) => {
  for (const kind of ['two', 'group'] as const) for (const moves of ['before', 'after', 'twice']) {
    const h = setup(t, kind);
    h.note(TABLET);
    const move = () => h.note({ ...TABLET, next: TABLET_2.stay }, { left: true });
    if (moves === 'before') move();
    h.note({ ...ON_BEN, stay: undefined }, { left: true });
    if (moves !== 'before') move();
    if (moves === 'twice') h.note({ ...TABLET_2, next: 'tablet-3' }, { left: true });
    h.note({ ...ON_BEN, ...(moves === 'before' ? {} : { along: [TABLET.stay] }) }, { left: true, hungUp: true });
    assert.equal(h.over(), kind === 'two', `${kind}, the tablet moves ${moves}`);
    if (kind === 'two') continue;
    h.note(moves === 'twice' ? { ...TABLET, stay: 'tablet-3' } : TABLET_2);
    h.pass(120);
    assert.deepEqual([h.over(), h.legs()], [false, [AVA_LEG]], `the tablet moves ${moves}`);
  }
});
