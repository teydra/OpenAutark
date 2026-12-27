// 24.12.2026 (5.1.25): the choice whose a plan login is: "Everyone", "CEOs", "Only me" (accounts/only-me.ts, switches.ts).
// Who may keep a plan to themselves, what a new plan and one from before start with, and which of two PCs' rows is right.
// Owns: these assertions. Never: a real login or account; the way between PCs is in devices/sync-only-me.test.ts.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Account } from '../../../src/shared/model/providers.ts';
import { byAddress } from '../../../src/runtime/accounts/address-home.ts';
import { writeNote } from '../../../src/runtime/accounts/cli-homes.ts';
import { chosenLater, keptTo, onlyWord, rowKeptTo, wordOf } from '../../../src/runtime/accounts/only-me.ts';
import { anothersPlan, applySwitches, firstWord, ownAtFirst, reusable, type AccountSwitches } from '../../../src/runtime/accounts/switches.ts';
import type { Numbers, UserEntry } from '../../../src/runtime/numbers/types.ts';
import { harness, row } from './harness.ts';

const [ME, LENA] = ['human', 'per_lena000001'];
const word = (value: object) => JSON.stringify(value);

/** The people list as this PC, of user 1, knows it. */
function people(...roles: Array<'ceo' | 'member'>): Numbers {
  const users = roles.map((role, i) => ({ n: i + 1, kind: 'human', name: `P${i + 1}`, role, ref: i ? LENA : ME, status: 'active' }) as unknown as UserEntry);
  return { self: () => ({ user: 1, device: 1 }), users: () => users, user: (n: number) => users.find((user) => user.n === n), userOf: (ref: string) => users.find((user) => user.ref === ref), devices: () => users.map(({ n }) => ({ n, user: n, kind: 'pc' })) } as unknown as Numbers;
}

