// A person's device list (My ID, 23.12.2026): who is in, by the names of design 1.10. Every case is also given in every order
// (or many of them) and held against the design's model.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { begun, chainOf, finishOf, joined, MAX_ADDS, MAX_REMOVALS, MAX_REMOVALS_ALL, restored, roomIn, standingOf, type Entry, type Open } from '../../../src/shared/person/index.ts';
import { add, key, leave, listOf, model, names, namesOf, open, orders, randomFrom, remove, said, shuffled } from './people.ts';

const R = key('R');

/** `text` gives `expected`, in every order the entries can arrive. */
function gives(text: string, expected: string, why: string): void {
  const entries = said(text);
  assert.equal(names(listOf(entries)), expected, why);
  const [first, ...rest] = entries;
  for (const order of orders(rest, 60, randomFrom(7))) assert.equal(names(listOf([first, ...order])), expected, `${why}, in another order`);
  assert.equal(namesOf(model(entries)), expected, `${why}: the model says the same`);
}

test('Removals in any order: the same entries give the same list', () => {
  gives('R:A A+B A+C A+D B-A/CD', 'BCD', 'the first PC is sold, the rest stays');
  gives('R:A A+B A+C A+D B-C A-B', 'AD', 'the laptop that removed one is removed itself: its removal still counts');
  gives('R:A A+B A+C A+D A-B B-C', 'AD', 'a thief removes a third one after he was removed');
  gives('R:A A+B A+C A+D B-C C-D D-B', 'A', 'a ring of three: each one is out');
  gives('R:A A+B B+C C+D B-C/D C-B D-C', 'AD', 'a ring in a chain');
  gives('R:A A+B A+C A+D A-B B-A/CD', 'CD', 'two remove each other: both are out');
  gives('R:A A+B A+C A+D B+T B-D/T A-B/CD', 'AC', 'a back door made by a thief falls with him');
  gives('R:A A+B A+C A+D B+T T-B A-B/CD', 'ACD', 'a back door that removes its maker falls all the same');
  gives('R:A A+B B+C A-B/C', 'AC', 'what a removed device had let in stays when it was ticked');
  gives('R:A A+B B+C A-B', 'A', 'and goes when it was not');
  gives('R:A A+B B+C C+E A-B/C', 'ACE', 'below a device that stays, all stays');
  gives('R:P P+A P+C P+B A-P/BC C-P/A', 'AC', 'two remove the same one with different ticks: who one of them left out is out');
  gives('R:A A+B A+C A-B B+T', 'AC', 'an add signed after the removal of its signer does not get in');
  gives('R:A A+B A+C B-C/ C-A/B A-C', 'B', 'the stay list of a removed device holds like the rest of its removal');
});

test('Removals in any order: a removal walks past its own signer', () => {
  gives('R:A A+B B+C C-A/', 'C', 'whoever removes the one far above stays in itself');
  gives('R:A A+B B+C C+D D-A', 'D', 'also further down');
});

test('Out and back: a key that is out stays out, a new one comes in', () => {
  gives('R:A A+B A-B A+B', 'A', 'the old key, let in with the same words');
  const again = [...said('R:A A+B A+C A-B'), add(R, key('A'), key('B'), 'x'.repeat(21) + 'A'), add(R, key('C'), key('B'), 'x'.repeat(21) + 'Q')];
  assert.equal(names(listOf(again)), 'AC', 'the old key, let in again by anybody');
  gives('R:A A+B A-B A+N', 'AN', 'a new key');
});

test('Change My ID: the one that leaves is gone, nobody else moves', () => {
  gives('R:A A+B B+C B!', 'AC', 'what it had let in stays');
  gives('R:A A+B B+C A!', 'BC', 'the first one leaves');
  gives('R:A A+B A-B B!', 'A', 'removed and left');
  const left = joined(listOf(said('R:A A+B')), [leave(R, key('X'))]);
  assert.equal(left.length, 2, 'who was never in has nothing to leave');
});

test('a list has one beginning', () => {
  const list = listOf(said('R:A A+B A-B'));
  assert.equal(joined(list, [open(R, key('T'))]), list, 'whoever kept the first key cannot begin it again');
  assert.equal(names(joined(list, [open(R, key('T')), add(R, key('T'), key('U')), remove(R, key('T'), [key('A')])])), 'A', 'nor bring anybody in, nor throw anybody out');
  assert.equal(joined(list, [add(R, key('B'), key('A'))]), list, 'nobody lets the first device in, so no ring');
  assert.equal(joined(list, said('R:A A+C', key('Other'))), list, 'another person\'s entries');
});

test('what was signed by a device that was never in does not count, and a later entry can bring its signer in', () => {
  const list = listOf(said('R:A A+B'));
  const stranger = remove(R, key('X'), [key('A'), key('B')]);
  assert.equal(joined(list, [stranger, add(R, key('X'), key('Y'))]), list);
  assert.equal(names(joined(list, [stranger, add(R, key('B'), key('X'))])), 'X', 'once B let it in, both count');
});

test('a key with two adds falls when one of the ways to it falls', () => {
  const twice = [...said('R:A A+B A+C'), add(R, key('B'), key('T')), add(R, key('C'), key('T'))];
  assert.equal(names(listOf(twice)), 'ABCT');
  assert.equal(names(listOf([...twice, ...said('A-B')])), 'AC', 'a second add is no way around a removal');
});

