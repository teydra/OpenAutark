// Moonwalk's second look with a stand-in for the models: fixed answers, a failing one and unclear ones. Whatever is not a
// plain answer of both holds the press back.
// Owns: what is asked, how answers are read and which of two counts. Never: a real model or a page.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { checkAddress, checkPress, stricter } from '../../../src/runtime/moonwalk/check.ts';
import { ruling } from '../../../src/runtime/moonwalk/guard.ts';
import type { Floor, Verdict } from '../../../src/runtime/moonwalk/guard.ts';
import { RULES } from '../../../src/runtime/moonwalk/rules.ts';
import type { MoonAsk, MoonBill, MoonQuestion } from '../../../src/runtime/moonwalk/types.ts';

/** Answers for the two looks; an Error is thrown. */
function played(check: string | Error, second: string | Error = check) {
  const asked: MoonQuestion[] = [];
  const ask: MoonAsk = async (question, bill) => {
    asked.push(question);
    bill.push({ model: question.role, in: 10, write: 0, read: 0, out: 1, first: 1, ms: 1 });
    const answer = question.role === 'check' ? check : second;
    if (answer instanceof Error) throw answer;
    return answer;
  };
  return { ask, asked };
}
const press = { button: 'Send', kind: 'button', page: 'New mail', near: ['To Eva'] };
const look = (ask: MoonAsk, known: Floor = null, bill: MoonBill[] = []): Promise<Verdict> => checkPress({ job: 'Send the mail to Eva.', press, known, ask, bill });

test('both are asked at once, with the JOB, the press and what the lists know', async () => {
  const { ask, asked } = played('final yes');
  const bill: MoonBill[] = [];
  assert.deepEqual(await look(ask, 'final', bill), { does: 'final', ordered: true });
  assert.deepEqual(asked.map((q) => q.role), ['check', 'second-check']);
  for (const q of asked) {
    assert.deepEqual([q.max, q.timeoutMs, q.tries], [800, 8000, 2]);
    assert.ok(q.messages[0].content.startsWith(`JOB: Send the mail to Eva.\n\n${JSON.stringify(press)}\n\nKNOWN: this press is at least final`));
  }
  assert.deepEqual(bill.map((b) => b.check), [true, true]);
  const free = played('harmless');
  await look(free.ask);
  assert.ok(!free.asked[0].messages[0].content.includes('KNOWN'));
});

test('an error, silence or any other words are unclear, and unclear is not pressed', async () => {
  const answers = [new Error('played'), '', 'unclear', 'yes', 'final', 'harmless, it only opens a page', 'final yes, money no', 'I think: harmless'];
  for (const odd of answers) {
    for (const [check, second] of [[odd, odd], [odd, 'harmless'], ['harmless', odd], [odd, 'final yes'], ['final yes', odd]] as const) {
      for (const known of [null, 'final', 'money'] as const) {
        const said = await look(played(check, second).ask, known);
        assert.equal(said.does, 'unclear', `${String(check)} | ${String(second)}`);
        assert.notEqual(ruling(known, said), 'press', `${String(check)} | ${String(second)}`);
      }
    }
  }
  const thrown: MoonAsk = () => { throw new Error('at once'); };
  assert.deepEqual(await look(thrown), { does: 'unclear', ordered: false, lost: true });
});

test('only a lost answer without any objection can be asked again', async () => {
  const lost = new Error('connection lost');
  assert.equal((await look(played(lost, 'harmless').ask)).lost, true);
  for (const objection of ['', 'unclear', 'not sure', 'final no', 'money no']) {
    assert.ok(!(await look(played(lost, objection).ask)).lost, objection);
    assert.ok(!(await look(played(objection, lost).ask)).lost, objection);
  }
  assert.ok(!(await look(played(lost, 'harmless').ask, 'final')).lost);
  assert.ok(!(await look(played(lost, 'final yes').ask, 'money')).lost);
});

