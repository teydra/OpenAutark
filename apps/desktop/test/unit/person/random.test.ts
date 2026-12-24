// Many made-up lives of one person's devices (My ID, 23.12.2026), with real signatures: devices let others in, remove, leave,
// meet in any order, are offline; some are thieves who sign what they like and hand out only a part of what they know. After
// each meeting the same things must hold. PERSON_LIVES=2000 and PERSON_SEED=5 run more of them, or others.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { begun, cannotLetIn, entryOk, fallsWith, firstList, give, hear, joined, noticeFor, removalOf, standingOf, take, type Entries, type Entry, type Open } from '../../../src/shared/person/index.ts';
import { add, key, leave, model, open, randomFrom, remove, shuffled, verify, type Key } from './people.ts';

const LIVES = Number(process.env.PERSON_LIVES ?? 15);
const SEED = Number(process.env.PERSON_SEED ?? 1);
const R = key('R');

interface Pc { key: Key; list: Entries; thief: boolean; heard: Set<string> }
const same = (one: ReadonlySet<string>, other: ReadonlySet<string>): boolean => one.size === other.size && [...one].every((pub) => other.has(pub));

function life(seed: number) {
  const random = randomFrom(seed * 7919 + 13);
  const pick = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)];
  const chance = (part: number): boolean => random() < part;
  const all = new Map<string, Pc>();
  let made = 0;
  const fresh = (): Key => key(`life ${seed % 40} ${made++}`);
  const byPub = (pubs: readonly string[]): Key[] => pubs.map((pub) => all.get(pub)?.key ?? key('nobody'));
  const start = (one: Key, list: Entries, thief = false): Pc => { const pc = { key: one, list, thief, heard: new Set<string>() }; all.set(one.pub, pc); return pc; };
  const isIn = (pc: Pc): boolean => standingOf(pc.list).in.has(pc.key.pub);
  const first = fresh();
  start(first, begun(open(R, first) as Open));
  const count = { met: 0, taken: 0, refused: 0, heard: 0, removals: 0, out: 0, thieves: 0 };

  function letIn(by: Pc, thief: boolean): void {
    const next = fresh();
    if (cannotLetIn(by.list, by.key.pub, next.pub)) return;
    by.list = joined(by.list, [add(R, by.key, next)]);
    const list = firstList(shuffled(by.list, random), { root: R.pub, me: next.pub, by: by.key.pub }, verify);
    assert.ok(list, 'who was let in joins');
    start(next, list, thief);
    if (thief) count.thieves++;
  }
  function removes(by: Pc): void {
    const target = pick([...standingOf(by.list).ever]);
    const mine = fallsWith(by.list, by.key.pub, target).map((one) => one.key).filter(() => chance(0.5));
    const said = removalOf(by.list, by.key.pub, target, mine);
    if (typeof said !== 'object') return;
    const before = standingOf(by.list).in;
    by.list = joined(by.list, [remove(R, by.key, byPub(said.out), byPub(said.stay))]);
    const after = standingOf(by.list).in;
    assert.deepEqual([...before].filter((pub) => !after.has(pub)).sort(), said.out.filter((pub) => before.has(pub)), 'exactly what the question said is out');
    assert.ok(after.has(by.key.pub));
    count.removals++;
  }
  /** What a thief makes: signed by himself or by devices he owns, in his own list or in nobody's. */
  function evil(by: Pc): Entry[] {
    const mine = [...all.values()].filter((pc) => pc.thief).map((pc) => pc.key);
    const known = [...standingOf(by.list).ever];
    const target = pick(known);
    const own = pick(mine);
    const helper = fresh();
    start(helper, by.list, true);
    return [
      ...(target === own.pub ? [] : [remove(R, own, byPub([target]), chance(0.5) && target !== helper.pub ? [helper] : [])]),
      add(R, own, helper),
      ...(chance(0.3) ? [{ ...add(R, own, helper, 'z'.repeat(21) + 'A'), yes: own.sign('nothing') } as Entry] : []),
      ...(chance(0.3) && first.pub !== own.pub ? [open(R, own)] : []), // as if R's private half had been kept
    ];
  }
  /** `me` meets `from`: it takes his list, or hears from him that it is out. */
  function meets(me: Pc, from: Pc): void {
    count.met++;
    const held = me.list;
    const before = standingOf(held);
    const [mine, his] = [me.key.pub, from.key.pub];
    // A good one gives what the rule says; a thief a part of what he knows, things he made, and any notice he likes.
    const said = give(from.list, { me: his, to: mine });
    const list = from.thief ? [...from.list.filter(() => chance(0.8)), ...(chance(0.5) ? evil(from) : [])] : said && 'list' in said ? said.list : undefined;
    const notice = from.thief ? noticeFor(from.list, mine) : said && 'notice' in said ? said.notice : undefined;
    if (list) {
      const got = take(held, { me: mine, from: his }, JSON.parse(JSON.stringify(shuffled(list, random))), verify);
      assert.equal(Boolean(got), before.in.has(mine) && before.in.has(his) && !before.finished, 'taken only from one that is in, by one that is in');
      if (got) { me.list = got.entries; count.taken++; } else count.refused++;
    }
    const heard = notice && hear(me.list, { me: mine, from: his }, notice, verify);
    if (heard) {
      count.heard++;
      assert.ok(!standingOf(heard).in.has(mine), 'who hears it is out');
      me.list = heard;
    }
    if (me.list !== held) holds(me, held);
  }
  /** What is always so for the list of one device. */
  function holds(pc: Pc, held: Entries): void {
    const now = standingOf(pc.list);
    const before = standingOf(held);
    assert.ok(same(now.in, model(pc.list)), 'the list is the one the model gives');
    for (const pub of before.ever) if (!before.in.has(pub)) assert.ok(!now.in.has(pub), 'who is out never comes back');
    for (const pub of before.ever) assert.ok(now.ever.has(pub));
    assert.equal(now.first, first.pub, 'the beginning stays');
    if (!now.finished) {
      const [head, ...rest] = pc.list;
      const other = joined(begun(head as Open), shuffled(rest, random));
      assert.ok(same(standingOf(other).in, now.in) && other.length === pc.list.length, 'the order says nothing');
    }
    if (before.in.has(pc.key.pub) && !now.in.has(pc.key.pub)) count.out++;
  }

  for (let step = 0; step < 60; step++) {
    const pcs = [...all.values()];
    const me = pick(pcs.filter(isIn).length ? pcs.filter(isIn) : pcs);
    const what = random();
    if (what < 0.2) letIn(me, me.thief || chance(0.15));
    else if (what < 0.28 && isIn(me)) removes(me);
    else if (what < 0.29 && isIn(me)) { me.list = joined(me.list, [leave(R, me.key)]); }
    else { const from = pick(pcs); if (from !== me) meets(me, from); }
  }
  // At the end all good devices meet until nothing moves: those that are in for each other hold the same list.
  const good = [...all.values()].filter((pc) => !pc.thief);
  for (let round = 0, moved = true; moved; round++) {
    assert.ok(round < 50, 'it comes to an end');
    moved = false;
    for (const me of good) for (const from of good) { if (me === from) continue; const held = me.list; meets(me, from); moved ||= me.list !== held; }
  }
  for (const me of good) for (const other of good) {
    const [mine, his] = [standingOf(me.list), standingOf(other.list)];
    if (mine.finished || his.finished) continue;
    if (mine.in.has(me.key.pub) && mine.in.has(other.key.pub) && his.in.has(other.key.pub) && his.in.has(me.key.pub)) assert.ok(same(mine.in, his.in), 'who trust each other have one list');
  }
  const every = new Map(good.flatMap((pc) => pc.list).map((entry) => [JSON.stringify(entry), entry]));
  for (const entry of every.values()) assert.ok(entryOk(entry, verify), 'nothing in a list that does not hold');
  return count;
}

test(`${LIVES} random lives with thieves, from seed ${SEED}`, (t) => {
  const sum: Record<string, number> = {};
  for (let i = 0; i < LIVES; i++) {
    try { for (const [name, n] of Object.entries(life(SEED * 100_000 + i))) sum[name] = (sum[name] ?? 0) + n; } catch (error) { throw new Error(`life ${i} of seed ${SEED}: ${(error as Error).message}`, { cause: error }); }
  }
  t.diagnostic(JSON.stringify(sum));
  for (const [name, n] of Object.entries(sum)) assert.ok(n > 0, `the lives have none of: ${name}`);
});
