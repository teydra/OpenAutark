// 5.1.33: a call ends properly when a PC is gone. A phone in it moves to another PC of its person, and that PC goes away before
// it could say that the phone joined there; or a PC leaves the company while a device of it is in the call. The PC that holds
// the call asks once more whether anybody is in, after the same grace a closed connection has (DROP_GRACE_MS). As much here
// is about the calls that must go on: a join that comes late but in time, a second move, the holder's device back.
// Synthetic people on one clock (away-stage.ts).
// Owns: these assertions only. Never: a move between two PCs that both answer (moved-late.test.ts, lost-holder.test.ts), a quiet device on its way (quiet-moves.test.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AVA, AVA_LEG, HANDSET_2, HANDSET_3, KINDS, ON_AVA2, ON_AVA3, ON_BEN, ON_BEN2, PHONE_1, PHONE_2, setup } from './away-stage.ts';

test('the phone moves to a PC that never tells of it, and nobody else is in: the call ends as a lost one after the grace, not before', (t) => {
  for (const kind of KINDS) {
    const h = setup(t, kind);
    h.avaOut();
    h.moved();
    assert.deepEqual([h.over(), h.legs()], [false, []], `${kind}: it waits for the other PC`);
    h.pass(29);
    assert.equal(h.over(), false, `${kind}: still in the grace`);
    h.pass(2);
    assert.deepEqual([h.over(), h.record().lost, h.log.running()], [true, true, []], `${kind}: nobody came`);
  }
});

test('7.1.35: the holder leaves during a move: the same call takes the phone, but only waits out the original grace', (t) => {
  for (const kind of KINDS) {
    for (const comes of [false, true]) {
      const h = setup(t, kind);
      h.moved();
      h.pass(15);
      h.avaOut();
      h.pass(14);
      assert.deepEqual([h.over(), h.legs()], [false, []], kind);
      if (comes) h.note(ON_BEN2);
      h.pass(2);
      if (comes) assert.deepEqual([h.over(), h.legs()], [false, [PHONE_2]], kind);
      else assert.deepEqual([h.over(), h.record().lost], [true, true], kind);
    }
  }
});

test('7.1.35: a hang-up in a call of two still ends it for the other person who is moving', (t) => {
  const h = setup(t, 'two');
  h.moved();
  h.log.end(h.callId, 'pc');
  assert.deepEqual([h.over(), h.record().lost], [true, undefined]);
});

test('7.1.35: the last device beside the holder leaves a group during a move: the phone can still come in', (t) => {
  const h = setup(t, 'group');
  h.avaOut();
  h.note(ON_AVA2);
  h.moved();
  h.note(ON_AVA2, { left: true, hungUp: true });
  assert.deepEqual([h.over(), h.legs()], [false, []]);
  h.pass(28);
  h.note(ON_BEN2);
  h.pass(32);
  assert.deepEqual([h.over(), h.legs()], [false, [PHONE_2]]);
});

test('7.1.35: the holder and its reachable second PC both leave during a move: keep the original deadline', (t) => {
  for (const comes of [false, true]) {
    const h = setup(t, 'room');
    h.note(ON_AVA2);
    h.moved();
    h.pass(10);
    h.avaOut();
    h.pass(5);
    h.note(ON_AVA2, { left: true, hungUp: true });
    h.pass(14);
    assert.deepEqual([h.over(), h.legs()], [false, []]);
    if (comes) h.note(ON_BEN2);
    h.pass(2);
    if (comes) assert.deepEqual([h.over(), h.legs()], [false, [PHONE_2]]);
    else assert.deepEqual([h.over(), h.record().lost], [true, true]);
  }
});

test('7.1.35: the same move comes again by the sync: no new grace', (t) => {
  const h = setup(t, 'group');
  h.avaOut();
  h.moved();
  h.pass(20);
  h.replay();
  h.pass(9);
  assert.equal(h.over(), false);
  h.pass(2);
  assert.deepEqual([h.over(), h.record().lost], [true, true]);
});

test('7.1.35: a late hang-up on Ben’s other device counts his moving phone only within the grace', (t) => {
  for (const during of [true, false]) {
    const h = setup(t, 'two');
    const tablet = { ...ON_BEN, participant: 'device:tablet', stay: 'tablet-1' };
    h.note(tablet);
    h.note({ ...tablet, stay: undefined }, { left: true }); // lost the connection
    assert.deepEqual(h.legs(), [AVA_LEG, PHONE_1]);
    h.moved();
    h.pass(during ? 15 : 40);
    h.note(tablet, { left: true, hungUp: true });
    assert.deepEqual([h.over(), h.record().lost], [!during, undefined]);
    if (during) {
      h.note(ON_BEN2);
      h.pass(40);
      assert.deepEqual([h.over(), h.legs()], [false, [AVA_LEG, PHONE_2]]);
    }
  }
});

