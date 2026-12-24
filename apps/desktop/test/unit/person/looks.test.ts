// What it costs a device to read what another one sends (My ID, 24.12.2026): it asks the library only about signatures that would
// count, and after too many wrong ones not at all. The calls are counted here, never the time. And nothing else changed by it:
// `before` is the rule that looked at every signature first, and both give the same list, on lists made up at random.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  begun, finishOf, firstList, hear, idOf, joined, joinList, MAX_DEVICES, MAX_ENTRIES, MAX_WRONG, noticeFor, standingOf, take,
  type Entries, type Entry, type Open, type Verify,
} from '../../../src/shared/person/index.ts';
import { entryIn, signaturesOk } from '../../../src/shared/person/entries.ts';
import { effectOf, letIn } from '../../../src/shared/person/list.ts';
import { add, joinOf, key, leave, listOf, names, open, randomFrom, remove, said, shuffled, verify, type Key } from './people.ts';

const R = key('R');
const pub = (name: string): string => key(name).pub;
/** A signature of the right shape that is not the one it should be. */
const NONE = key('X').sign('another text');
const wrong = <T extends Entry>(entry: T): T => ({ ...entry, sig: NONE });
/** What one call with the library costs: its answer, and how often the library was asked. */
function cost<T>(call: (verify: Verify) => T): { got: T; looks: number } {
  let looks = 0;
  const got = call((...given) => { looks++; return verify(...given); });
  return { got, looks };
}
const row = (name: string, n: number): Key[] => Array.from({ length: n }, (_, i) => key(`${name} ${i}`));
const takes = (held: Entries, given: unknown) => cost((ask) => take(held, { me: pub('A'), from: pub('B') }, given, ask)!);
const hears = (held: Entries, from: Key, notice: unknown) => cost((ask) => hear(held, { me: pub('C'), from: from.pub }, notice, ask));
/** What a message of wrong ones may cost: with the eleventh it is over, and an `add` has two signatures. */
const MOST = 2 * (MAX_WRONG + 1);

test('entries that would not count cost nothing, as many as there may be: of another person, or signed by nobody of this one', () => {
  const held = listOf(said('R:A A+B'));
  const other = row('other', MAX_ENTRIES).map((one) => wrong(add(key('R2'), key('B'), one)));
  const { got, looks } = takes(held, other);
  assert.deepEqual([got.entries === held, got.refused, got.stopped, looks], [true, 0, false, 0]);
  const strangers = row('other', MAX_ENTRIES).map((one) => wrong(add(R, key('X'), one)));
  assert.deepEqual([takes(held, strangers).got.entries === held, takes(held, strangers).looks], [true, 0]);
});

test('a list full of wrong ones that would all count: with the eleventh it is over', () => {
  const held = listOf(said('R:A A+B'));
  const made = row('made up', 198);
  const adds = made.map((one) => wrong(add(R, key('B'), one)));
  const removals = made.flatMap((one) => [0, 1].map((n) => wrong(remove(R, one, [key(`nobody ${n}`)]))));
  for (const given of [adds, [...adds, ...removals], [...removals, ...adds], Array.from({ length: MAX_ENTRIES }, (_, i) => wrong(remove(R, key('B'), [key(`nobody ${i}`)])))]) {
    const { got, looks } = takes(held, given);
    assert.deepEqual([got.entries === held, got.refused, got.stopped], [true, MAX_WRONG + 1, true]);
    assert.ok(looks <= MOST, `${looks}`);
  }
});

test('ten wrong ones are left out and the rest is taken; the eleventh ends it, and what was right by then stays', () => {
  const held = listOf(said('R:A A+B'));
  const signers = row('made up', 198);
  const good: Entry[] = [
    ...signers.map((one) => add(R, key('B'), one)),
    ...Array.from({ length: 388 }, (_, i) => remove(R, signers[i % 8], [key(`nobody ${i}`)])),
  ];
  const bad = row('nobody', MAX_WRONG + 1).map((one) => wrong(remove(R, signers[9], [one])));
  const behind = said('B-A');
  const { got } = takes(held, [...good, ...bad, ...behind]);
  assert.deepEqual([got.refused, got.stopped], [MAX_WRONG + 1, true]);
  assert.deepEqual(got.entries, [...held, ...good], 'all that was right, and not the one behind the eleventh');
  assert.deepEqual(got.entries, takes(held, good).got.entries, 'the same as from a list with only those');
  const again = takes(got.entries, [...good, ...bad, ...behind]);
  assert.deepEqual([again.got.entries === got.entries, again.got.stopped], [true, true]);
  assert.ok(again.looks <= MOST, `the same list again costs only the wrong ones: ${again.looks}`);
  const ten = takes(got.entries, [...good, ...bad.slice(1), ...behind]).got;
  assert.deepEqual([ten.refused, ten.stopped, names(ten.entries).includes('A')], [MAX_WRONG, false, false], 'one less, and the one behind them is taken');
});

