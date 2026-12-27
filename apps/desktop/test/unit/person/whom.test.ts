// Whom a device keeps in touch with (person/whom.ts): everybody while there is room, and with more devices than the meeting
// server takes, still each of them again and again, so that a stolen device cannot crowd anybody out by letting in new keys.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import type { Look } from '../../../src/runtime/person/look.ts';
import { entryId } from '../../../src/runtime/person/line.ts';
import type { Notes } from '../../../src/runtime/person/notes.ts';
import { drawn, MOST, TURN_MS, whomOf } from '../../../src/runtime/person/whom.ts';
import { idOf, type Entry } from '../../../src/shared/person/index.ts';
import { add, key, listOf, open, remove, said, type Key } from './people.ts';

type Kept = ReturnType<Notes['read']>;
const kept = (more: Partial<Kept> = {}): Kept => ({ v: 1, cards: {}, agents: {}, heard: {}, told: {}, knows: {}, ...more });
const R = key('R');
const pub = (name: string): string => key(name).pub;
const look = (entries: readonly Entry[], me: string, seen: (entry: Entry) => number = () => 1): Look =>
  ({ is: 'in', me, root: R.pub, list: listOf(entries), days: new Map(entries.map((entry) => [idOf(entry), { seen: seen(entry), before: false }])) });
const names = (pins: { pub: string }[], of: string): string => [...of].filter((name) => pins.some((pin) => pin.pub === pub(name))).join('');

test('room for all: those that are in, then those that are out and have not heard it', () => {
  const entries = said('R:A A+B A+C A+D A-D');
  const whom = whomOf(look(entries, pub('A')), kept(), 0);
  assert.deepEqual([names(whom.pins, 'ABCD'), whom.pins.at(-1)!.pub, whom.next], ['BCD', pub('D'), undefined]);
  assert.deepEqual([...whom.there].sort(), ['A', 'B', 'C'].map(pub).sort());
  assert.equal(names(whomOf(look(entries, pub('A')), kept({ told: { [pub('D')]: 1 } }), 0).pins, 'ABCD'), 'BC', 'it has heard it');
});

test('a device that left tells those that do not know yet; one that was removed or is in no list has nobody', () => {
  const entries = said('R:A A+B A+C C!');
  const leaving = entryId(entries.at(-1)!);
  assert.equal(names(whomOf(look(entries, pub('C')), kept(), 0).pins, 'ABC'), 'AB');
  assert.equal(names(whomOf(look(entries, pub('C')), kept({ knows: { [leaving]: [pub('A')] } }), 0).pins, 'ABC'), 'B');
  assert.equal(names(whomOf(look(entries, pub('A')), kept(), 0).pins, 'ABC'), 'B', 'one that left by itself knows it');
  assert.deepEqual(whomOf(look(said('R:A A+B A+C A-C'), pub('C')), kept(), 0).pins, []);
  assert.deepEqual(whomOf({ is: 'none', days: new Map() }, kept(), 0), { me: '', fp: '', pins: [], there: new Set(), left: new Set() });
});

test('who left by itself is named beside the pins; one that was taken out as well is a pin until it has heard that', () => {
  const [left, both] = ['R:A A+B A+C C!', 'R:A A+B A+C C! A-C'].map((text) => whomOf(look(said(text), pub('A')), kept(), 0));
  assert.deepEqual([names(left.pins, 'ABC'), [...left.left]], ['B', [pub('C')]]);
  assert.deepEqual([names(both.pins, 'ABC'), [...both.left]], ['BC', []]);
  assert.deepEqual([...whomOf(look(said('R:A A+B A+C C!'), pub('C')), kept(), 0).left], [], 'the device that left names nobody');
});

/** Twenty devices known for long, the last of them stolen, and what it let in later: all the rest that one list can hold. */
function crowd() {
  const own = Array.from({ length: 20 }, (_, i) => key(`own ${i}`));
  const thief = own.at(-1)!;
  const his = Array.from({ length: 150 }, (_, i) => key(`his ${i}`));
  const [late, later] = [key('late'), key('later')];
  const entries = [open(R, own[0]!), ...own.slice(1).map((one) => add(R, own[0]!, one)), ...his.map((one) => add(R, thief, one)), add(R, own[0]!, late), add(R, own[0]!, later)];
  return { own, thief, his, late, later, entries };
}

test('a stolen device lets in 150 keys: the devices known before keep naming each other in every turn', () => {
  const { own, entries } = crowd();
  const known = new Set(own.map(({ pub: one }) => one));
  const seen = (entry: Entry) => 'key' in entry && known.has(entry.key) ? 1 : 2;
  for (const me of [own[0]!, own[7]!, own[18]!]) {
    const it = look(entries, me.pub, seen);
    for (let turn = 0; turn < 20; turn++) {
      const { pins, next } = whomOf(it, kept(), turn * TURN_MS + 5);
      assert.equal(pins.length, MOST);
      assert.equal(new Set(pins.map((pin) => pin.pub)).size, MOST, 'nobody twice');
      assert.equal(next, (turn + 1) * TURN_MS);
      for (const other of own) if (other !== me) assert.ok(pins.some((pin) => pin.pub === other.pub), `${other.name} in turn ${turn}`);
    }
  }
});

test('those that came later than all of these still meet every honest device and each other, both naming each other in the same turn', () => {
  const { own, late, later, entries } = crowd();
  const looks = new Map<Key, Look>([late, later, ...own].map((one) => [one, look(entries, one.pub, (entry) => 'key' in entry && [late.pub, later.pub].includes(entry.key) ? 3 : 1)]));
  const names = (one: Key, other: Key, turn: number): boolean => whomOf(looks.get(one)!, kept(), turn * TURN_MS).pins.some((pin) => pin.pub === other.pub);
  let longest = 0;
  for (const one of [later, ...own]) {
    let turn = 0;
    while (!(names(late, one, turn) && names(one, late, turn))) assert.ok(++turn < 144, `${one.name} does not meet it in a day`);
    longest = Math.max(longest, turn);
  }
  assert.ok(longest > 0, 'they had to wait for their turn, or this test shows nothing');
});

test('a removed device among so many still comes up, so it hears its removal', () => {
  const { own, his, entries } = crowd();
  const gone = [...entries, remove(R, own[0]!, [his[3]!])];
  const it = look(gone, own[0]!.pub);
  const turns = Array.from({ length: 144 }, (_, turn) => whomOf(it, kept(), turn * TURN_MS).pins.some((pin) => pin.pub === his[3]!.pub));
  assert.ok(turns.filter(Boolean).length > 5, 'several times in a day');
});

test('the draw is the same on both sides, on every kind of device', () => {
  assert.equal(drawn('b', 'a', 7), drawn('a', 'b', 7));
  assert.notEqual(drawn('a', 'b', 7), drawn('a', 'b', 8));
  assert.equal(drawn('b', 'a', 7), createHash('sha256').update('a\nb\n7').digest('hex'));
});
