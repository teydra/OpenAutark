// 7.1.35: a person sits in a call with two devices and presses Join on one of them again, at another PC. For a moment that one
// is on its way: out at its old PC, not yet in by the new one. End on the other device takes along the quiet ones that sit in
// the call (quiet-out.ts), but never this one: its person pressed Join on it since. A call of two waits for it one grace, and in
// every call it comes in, in whatever order the notes of the two PCs arrive.
// Owns: these assertions only. Never: a device that moves alone (moved-away.test.ts), quiet devices that stay (quiet-out.test.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { soundLeg } from '../../../src/shared/model/call-audio.ts';
import { AVA, AVA_LEG, HANDSET_2, HANDSET_3, KINDS, ON_AVA2, ON_AVA3, ON_BEN, ON_BEN2, PHONE_1, PHONE_2, setup } from './away-stage.ts';

/** Ben's tablet sits in the call quiet beside his phone, which has his sound. */
const TABLET = { ...ON_BEN, participant: 'device:tablet', name: 'tablet', stay: 'tablet-1' };
const TABLET_2 = { ...TABLET, pc: 'dev_ben2', stay: 'tablet-2' };
const TABLET_LEG = 'dev_ben/device:tablet', TABLET_2_LEG = 'dev_ben2/device:tablet';
const HANG_UP = { left: true, hungUp: true } as const;
type Setup = ReturnType<typeof setup>;
/** The PC the tablet left says so. */
const tabletMoves = (h: Setup) => h.note({ ...TABLET, next: TABLET_2.stay }, { left: true });
/** What the PC the tablet is on now tells when he presses Join there: its join, then the end of the stay before. */
const tabletJoins = (h: Setup, from: string) => { h.note(TABLET_2, { handoff: { from } }); h.note({ ...TABLET_2, stay: TABLET.stay, next: TABLET_2.stay }, HANG_UP); };

/** Two ways to leave with the other device on its way to another PC: Ava's window, which holds the call, or Ben's phone by its note. */
const MOVES: ReadonlyArray<{ who: string; moves: (h: Setup) => void; ends: (h: Setup) => void; comes: { pc: string }; leg: string; left: string[] }> = [
  { who: 'Ava at the holder', moves: (h) => { h.note(ON_AVA2); h.note({ ...ON_AVA2, next: 'handset-2' }, { left: true }); }, ends: (h) => h.log.end(h.callId, 'pc'), comes: { ...ON_AVA3, stay: 'handset-2' } as { pc: string }, leg: HANDSET_3, left: [PHONE_1] },
  { who: 'Ben by a note', moves: (h) => { h.note(TABLET); tabletMoves(h); }, ends: (h) => { h.note(ON_BEN, HANG_UP); }, comes: TABLET_2, leg: TABLET_2_LEG, left: [AVA_LEG] },
];

test('7.1.35: End while the person’s other device is on its way to the PC they pressed Join at: every call waits for it, and it comes in', (t) => {
  for (const kind of KINDS) for (const { who, moves, ends, comes, leg, left } of MOVES) {
    const h = setup(t, kind), said = `${kind}, ${who}`;
    moves(h);
    h.pass(5);
    ends(h);
    assert.deepEqual([h.over(), h.legs()], [false, left], said);
    h.pass(20);
    h.note(comes);
    h.pass(120);
    assert.deepEqual([h.over(), h.legs()], [false, [...left, leg]], said);
  }
});

test('7.1.35: it never comes in: the other person’s call goes on as after a lost connection, and End on it still ends a call of two', (t) => {
  for (const { who, moves, ends, comes, left } of MOVES) {
    const h = setup(t, 'two');
    moves(h);
    ends(h);
    h.pass(120);
    assert.deepEqual([h.over(), h.legs()], [false, left], who);
    h.note(comes, HANG_UP);
    assert.deepEqual([h.over(), h.record().lost], [true, undefined], who);
  }
});