test('below a wrong step nothing is looked at', () => {
  const held = listOf(said('R:A A+B'));
  const [w, below] = [key('W'), row('below', 199)];
  const { got, looks } = takes(held, [
    ...below.map((one) => add(R, w, one)), ...below.map((one, i) => remove(R, one, [key(`nobody ${i}`)])), remove(R, w, [key('A')]), { ...add(R, key('B'), w), yes: NONE },
  ]);
  assert.deepEqual([got.entries === held, got.refused, got.stopped], [true, 1, false]);
  assert.ok(looks <= 2, `${looks}`);
});

test('what other devices answer to one that joins costs nothing when it would not change the answer, and little when it is wrong', () => {
  const list = listOf(said('R:A A+B A+C C+N'));
  const joins = (...told: unknown[]) => cost((ask) => joinList(list, { me: pub('N'), by: pub('C') }, { told }, ask));
  const adds = row('made up', 190).map((one) => add(R, key('B'), one));
  assert.deepEqual([joins(adds, adds.map(wrong), said('A-B')).got === list, joins(adds, adds.map(wrong), said('A-B')).looks], [true, 0]);
  const lies = row('nobody', 40).map((one) => wrong(remove(R, key('A'), [key('C'), one])));
  const { got, looks } = joins(lies, lies);
  assert.equal(got, list);
  assert.ok(looks <= 2 * MOST, `${looks}`);
  assert.equal(joins(lies, said('A-C')).got, 'removed', 'and the true one after them counts');
});

test('a first list with too many wrong ones is none', () => {
  const list = listOf(said('R:A A+B A+N'));
  const first = (given: unknown) => cost((ask) => firstList(given, { root: R.pub, me: pub('N'), by: pub('A') }, ask));
  const lies = row('made up', 100).map((one) => wrong(add(R, key('B'), one)));
  assert.equal(names(first([...lies.slice(0, MAX_WRONG), ...list]).got!), 'ABN');
  for (const given of [[...lies, ...list], [...list, ...lies], [...row('made up', 100).map((one) => wrong(open(R, one))), ...list]]) {
    const { got, looks } = first(given);
    assert.equal(got, undefined);
    assert.ok(looks <= MOST + 2 * list.length, `${looks}`);
  }
});

test('a stranger who says that a device is out cannot keep it busy, however long his chain is', () => {
  const held = listOf(said('R:A A+B A+C'));
  const beside = row('beside', 196).map((one) => add(R, key('B'), one));
  const byX = remove(R, key('X'), [key('C')]);
  const none = hears(held, key('X'), { chain: [held[0], ...beside], removal: byX });
  assert.deepEqual([none.got, none.looks], [undefined, 0], 'his chain does not reach him');
  const forged = hears(held, key('X'), { chain: [held[0], ...beside, { ...add(R, key('A'), key('X')), yes: NONE }], removal: byX });
  assert.deepEqual([forged.got, forged.looks], [undefined, 1], 'right steps beside his way are not looked at first');
  const line = [key('W'), ...row('line', 195), key('X')];
  const down = [{ ...add(R, key('A'), line[0]), yes: NONE }, ...line.slice(1).map((one, i) => add(R, line[i], one))];
  const far = hears(held, key('X'), { chain: [held[0], ...down.reverse()], removal: byX });
  assert.deepEqual([far.got, far.looks], [undefined, 1], 'nor steps below the wrong one');
  assert.equal(hears(held, key('B'), { chain: [held[0], ...beside], removal: wrong(remove(R, key('B'), [key('C')])) }).looks, 1, 'the removal comes before the rest');
});