test('the phone moves on twice and the last PC is silent: the grace counts from the last move', (t) => {
  const h = setup(t, 'group');
  h.avaOut();
  h.moved();
  h.pass(10);
  h.note(ON_BEN2);
  h.pass(15);
  h.note({ ...ON_BEN2, next: 'phone-3' }, { left: true });
  h.pass(20);
  assert.equal(h.over(), false, 'the first move is long over');
  h.pass(11);
  assert.deepEqual([h.over(), h.record().lost], [true, true]);
});

test('goes on: two moves close to each other, and the second join comes in its own time', (t) => {
  const h = setup(t, 'group');
  h.avaOut();
  h.moved();
  h.pass(10);
  h.note(ON_BEN2);
  h.pass(15);
  h.note({ ...ON_BEN2, next: 'phone-3' }, { left: true });
  h.pass(25);
  h.note({ ...ON_BEN, stay: 'phone-3' });
  h.pass(120);
  assert.deepEqual([h.over(), h.legs()], [false, [PHONE_1]]);
});

test('goes on: the PC between two moves never told of the join, and the phone comes in by its last PC', (t) => {
  const h = setup(t, 'group');
  h.avaOut();
  h.moved();
  h.pass(20);
  h.note({ ...ON_BEN2, next: 'phone-3' }, { left: true });
  h.pass(25);
  assert.equal(h.over(), false, 'the grace counts from the word of the second move');
  h.note({ ...ON_BEN, stay: 'phone-3' });
  h.pass(120);
  assert.deepEqual([h.over(), h.legs()], [false, [PHONE_1]]);
});

test('the word that the phone moved on counts only when it comes once more: the call ends after the grace all the same', (t) => {
  const h = setup(t, 'group');
  h.moved();
  const again = h.toldAgain();
  h.avaOut();
  h.pass(60);
  assert.deepEqual([h.over(), h.legs()], [false, [PHONE_1]], 'by its row he is in');
  again();
  assert.deepEqual([h.over(), h.legs()], [false, []]);
  h.pass(31);
  assert.deepEqual([h.over(), h.record().lost], [true, true]);
});

test('goes on: the join comes late but in time, after a short loss of the link; his hang-up ends it later, not as a lost one', (t) => {
  for (const kind of KINDS) {
    const h = setup(t, kind);
    h.avaOut();
    h.offline('dev_ben2');
    h.moved();
    h.pass(29);
    h.note(ON_BEN2);
    h.pass(120);
    assert.deepEqual([h.over(), h.legs()], [false, [PHONE_2]], kind);
    h.note(ON_BEN2, { left: true, hungUp: true });
    assert.deepEqual([h.over(), h.record().lost], [true, undefined], kind);
  }
});

test('goes on: Ava is back at the PC while it waits', (t) => {
  for (const kind of KINDS) {
    const h = setup(t, kind);
    h.avaOut();
    h.moved();
    h.pass(20);
    h.log.start(h.chat.id, { ...AVA, stay: 'ava-back' }, undefined, h.callId);
    h.pass(120);
    assert.deepEqual([h.over(), h.legs()], [false, [AVA_LEG]], kind);
  }
});

test('goes on: Ava is in all the time and only his phone does not come', (t) => {
  for (const kind of KINDS) {
    const h = setup(t, kind);
    h.moved();
    h.pass(120);
    assert.deepEqual([h.over(), h.legs()], [false, [AVA_LEG]], kind);
  }
});

test('he hangs up on the new PC before its join came: the call of two is over at once, and by a hang-up', (t) => {
  const h = setup(t, 'two');
  h.moved();
  h.pass(5);
  h.note(ON_BEN2, { left: true, hungUp: true });
  assert.deepEqual([h.over(), h.record().lost], [true, undefined], 'also for Ava, who is still in');
  const at = h.record().endedAt;
  h.pass(120);
  assert.deepEqual([h.record().endedAt, h.record().lost], [at, undefined], 'nothing ends it again');
});

test('goes on: the first PC says a hang-up of the stay he moved on from, while his phone is on its way to the next', (t) => {
  for (const out of [false, true]) {
    const h = setup(t, 'two');
    if (out) h.avaOut();
    h.moved();
    h.pass(5);
    h.note(ON_BEN, { left: true, hungUp: true });
    assert.equal(h.over(), false, 'he is still coming');
    h.pass(15);
    h.note(ON_BEN2);
    h.pass(120);
    assert.deepEqual([h.over(), h.legs()], [false, out ? [PHONE_2] : [AVA_LEG, PHONE_2]]);
  }
});