test('7.1.35: End on the quiet device while the one with the sound moves, also twice: the call of two waits for it', (t) => {
  for (const twice of [false, true]) {
    const h = setup(t, 'two');
    h.note(TABLET);
    h.moved();
    if (twice) h.note({ ...ON_BEN2, next: 'phone-3' }, { left: true });
    h.note(TABLET, HANG_UP);
    assert.equal(h.over(), false);
    h.note(twice ? { ...ON_BEN, stay: 'phone-3' } : ON_BEN2);
    h.pass(120);
    assert.deepEqual([h.over(), h.legs()], [false, [AVA_LEG, twice ? PHONE_1 : PHONE_2]]);
  }
});

test('7.1.35: both devices are on their way and End comes on the quiet one: the call of two waits for the one with the sound', (t) => {
  for (const first of ['phone', 'tablet']) {
    const h = setup(t, 'two');
    h.note(TABLET);
    if (first === 'phone') h.moved();
    tabletMoves(h);
    if (first === 'tablet') h.moved();
    h.note(TABLET_2, HANG_UP);
    assert.equal(h.over(), false, `the ${first} left first`);
    h.note(ON_BEN2);
    h.pass(120);
    assert.deepEqual([h.over(), h.legs()], [false, [AVA_LEG, PHONE_2]], `the ${first} left first`);
  }
});

test('7.1.35: his phone loses its link, and he presses End on it later: the tablet he pressed Join on at another PC stays in', (t) => {
  for (const kind of KINDS) for (const moves of ['before', 'after', 'twice']) for (const there of [false, true]) {
    const h = setup(t, kind), next = moves === 'twice' ? { ...TABLET, stay: 'tablet-3' } : TABLET_2, said = `${kind}, the tablet moves ${moves}${there ? ' and is there' : ''}`;
    h.note(TABLET);
    if (moves === 'before') tabletMoves(h);
    h.note({ ...ON_BEN, stay: undefined }, { left: true });
    if (moves !== 'before') tabletMoves(h);
    if (moves === 'twice') h.note({ ...TABLET_2, next: next.stay }, { left: true });
    if (there) h.note(next);
    h.note({ ...ON_BEN, ...(moves === 'before' ? {} : { along: [TABLET.stay] }) }, HANG_UP);
    assert.equal(h.over(), false, said);
    if (!there) h.note(next);
    h.pass(120);
    assert.deepEqual([h.over(), h.legs()], [false, [AVA_LEG, moves === 'twice' ? TABLET_LEG : TABLET_2_LEG]], said);
  }
});

/** He pressed Join on the tablet at his other PC, then End on the phone; the notes come in the orders the two PCs can bring them. */
const PRESSED: ReadonlyArray<{ what: string; run: (h: Setup) => void }> = [
  { what: 'the phone had lost its link', run: (h) => { h.note({ ...ON_BEN, stay: undefined }, { left: true }); tabletJoins(h, TABLET_LEG); h.note({ ...ON_BEN, along: [TABLET.stay] }, HANG_UP); } },
  { what: 'the phone was on its way', run: (h) => { h.moved(); tabletJoins(h, TABLET_LEG); h.note(ON_BEN2, HANG_UP); } },
  { what: 'the old PC’s word came before the new PC’s join', run: (h) => { tabletMoves(h); h.note(ON_BEN, HANG_UP); h.note(TABLET_2, { handoff: { from: PHONE_1 } }); } },
];
test('7.1.35: he talks on with the tablet after a press of Join on it: End on the phone never throws it out', (t) => {
  for (const kind of KINDS) for (const { what, run } of PRESSED) {
    const h = setup(t, kind), said = `${kind}: ${what}`;
    h.note(TABLET);
    run(h);
    assert.deepEqual([h.over(), h.legs()], [false, [AVA_LEG, TABLET_2_LEG]], said);
    h.pass(120);
    assert.deepEqual([h.over(), h.legs()], [false, [AVA_LEG, TABLET_2_LEG]], said);
    h.note(TABLET_2, HANG_UP);
    assert.equal(h.over(), kind === 'two', `${said}, then End on the tablet`);
  }
});