/** A thief `by` signs `n` adds of made-up devices. */
const flood = (by: string, n: number, sort = ''): Entry[] => Array.from({ length: n }, (_, i) => add(R, key(by), key(`made up ${sort}${i}`)));
/** A thief `by` signs `n` different removals of `who`. */
const removals = (by: string, n: number, sort = '', who = 'nobody'): Entry[] => Array.from({ length: n }, (_, i) => remove(R, key(by), [key(`${who} ${sort}${i}`)]));

test('Too many: 200 adds finish the list on every device it reaches, whichever 200 they are', () => {
  const held = listOf(said('R:A A+B A+T'));
  assert.equal(roomIn(held), MAX_ADDS - 1 - 2);
  const almost = joined(held, flood('T', MAX_ADDS - 3));
  assert.deepEqual([finishOf(almost), roomIn(almost), standingOf(almost).finished], [undefined, 0, undefined], 'the last one that fits');
  const one = joined(held, flood('T', 300, 'x'));
  const other = joined(held, flood('T', 300, 'y'));
  for (const list of [one, other]) {
    assert.equal(standingOf(list).finished, 'devices');
    assert.equal(list.length, 1 + MAX_ADDS, 'cut off exactly at the limit');
    assert.equal(roomIn(list), 0);
    assert.equal(joined(list, said('A-T')), list, 'a finished list takes nothing more');
    assert.deepEqual(names(listOf(list)), names(list), 'and is still a list of its own: nothing in it hangs in the air');
  }
});

test('Too many: 50 removals by one device finish the list, 49 do not, and other devices have their own count', () => {
  const held = listOf(said('R:A A+B A+T'));
  const almost = joined(held, removals('T', MAX_REMOVALS - 1));
  assert.equal(finishOf(almost), undefined);
  assert.equal(finishOf(joined(almost, removals('B', MAX_REMOVALS - 1))), undefined, 'counted for each signer');
  const last = joined(almost, removals('T', 3, 'more'));
  assert.equal(finishOf(last), 'removals');
  assert.equal(last.length, 3 + MAX_REMOVALS);
  const again = joined(almost, removals('T', MAX_REMOVALS - 1).map((entry) => ({ ...entry })));
  assert.equal(again, almost, 'the same removal once more is not a new one');
});

test('Too many: many devices with few removals each reach a limit too', () => {
  const held = joined(listOf(said('R:A A+T')), flood('T', 20));
  const many = Array.from({ length: 20 }, (_, i) => removals(`made up ${i}`, 25, `${i} `)).flat();
  const list = joined(held, many);
  assert.equal(finishOf(list), 'removals');
  assert.equal(list.filter((entry) => entry.t === 'remove').length, MAX_REMOVALS_ALL);
});

test('a list that is cut off at a limit still holds every signer', () => {
  const chain = Array.from({ length: 260 }, (_, i) => add(R, key(i ? `row ${i - 1}` : 'A'), key(`row ${i}`)));
  const list = joined(begun(open(R, key('A')) as Open), shuffled(chain, randomFrom(3)));
  assert.equal(finishOf(list), 'devices');
  assert.equal(standingOf(list).ever.size, MAX_ADDS + 1);
  assert.equal(chainOf(list, key(`row ${MAX_ADDS - 1}`).pub)?.length, MAX_ADDS + 1);
});

test('All thrown out: with everybody out a new My ID begins, and the old entries have no word in it', () => {
  const out = listOf(said('R:A A+B A+C C-AB C!'));
  assert.equal(names(out), '');
  const next = key('R2');
  const list = listOf([open(next, key('A2')), add(next, key('A2'), key('B2')), add(next, key('A2'), key('C2'))]);
  assert.equal(standingOf(joined(list, out)).in.size, 3);
  assert.equal(joined(list, out), list);
});

test('a list read back from the disk is that list, or none', () => {
  const list = listOf(said('R:A A+B B+C A-B/C C!'));
  assert.deepEqual(restored(JSON.parse(JSON.stringify(list))), list);
  const [first, ...rest] = list;
  assert.equal(restored([]), undefined, 'nothing');
  assert.equal(restored(rest), undefined, 'without its beginning');
  assert.equal(restored([rest[0], first, ...rest.slice(1)]), undefined, 'not begun with it');
  assert.equal(restored(list.filter((entry) => entry !== rest[0])), undefined, 'without the entry that let a signer in');
  assert.equal(restored([...list, rest[0]]), undefined, 'one entry twice');
  assert.equal(restored([...list, open(R, key('X'))]), undefined, 'two beginnings');
  assert.equal(restored([...list, add(key('R2'), key('A'), key('Y'))]), undefined, 'an entry of another My ID');
  assert.equal(restored([...list, add(R, key('B'), key('A'))]), undefined, 'the first device let in once more');
});

test('joining gives the same array when nothing is new, and never changes the one it was given', () => {
  const held = listOf(said('R:A A+B A+C'));
  const before = JSON.stringify(held);
  assert.equal(joined(held, said('A+B R:A')), held);
  assert.equal(joined(held, []), held);
  joined(held, said('A-B A+D'));
  assert.equal(JSON.stringify(held), before);
});
