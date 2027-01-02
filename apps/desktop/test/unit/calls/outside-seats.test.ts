// Several seats of one call in an outside meeting (CEO 2.1.2027: "für jede Person einzeln", the agents "alle in einem"): which
// seat brings whom, and who hears whom directly or through the meeting, so that nobody is heard twice or not at all.
// Owns: these rules. Never: a seat's start and end (outside-bridge.test.ts), sound (test/e2e).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { callHolder, type CallRecord } from '../../../src/shared/model/call.ts';
import { betweenLegs, carriedBy, ownSeat, seatOf } from '../../../src/shared/model/outside-seats.ts';

const leg = (pc: string, key: string, person?: string) => ({ pc, participant: `device:${key}`, name: key, ...(person ? { person } : {}) });
const ANNA = leg('dev_anna', 'pc', 'Anna'), ANNA_SEAT = leg('dev_anna', 'outside');
const CLEO = leg('dev_cleo', 'pc', 'Cleo'), CLEO_SEAT = leg('dev_cleo', 'outside');
const PHONE = leg('dev_cleo', 'dev_phone', 'Cleo');
const BEN = leg('dev_ben', 'pc', 'Ben'), BEN_SEAT = leg('dev_ben', 'outside');
const call = (...joined: CallRecord['joined'] & object): CallRecord => ({ id: 'call_1', startedAt: 1, lines: [], ...BEN, present: ['ag_ava'], joined });
const seat = (record: CallRecord, one: typeof BEN) => { const found = seatOf(record, one); return found && callHolder(found); };

test('a person goes with the seat of their own PC, everyone else with the one of the PC holding the call', () => {
  const record = call(BEN_SEAT, ANNA, ANNA_SEAT, CLEO, PHONE);
  assert.deepEqual([BEN, ANNA, CLEO, PHONE].map((one) => seat(record, one)), ['dev_ben/device:outside', 'dev_anna/device:outside', 'dev_ben/device:outside', 'dev_ben/device:outside']);
  assert.equal(seat(call(ANNA), ANNA), undefined, 'no seat, nobody is brought');
  assert.equal(seat(call(ANNA, ANNA_SEAT, CLEO), CLEO), 'dev_anna/device:outside', 'the holder has none: the one there is brings everyone');
});

test('without a seat, and with a single one, everyone hears everyone directly, as before', () => {
  for (const record of [call(ANNA, CLEO), call(BEN_SEAT, ANNA, CLEO)]) {
    for (const [a, b] of [[BEN, ANNA], [ANNA, CLEO], [CLEO, PHONE]] as const) assert.equal(betweenLegs(record, a, b), 'together');
  }
  assert.equal(betweenLegs(call(BEN_SEAT, ANNA), BEN_SEAT, ANNA), 'together', 'the seat with each of its people');
});

test('two people with seats of their own hear each other through the meeting only; each seat has only its own people', () => {
  const record = call(BEN_SEAT, ANNA, ANNA_SEAT, CLEO);
  assert.equal(betweenLegs(record, BEN, ANNA), 'away');
  assert.equal(betweenLegs(record, ANNA, CLEO), 'away', "the one the holder's seat brings");
  assert.equal(betweenLegs(record, BEN, CLEO), 'together', 'both with the same seat');
  assert.deepEqual([[BEN_SEAT, ANNA_SEAT], [BEN_SEAT, ANNA], [ANNA_SEAT, BEN], [ANNA_SEAT, CLEO]].map(([a, b]) => betweenLegs(record, a!, b!)), ['apart', 'apart', 'apart', 'apart']);
  assert.equal(betweenLegs(call(BEN_SEAT, ANNA, ANNA_SEAT, PHONE), ANNA, PHONE), 'apart', 'a phone would play it a second time');
});

test('every pair hears each other exactly once: directly, or through two different seats', () => {
  const people = [BEN, ANNA, CLEO, PHONE], seats = [BEN_SEAT, ANNA_SEAT, CLEO_SEAT];
  for (let set = 0; set < 8; set++) {
    const record = call(ANNA, CLEO, PHONE, ...seats.filter((_, at) => set & (1 << at)));
    for (const a of people) for (const b of people) {
      if (a === b) continue;
      const direct = betweenLegs(record, a, b) === 'together';
      const through = seat(record, a) !== undefined && seat(record, a) !== seat(record, b);
      assert.notEqual(direct, through, `${set}: ${callHolder(a)} and ${callHolder(b)}`);
    }
  }
});

test('the names of a seat: its own people, the agents only with the call', () => {
  const people = (record: CallRecord, me: typeof BEN) => { const { record: mine, agents } = carriedBy(record, me); return [...(mine.holderOut ? [] : [mine.person]), ...(mine.joined ?? []).map((one) => one.person), ...(agents ? ['agents'] : [])]; };
  const record = call(BEN_SEAT, ANNA, ANNA_SEAT, CLEO);
  assert.deepEqual(people(record, BEN_SEAT), ['Ben', 'Cleo', 'agents']);
  assert.deepEqual(people(record, ANNA_SEAT), ['Anna']);
  assert.deepEqual(people(call(BEN_SEAT, ANNA, CLEO), ANNA_SEAT), ['Anna'], 'before the meeting let it in');
  assert.deepEqual(people(call(ANNA), BEN_SEAT), ['Ben', 'Anna', 'agents'], 'the first of all');
});

test('the full picture goes to the seat of the same PC only', () => {
  assert.equal(ownSeat('dev_anna/device:pc', 'dev_anna/device:outside'), true);
  assert.equal(ownSeat('dev_anna/device:pc', 'dev_ben/device:outside'), false);
  assert.equal(ownSeat('dev_anna/device:pc', 'dev_anna/device:dev_phone'), false);
});