test('a removal whose way is longer than an honest device lets it get is heard all the same: a thief\'s devices do not ask that', () => {
  const held = listOf(said('R:A A+B A+C'));
  const line = [key('B'), ...row('line', MAX_DEVICES - 4)];
  const chain = [held[0], ...line.slice(1).map((one, i) => add(R, line[i], one))];
  assert.ok(chain.length > 32 * 6);
  const { got, looks } = hears(held, key('B'), { chain, removal: remove(R, line.at(-1)!, [key('C')]) });
  assert.equal(standingOf(got!).in.has(pub('C')), false);
  assert.equal(looks, 2 * (chain.length - 1) + 1, 'every step, once');
});

// ------------------------------------------------------------------ the same as before

const known = new Map<string, boolean>();
/** The rule before: first every signature, then what counts. Its answers about signatures are kept, or this would take minutes. */
const before = (() => {
  const holds = (entry: Entry): boolean => { const id = JSON.stringify(entry); if (!known.has(id)) known.set(id, signaturesOk(entry, verify)); return known.get(id)!; };
  const together = (list: Entries, one: string, other: string): boolean => { const { in: now, finished } = standingOf(list); return !finished && one !== other && now.has(one) && now.has(other); };
  const read = (given: readonly unknown[], have: Entries = []) => {
    const ids = new Set(have.map(idOf));
    const all = given.map(entryIn).filter((entry) => !entry || !ids.has(idOf(entry)));
    return { entries: all.filter((entry): entry is Entry => Boolean(entry && holds(entry))), refused: all.some((entry) => !entry || !holds(entry)) };
  };
  return {
    take: (held: Entries, { me, from }: { me: string; from: string }, given: readonly unknown[]) => (together(held, me, from) ? joined(held, read(given, held).entries) : undefined),
    firstList(given: readonly unknown[], { root, me, by }: { root: string; me: string; by: string }) {
      const { entries } = read(given);
      const opens = entries.filter((entry): entry is Open => entry.t === 'open' && entry.root === root);
      if (opens.length !== 1) return undefined;
      const list = joined(begun(opens[0]), entries);
      return together(list, me, by) && letIn(list).get(by)?.some((one) => one.key === me) ? list : undefined;
    },
    spoils: (all: Entries, { me, by }: { me: string; by: string }, answer: readonly unknown[]) => !together(joined(all, read(answer, all).entries), me, by),
    hear(held: Entries, { me, from }: { me: string; from: string }, { chain, removal }: { chain: readonly unknown[]; removal: Entry }) {
      const { entries, refused } = read(chain, held);
      if (removal.t !== 'remove' || !holds(removal) || refused || entries.some((entry) => entry.t !== 'add')) return undefined;
      const wider = joined(held, entries);
      if (!together(wider, me, from)) return undefined;
      const next = joined(wider, [removal]);
      return next !== wider && effectOf(removal, letIn(next)).has(me) ? next : undefined;
    },
  };
})();

const WORLDS = Number(process.env.PERSON_WORLDS ?? 250);
const SEED = Number(process.env.PERSON_SEED ?? 3);