/** One plan with a home on disk, whose note says who signed in. */
function setup(t: { after(fn: () => void): void }, numbers: Numbers | undefined, signer: 'own' | 'other' | undefined = 'own') {
  const home = mkdtempSync(path.join(os.tmpdir(), 'wf-only-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  if (signer) writeNote(home, { signer });
  const { db } = harness();
  const here = { db, app: { dataDir: home }, numbers } as Parameters<typeof applySwitches>[3];
  const plan = (patch: Partial<Account> = {}) => row('acc_x', { provider: 'codex', auth: 'cli', home, ...patch });
  const choose = (account: Account, patch: AccountSwitches, now = 100): Account => { const next = { ...account }; applySwitches(account, next, patch, here, now); return next; };
  return { db, here, home, plan, choose };
}
const REFUSED = /Only the person who signed in to this plan/;

test('two CEOs: whoever signed in keeps a plan to themselves, shares it with the CEOs or everyone, and takes it back', (t) => {
  const { plan, choose } = setup(t, people('ceo', 'ceo'));
  const mine = choose(plan(), { thisPcOnly: true });
  assert.deepEqual([mine.thisPcOnly, mine.onlyFor, keptTo(mine)], [true, { ref: ME, at: 100 }, ME]);
  const ceos = choose(mine, { thisPcOnly: true, ceos: true }, 200);
  assert.deepEqual([ceos.thisPcOnly, ceos.onlyFor, keptTo(ceos)], [true, { was: ME, at: 200 }, undefined]);
  const all = choose(ceos, { thisPcOnly: false }, 300);
  assert.deepEqual([all.thisPcOnly, all.onlyFor], [undefined, { was: ME, at: 300 }]);
  assert.deepEqual(choose(all, { thisPcOnly: true }, 400).onlyFor, { ref: ME, at: 400 });
  assert.equal(choose(mine, { thisPcOnly: false }, 50).onlyFor?.at, 101, 'later than what it replaces, also by a clock that is behind');
  assert.deepEqual(choose(mine, { credits: false }).onlyFor, mine.onlyFor, 'another switch leaves it');
});

test('two CEOs: nobody keeps to themselves a plan the other one signed in to, or one that arrived from another PC', (t) => {
  const other = setup(t, people('ceo', 'ceo'), 'other');
  assert.throws(() => other.choose(other.plan(), { thisPcOnly: true }), REFUSED);
  assert.deepEqual(other.choose(other.plan(), { thisPcOnly: true, ceos: true }), { ...other.plan(), thisPcOnly: true }, 'who works with it stays free to say, without a name');

  const own = setup(t, people('ceo', 'ceo'));
  for (const held of [{ ref: LENA, at: 5 }, { was: LENA, at: 5 }]) assert.throws(() => own.choose(own.plan({ thisPcOnly: true, onlyFor: held }), { thisPcOnly: true }), REFUSED);
  assert.deepEqual(own.choose(own.plan({ thisPcOnly: true, onlyFor: { was: LENA, at: 5 } }), { thisPcOnly: false }).onlyFor, { was: LENA, at: 5 }, 'it stays known whose it was, and only she dates that: her choice counts, also one not heard of here');
  byAddress.mark(own.db, 'acc_x', own.home, 1);
  assert.throws(() => own.choose(own.plan(), { thisPcOnly: true }), REFUSED, 'it only shares the home of a plan of mine');
  assert.deepEqual(own.choose(own.plan({ onlyFor: { was: ME, at: 5 } }), { thisPcOnly: true }).onlyFor, { ref: ME, at: 100 }, 'one I kept to myself before is mine on each of my PCs');
});

test('one CEO, a member, no list yet: "Only me" always works, and only a plan login carries it', (t) => {
  for (const numbers of [people('ceo'), people('ceo', 'member'), people('member', 'ceo')]) {
    const { plan, choose } = setup(t, numbers, undefined);
    assert.deepEqual(choose(plan(), { thisPcOnly: true }).onlyFor, { ref: ME, at: 100 });
  }
  const none = setup(t, undefined, undefined);
  assert.deepEqual(none.choose(none.plan(), { thisPcOnly: true }), { ...none.plan(), thisPcOnly: true });
  assert.throws(() => none.choose(row('acc_key'), { thisPcOnly: true }), /Only a plan login/);
});

test('what a plan starts with: its person\'s alone; one from before the choice only where no second CEO has it', (t) => {
  const one = setup(t, people('ceo', 'member'));
  assert.deepEqual(firstWord(one.here, 7), { thisPcOnly: true, onlyFor: { ref: ME, at: 7 } });
  assert.deepEqual(firstWord({ ...one.here, numbers: undefined }, 7), { thisPcOnly: true });
  const before = [one.plan({ thisPcOnly: true }), one.plan({ id: 'acc_open' }), one.plan({ id: 'acc_said', thisPcOnly: true, onlyFor: { was: ME, at: 3 } }), row('acc_key')];
  assert.deepEqual(ownAtFirst(one.here, before).map((a) => [a.id, a.onlyFor]), [['acc_x', { ref: ME, at: 0 }]]);
  assert.deepEqual(ownAtFirst({ ...one.here, numbers: people('ceo', 'ceo') }, before), [], 'two CEOs work with it already: nothing is taken from one of them');
  assert.deepEqual(ownAtFirst({ ...one.here, numbers: undefined }, before), []);
});

test('two rows of one plan: the later choice counts, and a row that names none never opens a plan kept to a person', () => {
  const only = (at: number, ref = ME) => ({ this_pc_only: 1, only_for: word({ ref, at }) });
  const open = (at: number, on = 0) => ({ this_pc_only: on, only_for: word({ was: ME, at }) });
  assert.equal(onlyWord(only(5), open(6)), undefined, 'opened later: it is open');
  assert.deepEqual(onlyWord(open(6, 1), only(5)), open(6, 1), 'and stays so when the older one comes again');
  assert.equal(onlyWord(only(5), only(5)), undefined);
  assert.deepEqual(onlyWord(only(5), { this_pc_only: 0 }), only(5), 'an app from before the choice');
  assert.deepEqual(onlyWord(only(5), { this_pc_only: 0, only_for: null }), only(5));
  assert.equal(onlyWord(only(0), { this_pc_only: 0 }), undefined, 'nobody chose here yet: its switch counts');
  assert.deepEqual(onlyWord(only(0), { this_pc_only: 1 }), only(0));
  assert.deepEqual(onlyWord(open(5), { this_pc_only: 1, only_for: null }), { only_for: open(5).only_for }, 'an open plan: the members\' switch stands, whose it was is kept');
  assert.equal(onlyWord({ this_pc_only: 1, only_for: null }, open(1)), undefined);
  assert.deepEqual([chosenLater(open(6).only_for, only(5).only_for), chosenLater(null, null), chosenLater(only(0).only_for, null)], [true, false, true]);
});

test('a choice that cannot be read is none', () => {
  for (const value of [undefined, null, 7, '', '{', 'null', word({ ref: ME }), word({ ref: ME, at: 'x' })]) assert.equal(wordOf(value), undefined, String(value));
  assert.deepEqual(wordOf(word({ ref: 3, was: '', at: 4 })), { at: 4 });
  assert.deepEqual([rowKeptTo({ this_pc_only: 0, only_for: word({ ref: ME, at: 1 }) }), rowKeptTo(undefined), rowKeptTo({ this_pc_only: 1, only_for: word({ ref: ME, at: 1 }) })], [undefined, undefined, ME]);
});

test('a plan is its owner\'s to remove among several CEOs, and anybody\'s once its owner is none or nobody is known', () => {
  const [two, one] = [people('ceo', 'ceo'), people('ceo', 'member')];
  for (const onlyFor of [{ ref: LENA, at: 5 }, { was: LENA, at: 5 }]) {
    assert.equal(anothersPlan({ onlyFor }, two), true);
    assert.equal(anothersPlan({ onlyFor }, one), false, 'she is no CEO any more');
  }
  for (const onlyFor of [undefined, { at: 5 }, { ref: ME, at: 5 }, { was: ME, at: 5 }]) assert.equal(anothersPlan({ onlyFor }, two), false);
  assert.equal(anothersPlan({ onlyFor: { ref: LENA, at: 5 } }, undefined), false);
  for (const left of [[], [{ n: 2, user: 2, kind: 'phone' }], [{ n: 1, user: 1, kind: 'pc' }]]) {
    assert.equal(anothersPlan({ onlyFor: { was: LENA, at: 5 } }, { ...two, devices: () => left } as unknown as Numbers), false, 'she has no PC here any more, so nobody else could');
  }
});

test('an entry that never signed in takes the next sign-in here only where it cannot be another CEO\'s', () => {
  const entry = (patch: Partial<Account>) => row('acc_new', { provider: 'codex', auth: 'cli', state: 'needs_login', ...patch });
  const two = people('ceo', 'ceo');
  assert.equal(reusable(entry({ thisPcOnly: true, onlyFor: { ref: ME, at: 5 } }), two), true);
  for (const patch of [{}, { thisPcOnly: true }, { thisPcOnly: true, onlyFor: { was: ME, at: 5 } }, { onlyFor: { ref: ME, at: 5 } }]) assert.equal(reusable(entry(patch), two), false);
  for (const numbers of [people('ceo'), people('ceo', 'member'), people('member', 'ceo', 'ceo'), undefined]) {
    assert.equal(reusable(entry({ provider: 'gemini-cli' }), numbers), true);
    for (const provider of ['claude', 'codex'] as const) {
      assert.equal(reusable(entry({ provider, thisPcOnly: true, onlyFor: { ref: ME, at: 5 } }), numbers), numbers !== undefined);
      assert.equal(reusable(entry({ provider }), numbers), false);
      assert.equal(reusable(entry({ provider, thisPcOnly: true }), numbers), numbers === undefined);
      assert.equal(reusable(entry({ provider, thisPcOnly: true, onlyFor: { was: ME, at: 5 } }), numbers), false);
      assert.equal(reusable(entry({ provider, thisPcOnly: true, onlyFor: { ref: LENA, at: 5 } }), numbers), false);
    }
  }
});
