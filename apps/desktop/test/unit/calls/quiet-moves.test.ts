// 7.1.35: a person sits in a call with two devices, and the quiet one is on its way to another PC when they press End. In a call
// of people it leaves with its person, as a quiet device that is in does (quiet-out.ts); in a room each device leaves alone.
// The one with the sound can be on its way too, alone or with the quiet one, and End can come before it is in by its next PC.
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

const tabletMoves = (h: Setup) => h.note({ ...TABLET, next: TABLET_2.stay }, { left: true });
const ON_BEN3 = { ...ON_BEN, stay: 'phone-3' };
/** Ben's phone, which has his sound, is on its way to another PC. What his tablet did by then, and by which stay it is in: none, it is on its way as well. */
const PHONE_MOVES: ReadonlyArray<{ what: string; moves: (h: Setup) => void; there?: { pc: string }; tablet?: string }> = [
  { what: 'the tablet left before it', moves: (h) => { tabletMoves(h); h.moved(); } },
  { what: 'the tablet left after it', moves: (h) => { h.moved(); tabletMoves(h); } },
  { what: 'the tablet left between its two moves', moves: (h) => { h.moved(); tabletMoves(h); h.note({ ...ON_BEN2, next: ON_BEN3.stay }, { left: true }); }, there: ON_BEN3 },
  { what: 'the tablet sits in the call', moves: (h) => { h.moved(); }, tablet: 'dev_ben/device:tablet' },
  { what: 'the tablet left before it and is there', moves: (h) => { tabletMoves(h); h.moved(); h.note(TABLET_2); }, tablet: 'dev_ben2/device:tablet' },
  { what: 'the tablet left after it and is there', moves: (h) => { h.moved(); tabletMoves(h); h.note(TABLET_2); }, tablet: 'dev_ben2/device:tablet' },
];

test('7.1.35: End on the device with the sound before it is in by its next PC: the quiet one leaves too, wherever it is', (t) => {
  for (const kind of ['two', 'group', 'room'] as const) for (const { what, moves, there = ON_BEN2, tablet } of PHONE_MOVES) {
    const h = setup(t, kind), said = `${kind}: ${what}`;
    h.note(TABLET);
    moves(h);
    h.pass(5);
    h.note(there, { left: true, hungUp: true });
    assert.equal(h.over(), kind === 'two', said);
    if (kind === 'two') continue;
    h.note(there);
    if (!tablet) h.note(TABLET_2);
    h.pass(120);
    assert.deepEqual([h.over(), h.legs()], [false, kind === 'room' ? [AVA_LEG, tablet ?? 'dev_ben2/device:tablet'] : [AVA_LEG]], said);
  }
});

test('7.1.35: the device with the sound left first and is in again, the quiet one is still on its way: End takes it along', (t) => {
  for (const kind of ['two', 'group'] as const) {
    const h = setup(t, kind);
    h.note(TABLET);
    h.moved();
    tabletMoves(h);
    h.note(ON_BEN2);
    h.note(ON_BEN2, { left: true, hungUp: true });
    assert.equal(h.over(), kind === 'two', kind);
    if (kind === 'two') continue;
    h.note(TABLET_2);
    h.pass(120);
    assert.deepEqual([h.over(), h.legs()], [false, [AVA_LEG]]);
  }
});

/** The same tablet after a new press of Join on it: another stay. */
const TABLET_AGAIN = { ...TABLET, stay: 'tablet-1b' };
test('7.1.35: he pressed Join on the tablet after his phone had left, then it moves too: End on the phone leaves it in', (t) => {
  for (const kind of ['two', 'group'] as const) for (const before of [false, true]) for (const there of [false, true]) {
    const h = setup(t, kind), said = `${kind}, the tablet was ${before ? 'in quiet' : 'not in'} before, the phone is ${there ? 'there' : 'on its way'}`;
    if (before) h.note(TABLET);
    h.moved();
    const joined = before ? TABLET_AGAIN : TABLET;
    h.note(joined);
    h.note({ ...joined, next: TABLET_2.stay }, { left: true });
    if (there) h.note(ON_BEN2);
    h.note(ON_BEN2, { left: true, hungUp: true });
    assert.equal(h.over(), false, said);
    h.note(TABLET_2);
    h.pass(120);
    assert.deepEqual([h.over(), h.legs()], [false, [AVA_LEG, 'dev_ben2/device:tablet']], said);
  }
});

test('7.1.35: the quiet device holds the call, and End comes on the one with the sound before it is in by its next PC', (t) => {
  for (const kind of ['two', 'group', 'room'] as const) {
    const h = setup(t, kind), there = { ...ON_AVA3, stay: 'handset-2' };
    h.note(ON_AVA2, { handoff: { from: AVA_LEG } });
    h.note({ ...ON_AVA2, next: there.stay }, { left: true });
    h.note(there, { left: true, hungUp: true });
    assert.equal(h.over(), kind === 'two', kind);
    if (kind !== 'two') assert.deepEqual(h.legs(), kind === 'room' ? [AVA_LEG, PHONE_1] : [PHONE_1], kind);
  }
});

test('7.1.35: both devices are on their way and End comes on the quiet one: the call of two waits for the one with the sound', (t) => {
  for (const first of ['phone', 'tablet']) {
    const h = setup(t, 'two');
    h.note(TABLET);
    if (first === 'phone') h.moved();
    tabletMoves(h);
    if (first === 'tablet') h.moved();
    h.note(TABLET_2, { left: true, hungUp: true });
    assert.equal(h.over(), false, `the ${first} left first`);
    h.note(ON_BEN2);
    h.pass(120);
    assert.deepEqual([h.over(), h.legs()], [false, [AVA_LEG, PHONE_2]], `the ${first} left first`);
  }
});

test('7.1.35: his phone loses its link and he presses End on it later, while his quiet tablet moves: it leaves with him', (t) => {
  for (const kind of ['two', 'group'] as const) for (const moves of ['before', 'after', 'twice']) for (const there of [false, true]) {
    const h = setup(t, kind), next = moves === 'twice' ? { ...TABLET, stay: 'tablet-3' } : TABLET_2, said = `${kind}, the tablet moves ${moves}${there ? ' and is there' : ''}`;
    h.note(TABLET);
    if (moves === 'before') tabletMoves(h);
    h.note({ ...ON_BEN, stay: undefined }, { left: true });
    if (moves !== 'before') tabletMoves(h);
    if (moves === 'twice') h.note({ ...TABLET_2, next: next.stay }, { left: true });
    if (there) h.note(next);
    h.note({ ...ON_BEN, ...(moves === 'before' ? {} : { along: [TABLET.stay] }) }, { left: true, hungUp: true });
    assert.equal(h.over(), kind === 'two', said);
    if (kind === 'two') continue;
    h.note(next);
    h.pass(120);
    assert.deepEqual([h.over(), h.legs()], [false, [AVA_LEG]], said);
  }
});
