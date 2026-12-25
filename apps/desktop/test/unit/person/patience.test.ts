// How much work one of the person's devices may make for another (person/patience.ts): what an honest one says never costs it the
// line for good, and a stolen one that is still in the list gets no more out of it by opening lines again, by letting in new keys
// or by turning a clock. All of it on a clock of the test.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Account, BACK_MS, CALM, FIRST_MS, LONGEST_MS, OPENING, Patience } from '../../../src/runtime/person/patience.ts';

const MINUTE = 60_000;
const WRONG = 11; // what one list costs at most (shared/person: it stops there)

function rig() {
  const clock = { at: 1_000_000 };
  const patience = new Patience(() => clock.at);
  /** One line with one list in which `useless` signatures do not hold, if it may have one now. True: the line still stands. */
  const list = (key: string, useless: number, how?: 'fine' | 'stopped' | 'failed', out = false): boolean | 'no line' | 'not looked at' => {
    if (patience.left(key, out) > 0) return 'no line';
    if (!patience.spend(key, out, { messages: OPENING }) || !patience.spend(key, out, {})) return false;
    if (!patience.may(key, out)) return 'not looked at';
    return patience.spend(key, out, { messages: 0, useless, ...(how ? { how } : {}) });
  };
  return { clock, patience, list };
}

test('an honest device never waits: thousands of true messages at the pace of a person, a line for each', () => {
  const { clock, patience, list } = rig();
  for (let i = 0; i < 3_000; i++) {
    assert.equal(list('honest', 0, 'fine'), true, `line ${i}`);
    clock.at += (OPENING + 1) * BACK_MS;
  }
  assert.equal(patience.left('honest', false), 0);
});

test('true messages without end: the line ends, the wait is always the short one, and then it has a line again', () => {
  const { clock, patience } = rig();
  let ends = 0;
  for (let i = 0; i < 1_000; i++) {
    if (patience.spend('busy', false, { how: 'fine' })) continue;
    ends++;
    assert.equal(patience.left('busy', false), FIRST_MS, `end ${ends}`);
    clock.at += FIRST_MS;
    assert.equal(patience.left('busy', false), 0, `end ${ends}`);
  }
  assert.ok(ends > 5, `it was cut ${ends} times`);
});

test('messages that are nothing never make the wait longer, however often the line ends', () => {
  const { clock, patience } = rig();
  for (let round = 0; round < 50; round++) {
    for (let sent = 1; patience.spend('odd', false, {}); sent++) assert.ok(sent < CALM, 'the line never ends');
    assert.equal(patience.left('odd', false), FIRST_MS, `round ${round}`);
    clock.at += FIRST_MS;
    assert.equal(patience.left('odd', false), 0, `round ${round}`);
  }
});

test('wrong signatures: the wait doubles up to an hour, and a list without fault ends that', () => {
  const { clock, patience, list } = rig();
  const waits: number[] = [];
  for (let i = 0; i < 9; i++) {
    assert.equal(list('stolen', WRONG, 'stopped'), false);
    waits.push(patience.left('stolen', false));
    clock.at += waits.at(-1)! - 1;
    assert.equal(list('stolen', 0), 'no line', 'not a moment sooner');
    clock.at += 1;
    clock.at += CALM * BACK_MS; // what it owed is back as well: only the wait counts here
  }
  assert.deepEqual(waits.map((ms) => ms / MINUTE), [1, 2, 4, 8, 16, 32, 60, 60, 60]);
  assert.equal(LONGEST_MS, 60 * MINUTE);
  assert.equal(list('stolen', 0, 'fine'), true, 'it may come back: nobody is shut out for good');
  assert.equal(list('stolen', WRONG, 'stopped'), false);
  assert.equal(patience.left('stolen', false), FIRST_MS, 'from the beginning');
});

test('a few wrong ones in each list end nothing at first; then the shared account is empty and the same wait begins', () => {
  const { clock, patience, list } = rig();
  let lists = 0;
  while (lists < 20 && list('stolen', 10) === true) { lists++; clock.at += (OPENING + 1) * BACK_MS; } // slow enough for its own account
  assert.ok(lists >= 3 && lists <= 12, `${lists} lists`);
  assert.ok(patience.left('stolen', false) >= FIRST_MS);
});