/** One device and what it is sent. Few names, so that they meet; some lists stand just before a limit. */
function world(random: () => number, count: (what: string) => void): void {
  const chance = (p: number): boolean => random() < p;
  const pick = <T>(from: readonly T[]): T => from[Math.floor(random() * from.length)];
  const some = <T>(n: number, make: () => T): T[] => Array.from({ length: Math.floor(random() * n) }, make);
  const NAMES = [...'ABCDEFGX'].map(key);
  const others = (by: Key): Key[] => shuffled(NAMES.filter((one) => one !== by), random);
  const entry = (): Entry => {
    const root = chance(0.05) ? key('R2') : R;
    const by = pick(NAMES);
    const [first, second, third] = others(by);
    const what = random();
    if (what < 0.62) return add(root, by, first, joinOf(pick(['one', 'two'])));
    if (what < 0.92) return remove(root, by, chance(0.3) ? [first, second] : [first], chance(0.3) ? [third] : []);
    return what < 0.96 ? leave(root, by) : open(root, by);
  };
  const lie = (one: Entry): Entry => (chance(0.5) && 'yes' in one ? { ...one, yes: NONE } : { ...one, sig: NONE });
  /** Entries in any order, some of them wrong, some twice (a wrong copy before or behind the right one), some no entries at all. */
  const mixed = (n: number, part: number): unknown[] => shuffled(some(n, entry).flatMap((one): unknown[] => (chance(part) ? (chance(0.3) ? [lie(one), one] : [lie(one)]) : [one])).concat(chance(0.1) ? [null, { t: 'later' }] : []), random);
  const part = pick([0, 0.1, 0.3, 0.8]);
  const size = pick([12, 30, 60]);

  let held = joined(begun(open(R, key('A'))), said('A+B A+C').concat(chance(0.7) ? some(6, entry) : []));
  if (chance(0.25)) held = joined(held, row('limit', 193 + Math.floor(random() * 5)).map((one) => add(R, key('B'), one)));
  else if (chance(0.2)) held = joined(held, Array.from({ length: 46 + Math.floor(random() * 3) }, (_, i) => remove(R, key('B'), [key(`limit ${i}`)])));
  const [me, from] = shuffled(chance(0.8) ? [key('A'), key('B'), key('C')] : NAMES, random);

  const given = mixed(size, part);
  const list = take(held, { me: me.pub, from: from.pub }, given, verify);
  const old = before.take(held, { me: me.pub, from: from.pub }, given);
  if (!list) { count('take: nothing'); assert.equal(old, undefined); } else {
    assert.equal(list.stopped, list.refused - given.filter((one) => !entryIn(one)).length > MAX_WRONG);
    if (list.stopped) { count('take: stopped'); assert.ok(list.entries.every((one) => held.includes(one) || known.get(JSON.stringify(one)))); } else {
      count(finishOf(list.entries) ? 'take: at a limit' : list.refused ? 'take: some wrong' : 'take');
      assert.deepEqual(list.entries, old);
      assert.equal(list.entries === held, old === held);
    }
  }

  const right = joined(held, some(8, entry));
  const who = { root: R.pub, me: me.pub, by: from.pub };
  const whole = shuffled([...right, ...(chance(0.6) ? said(`${from.name}+${me.name}`) : []), ...some(5, entry).map((one) => (chance(part) ? lie(one) : one)), ...(chance(0.2) ? [lie(open(R, pick(NAMES)))] : [])], random);
  if (right.length < 40) { // a whole list is looked at entry by entry
    const first = firstList(whole, who, verify);
    count(first ? 'first list' : 'no first list');
    assert.deepEqual(first, before.firstList(whole, who));
  }

  const told = Array.from({ length: 1 + Math.floor(random() * 2) }, () => mixed(8, part));
  const join = joinList(held, who, { told }, verify);
  if (join !== held) assert.ok(join === 'removed' || join === 'finished');
  if (!standingOf(held).finished && standingOf(held).in.has(me.pub) && standingOf(held).in.has(from.pub)) {
    count(join === held ? 'join' : 'join: removed');
    assert.equal(join === 'removed', told.some((answer) => before.spoils(held, who, answer)));
  }

  const notice = noticeFor(joined(right, [remove(R, pick(NAMES.filter((one) => one !== me)), [me])]), me.pub);
  if (!notice) return;
  const chain = shuffled([...notice.chain, ...some(4, entry).filter((one) => one.t !== 'open' || chance(0.1)).map((one) => (chance(part / 2) ? lie(one) : one))], random);
  const tells = { chain: chance(part / 2) ? chain.map((one) => (chance(0.2) ? lie(one) : one)) : chain, removal: chance(part / 2) ? wrong(notice.removal) : notice.removal };
  const heard = hear(held, { me: me.pub, from: from.pub }, tells, verify);
  count(heard ? 'heard' : 'not heard');
  assert.deepEqual(heard, before.hear(held, { me: me.pub, from: from.pub }, tells));
}

test(`${WORLDS} lists made up at random give what they gave when every signature was looked at first, from seed ${SEED}`, (t) => {
  const sum: Record<string, number> = {};
  for (let i = 0; i < WORLDS; i++) {
    try { world(randomFrom(SEED * 100_000 + i), (what) => { sum[what] = (sum[what] ?? 0) + 1; }); } catch (error) { throw new Error(`list ${i} of seed ${SEED}: ${(error as Error).message}`, { cause: error }); }
  }
  t.diagnostic(JSON.stringify(sum));
  for (const what of ['take', 'take: nothing', 'take: some wrong', 'take: at a limit', 'take: stopped', 'first list', 'no first list', 'join', 'join: removed', 'heard', 'not heard']) assert.ok(sum[what] > 0, `there was none of: ${what}`);
});