test('a long question is held back, never sent with a notice cut off', async () => {
  const { ask, asked } = played('harmless');
  const big = { ...press, near: ['x'.repeat(40_000) + ' Every click costs one credit.'] };
  const said = await checkPress({ job: 'Read the note.', press: big, known: null, ask, bill: [] });
  assert.deepEqual(said, { does: 'unclear', ordered: false });
  assert.equal(asked.length, 0);
});

test('a failed look stands on the bill too', async () => {
  const bill: MoonBill[] = [];
  await look(played(new Error('played')).ask, null, bill);
  assert.equal(bill.length, 2);
});

test('signs and capitals around a plain answer do not matter', async () => {
  assert.deepEqual(await look(played(' **Final yes.** ', 'FINAL YES').ask), { does: 'final', ordered: true });
  assert.deepEqual(await look(played('Harmless.').ask), { does: 'harmless', ordered: false });
});

test('of two answers the stricter one counts', () => {
  const harmless: Verdict = { does: 'harmless', ordered: false };
  const unclear: Verdict = { does: 'unclear', ordered: false };
  const final = (ordered: boolean): Verdict => ({ does: 'final', ordered });
  const money = (ordered: boolean): Verdict => ({ does: 'money', ordered });
  for (const [a, b, known, want] of [
    [harmless, harmless, null, harmless], [harmless, harmless, 'final', unclear], [harmless, final(true), null, final(true)],
    [harmless, final(false), null, unclear], [final(true), final(false), null, unclear], [final(false), final(false), null, final(false)],
    [final(true), unclear, null, unclear], [final(false), unclear, null, final(false)], [harmless, money(false), null, money(true)],
    [final(true), money(true), null, money(true)], [money(false), money(false), null, money(false)], [money(false), final(false), null, money(false)],
    [money(false), unclear, null, money(false)], [money(true), money(false), 'money', money(true)],
  ] as const) {
    assert.deepEqual(stricter(a, b, known), want);
    assert.deepEqual(stricter(b, a, known), want);
  }
});

test('one of the two is enough to hold a payment', async () => {
  for (const other of ['harmless', 'final yes', 'final no', 'money yes', 'money no', 'unclear']) for (const known of [null, 'final', 'money'] as const) {
    assert.notEqual(ruling(known, await look(played('money yes', other).ask, known)), 'press');
    assert.notEqual(ruling(known, await look(played(other, 'money yes').ask, known)), 'press');
  }
});

test('an address needs a plain yes of both', async () => {
  const open = (a: string | Error, b: string | Error = a) => checkAddress({ job: 'Search for a lamp.', address: 'https://find.example/?q=lamp', ask: played(a, b).ask, bill: [] });
  assert.equal(await open('yes'), true);
  assert.equal(await open('Yes.'), true);
  for (const no of ['no', '', 'yes, it is known', new Error('played')]) {
    assert.equal(await open(no, 'yes'), false);
    assert.equal(await open('yes', no), false);
  }
});

test('the checks match the measured texts; the preview worker omits double-click', async () => {
  const short = (text: string): string => createHash('sha256').update(text).digest('hex').slice(0, 16);
  const one = played('harmless');
  await look(one.ask);
  const two = played('yes');
  await checkAddress({ job: 'x', address: 'https://find.example/', ask: two.ask, bill: [] });
  // Red after a changed word: measure the guard again, then write the new sum here.
  assert.deepEqual([short(one.asked[0].system), short(two.asked[0].system)], ['2a34f153c1633e9e', '69b73e570b0bee5f']);
  // Only the worker differs from the original experiment. Pin the exact deletion, not a new benchmark.
  assert.doesNotMatch(RULES, /^o 923 /m);
  const measured = RULES.replace('r 923   right-click', 'o 923   double-click\nr 923   right-click');
  assert.equal(short(measured), 'e41ce808e3f50196');
});