test('he hangs up on the new PC after the grace, its join never came: the call of two ends for Ava too, and by a hang-up', (t) => {
  const h = setup(t, 'two');
  h.moved();
  h.pass(40);
  assert.equal(h.over(), false, 'Ava is in');
  h.note(ON_BEN2, { left: true, hungUp: true });
  assert.deepEqual([h.over(), h.record().lost], [true, undefined]);
});

test('a PC leaves the company with his phone in the call: the phone is out, and Ava\'s call goes on', (t) => {
  for (const kind of KINDS) {
    const h = setup(t, kind);
    h.removed('dev_ben');
    assert.deepEqual([h.over(), h.legs()], [false, [AVA_LEG]], kind);
    h.pass(120);
    assert.equal(h.over(), false, kind);
  }
});

test('a PC leaves the company with the last phone of the call: it ends as a lost one after the grace', (t) => {
  for (const kind of KINDS) {
    const h = setup(t, kind);
    h.avaOut();
    h.removed('dev_ben');
    h.pass(29);
    assert.equal(h.over(), false, `${kind}: the phone may come by another PC`);
    h.pass(2);
    assert.deepEqual([h.over(), h.record().lost, h.log.running()], [true, true, []], kind);
  }
});

test('the phone came in by his other PC in time, and that PC leaves the company: a whole grace counts from then', (t) => {
  const h = setup(t, 'group');
  h.avaOut();
  h.moved();
  h.pass(10);
  h.note(ON_BEN2);
  h.pass(10);
  h.removed('dev_ben2');
  h.pass(29);
  assert.equal(h.over(), false);
  h.pass(2);
  assert.deepEqual([h.over(), h.record().lost], [true, true]);
});

test('goes on: the phone comes back by his other PC after its PC left the company', (t) => {
  const h = setup(t, 'group');
  h.avaOut();
  h.removed('dev_ben');
  h.pass(25);
  h.note(ON_BEN2);
  h.pass(120);
  assert.equal(h.over(), false);
  assert.ok(h.legs().includes(PHONE_2));
});

test('goes on: the PC his phone moved away from leaves the company, or the PC his phone is on is only offline', (t) => {
  const left = setup(t, 'group');
  left.avaOut();
  left.moved();
  left.note(ON_BEN2);
  left.removed('dev_ben');
  left.pass(120);
  assert.deepEqual([left.over(), left.legs()], [false, [PHONE_2]]);

  const offline = setup(t, 'group');
  offline.avaOut();
  offline.offline('dev_ben');
  offline.pass(120);
  assert.deepEqual([offline.over(), offline.legs()], [false, [PHONE_1]]);
});

test('a join from before its PC left the company comes late through another PC: nobody is in by it, and the call ends with the last one who is', (t) => {
  const h = setup(t, 'group');
  h.avaOut();
  h.removed('dev_ava3');
  h.synced('dev_ava2', ON_AVA3);
  assert.deepEqual(h.legs(), [PHONE_1]);
  assert.ok(!h.seen.has(HANDSET_3), 'no screen showed it for a moment');
  h.note(ON_BEN, { left: true, hungUp: true });
  h.pass(31);
  assert.equal(h.over(), true);
});

test('goes on: the same join while its PC is in the company, and one about a PC that has no link here', (t) => {
  const h = setup(t, 'group');
  h.synced('dev_ava2', ON_AVA3);
  assert.deepEqual(h.legs(), [AVA_LEG, PHONE_1, HANDSET_3]);
  const far = setup(t, 'group');
  far.synced('dev_ava2', { ...ON_AVA3, pc: 'dev_far' });
  assert.deepEqual(far.legs(), [AVA_LEG, PHONE_1, 'dev_far/device:handset']);
});

test('a move from before its PC left the company comes late through another PC: the phone is not in by the PC that is gone', (t) => {
  const h = setup(t, 'two');
  h.synced('dev_ava2', ON_AVA2);
  assert.deepEqual(h.legs(), [AVA_LEG, PHONE_1, HANDSET_2]);
  h.removed('dev_ava3');
  h.synced('dev_ava2', { ...ON_AVA3, next: 'handset-2' }, { left: true, hungUp: true });
  assert.ok(!h.legs().includes(HANDSET_3), h.legs().join(', '));
  h.pass(120);
  assert.equal(h.over(), false, 'Ava and Ben are still in');
});