test('new keys are no new beginning: what a hundred of them cost in a day stays what one may cost', () => {
  const { clock, list } = rig();
  let checked = 0;
  const day = 24 * 60 * MINUTE;
  const end = clock.at + day;
  for (let next = 0; clock.at < end; clock.at += BACK_MS) {
    for (let i = 0; i < 4; i++) {
      const got = list(next < 200 ? `new ${next++}` : `new ${(next++) % 200}`, WRONG, 'stopped');
      if (got === false) checked += WRONG;
    }
  }
  // 200 keys, each with one first list before it draws from the shared account, and one look each BACK_MS after that.
  assert.ok(checked <= CALM + 200 * WRONG + day / BACK_MS, `${checked} checked`);
});

test('what a stolen device owes is not the matter of the others', () => {
  const { clock, patience, list } = rig();
  for (let i = 0; i < 30; i++) list(`new ${i}`, WRONG, 'stopped');
  assert.equal(patience.may('honest', false), true);
  assert.equal(list('honest', 0, 'fine'), true);
  clock.at += (OPENING + 1) * BACK_MS;
  assert.equal(list('honest', 0, 'fine'), true);
  assert.equal(list('new 40', WRONG, 'stopped'), false);
  assert.ok(patience.left('new 40', false) > FIRST_MS, 'but one that sent a wrong one waits until the account has something again');
});

test('a list this device cannot keep is not the other one\'s fault: it waits the short time, however often that happens', () => {
  const { clock, patience, list } = rig();
  const waits: number[] = [];
  for (let i = 0; i < 6; i++) {
    assert.equal(list('honest', 0, 'failed'), false, 'the line ends: the next one begins with the whole list');
    waits.push(patience.left('honest', false) / MINUTE);
    clock.at += patience.left('honest', false);
  }
  assert.deepEqual(waits, [1, 1, 1, 1, 1, 1]);
  assert.equal(list('honest', 0, 'fine'), true);
  // Nor does it end the longer wait of one that sent wrong signatures.
  for (let i = 0; i < 3; i++) { list('stolen', WRONG, 'stopped'); clock.at += patience.left('stolen', false); }
  assert.equal(list('stolen', 0, 'failed'), false);
  clock.at += patience.left('stolen', false);
  list('stolen', WRONG, 'stopped');
  assert.ok(patience.left('stolen', false) >= 8 * MINUTE);
});

test('a removal lifts the wait, and a device that is out always waits the short time', () => {
  const { clock, patience, list } = rig();
  for (let i = 0; i < 8; i++) { list('stolen', WRONG, 'stopped'); clock.at += patience.left('stolen', false); }
  list('stolen', WRONG, 'stopped');
  assert.ok(patience.left('stolen', false) > 30 * MINUTE);
  assert.equal(patience.left('stolen', true), 0, 'it has to hear its removal now');
  for (let i = 0; i < 5; i++) {
    assert.equal(patience.may('stolen', true), true, 'whatever the shared account says');
    assert.equal(list('stolen', WRONG, 'stopped', true), false);
    assert.equal(patience.left('stolen', true), FIRST_MS);
    clock.at += FIRST_MS;
  }
});

test('a clock set back: nobody waits longer than the wait, and nothing is given', () => {
  const { clock, patience, list } = rig();
  assert.equal(list('stolen', WRONG, 'stopped'), false);
  clock.at -= 365 * 24 * 60 * MINUTE;
  assert.equal(patience.left('stolen', false), FIRST_MS);
  clock.at += FIRST_MS;
  assert.equal(patience.left('stolen', false), 0);

  const account = new Account(() => clock.at);
  account.spend(CALM);
  clock.at -= 1_000 * BACK_MS;
  assert.equal(account.left(), BACK_MS);
  clock.at += BACK_MS;
  assert.equal(account.left(), 0);
});

test('an account gives one back each BACK_MS, never more than there were, and what is owed is paid first', () => {
  const clock = { at: 0 };
  const account = new Account(() => clock.at);
  clock.at += 1_000 * BACK_MS;
  account.spend(CALM + 5);
  assert.equal(account.left(), 6 * BACK_MS);
  clock.at += 6 * BACK_MS;
  assert.equal(account.left(), 0);
  assert.equal(account.left(2), BACK_MS);
});