test('End after the holder lost its link: its other device pressed Join elsewhere, so the call still waits for it', (t) => {
  const h = setup(t, 'two');
  h.note(ON_AVA2);
  h.note({ ...ON_AVA2, next: 'handset-2' }, { left: true });
  h.log.end(h.callId, AVA.key, true);
  assert.equal(h.record().holderOut, true);
  h.log.hangUp(h.callId, AVA.key, AVA.stay, undefined, AVA);
  h.note({ ...ON_AVA3, stay: 'handset-2' });
  assert.deepEqual([h.over(), h.legs()], [false, [PHONE_1, HANDSET_3]]);
});

test('End after the holder lost its link while Ben moved: only the quiet stay beside it at the loss goes too', (t) => {
  for (const kind of KINDS) for (const again of [false, true]) {
    const h = setup(t, kind);
    h.note(ON_AVA2);
    h.moved(); // while waiting for Ben this PC keeps the call, not the handset's PC
    h.log.end(h.callId, AVA.key, true);
    assert.equal(h.record().holderOut, true);
    if (again) h.note({ ...ON_AVA2, stay: 'handset-again' });
    h.log.hangUp(h.callId, AVA.key, AVA.stay, undefined, AVA);
    const stays = again || kind === 'room';
    assert.equal(h.over(), !stays && kind === 'two', kind);
    assert.equal(h.record().out?.includes(ON_AVA2.stay) ?? false, !stays, kind);
    if (!h.over()) {
      h.note(ON_BEN2);
      assert.deepEqual(h.legs(), stays ? [HANDSET_2, PHONE_2] : [PHONE_2], kind);
    }
  }
});

test('the tablet took the sound and hung up: a quiet retry of the lost start through another PC cannot join the phone again', (t) => {
  for (const before of [true, false]) {
    const h = setup(t, 'group'), retry = { ...ON_BEN2, stay: ON_BEN.stay };
    h.note(TABLET, { handoff: { from: PHONE_1 } });
    assert.equal(soundLeg(h.record(), ON_BEN.personId), TABLET_LEG);
    if (before) h.note(retry);
    h.note(TABLET, HANG_UP);
    if (!before) h.note(retry);
    assert.deepEqual(h.legs(), [AVA_LEG]);
    assert.ok(h.record().out?.includes(ON_BEN.stay));
    h.note(ON_BEN2); // a new tap
    assert.deepEqual(h.legs(), [AVA_LEG, PHONE_2]);
  }
});

test('the sound moves to the newest of two devices left behind: End there takes the quiet one too, never the moving phone', (t) => {
  const window = { ...ON_BEN, participant: 'device:pc', name: 'window', stay: 'window' };
  const leg = 'dev_ben/device:pc';
  for (const kind of KINDS) for (const loud of [true, false]) {
    const h = setup(t, kind);
    h.note(TABLET);
    h.note(window);
    h.moved();
    assert.equal(soundLeg(h.record(), ON_BEN.personId), leg);
    h.note(loud ? window : TABLET, HANG_UP);
    const left = loud ? (kind === 'room' ? [TABLET_LEG] : []) : [leg];
    assert.deepEqual([h.over(), h.legs()], [false, [AVA_LEG, ...left]]);
    h.note(ON_BEN2);
    assert.deepEqual(h.legs(), [AVA_LEG, ...left, PHONE_2]);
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
    h.note(ON_BEN2, HANG_UP);
    assert.equal(h.over(), false, said);
    h.note(TABLET_2);
    h.pass(120);
    assert.deepEqual([h.over(), h.legs()], [false, [AVA_LEG, TABLET_2_LEG]], said);
  }
});
