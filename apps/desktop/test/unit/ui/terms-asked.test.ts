// The terms card's watch (ui/onboarding/terms-asked.ts): one Accept serves every company window of the PC, so a
// window that still asks reads the state again when it comes to the front; the setup's choice comes before the question.
// Owns: these assertions only. Never: a DOM, the card or the stored answer (test/unit/security/terms.test.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { signal } from '@preact/signals';
import { termsAsked, termsKnown, termsReading, termsUnread, watchTerms, type TermsFront } from '../../../src/ui/onboarding/terms-asked.ts';

function fakeFront(): TermsFront & { fire(): void; listening(): number } {
  const fns = new Set<() => void>();
  return {
    on: (fn) => { fns.add(fn); return () => { fns.delete(fn); }; },
    fire: () => { for (const fn of [...fns]) fn(); },
    listening: () => fns.size,
  };
}
const settle = () => new Promise((resolve) => setImmediate(resolve));

test('a window that asks reads again at the front and stops once another company accepted', async () => {
  termsAsked.value = false;
  const answers = [false, false, true];
  let reads = 0;
  const front = fakeFront();
  watchTerms(async () => ({ accepted: answers[reads++]! }), front);
  await settle();
  assert.equal(termsAsked.value, true, 'not accepted yet: the card shows');
  front.fire();
  await settle();
  assert.equal(termsAsked.value, true, 'still not accepted');
  front.fire();
  await settle();
  assert.equal(termsAsked.value, false, 'the Accept of another company window counts here too');
  assert.equal(front.listening(), 0, 'accepted: it stops listening');
  front.fire();
  assert.equal(reads, 3);
});

test('an accepted PC reads once and never again; a window that no longer asks reads nothing at the front', async () => {
  termsAsked.value = false;
  let reads = 0;
  const front = fakeFront();
  watchTerms(async () => { reads += 1; return { accepted: true }; }, front);
  await settle();
  assert.equal(termsAsked.value, false);
  assert.equal(front.listening(), 0);
  assert.equal(reads, 1);

  const asked = fakeFront();
  const stop = watchTerms(async () => { reads += 1; return { accepted: false }; }, asked);
  await settle();
  termsAsked.value = false; // the card's own Accept
  asked.fire();
  await settle();
  assert.equal(reads, 2, 'no read once this window accepted');
  stop();
  assert.equal(asked.listening(), 0);
});

test('a runtime that cannot say does not lock the person out', async () => {
  termsAsked.value = false;
  const front = fakeFront();
  watchTerms(async () => { throw new Error('unknown method'); }, front);
  await settle();
  assert.equal(termsAsked.value, false);
});

test('a first start can tell "not read" from "accepted", and a later failure forgets nothing', async () => {
  termsAsked.value = false;
  termsKnown.value = false;
  termsUnread.value = false;
  const failing = async (): Promise<{ accepted: boolean }> => { throw new Error('gone'); };
  watchTerms(failing, fakeFront());
  assert.deepEqual([termsKnown.value, termsUnread.value], [false, false], 'still on its way');
  await settle();
  assert.deepEqual([termsKnown.value, termsUnread.value], [false, true]);
  watchTerms(async () => ({ accepted: true }), fakeFront());
  await settle();
  assert.deepEqual([termsKnown.value, termsUnread.value], [true, false]);
  watchTerms(failing, fakeFront());
  await settle();
  assert.deepEqual([termsKnown.value, termsUnread.value], [true, false]);
});

test('while the setup is still a choice nobody is asked; the choice made, it reads again behind the empty card', async () => {
  for (const joined of [true, false]) { // joining brought an earlier acceptance along, or not
    termsAsked.value = false;
    let accepted = false;
    const choosing = signal(true);
    const stop = watchTerms(async () => ({ accepted }), fakeFront(), choosing);
    await settle();
    assert.equal(termsAsked.value, false, 'the choice card stays');
    accepted = joined;
    choosing.value = false;
    assert.deepEqual([termsAsked.value, termsReading.value], [true, true], 'nothing of the company before the answer');
    await settle();
    assert.deepEqual([termsAsked.value, termsReading.value], [!joined, false]);
    stop();
  }
});

test('a PC that accepted before sets up another company without a question or an empty card', async () => {
  termsAsked.value = false;
  const choosing = signal(true);
  const front = fakeFront();
  watchTerms(async () => ({ accepted: true }), front, choosing);
  await settle();
  choosing.value = false;
  assert.deepEqual([termsAsked.value, termsReading.value], [false, false]);
  assert.equal(front.listening(), 0);
});

test('a reading without an answer fails after its time; the answer still counts when it comes, but none older and none after the stop', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const fresh = () => { termsAsked.value = false; termsKnown.value = false; termsUnread.value = false; termsReading.value = true; };
  const held = () => { const answers: Array<(accepted: boolean) => void> = []; return { answers, read: () => new Promise<{ accepted: boolean }>((resolve) => { answers.push((accepted) => resolve({ accepted })); }) }; };

  fresh();
  const slow = held();
  const front = fakeFront();
  watchTerms(slow.read, front, undefined, 50);
  t.mock.timers.tick(49);
  assert.equal(termsUnread.value, false, 'still in time');
  t.mock.timers.tick(1);
  assert.deepEqual([termsUnread.value, termsReading.value], [true, false], 'the person can ask again');
  slow.answers[0]!(false);
  await settle();
  assert.deepEqual([termsAsked.value, termsKnown.value, termsUnread.value], [true, true, false], 'late, but the newest');

  front.fire(); // read again at the front, twice
  front.fire();
  slow.answers[2]!(true);
  await settle();
  slow.answers[1]!(false);
  await settle();
  assert.equal(termsAsked.value, false, 'an older answer does not bring the question back');

  fresh();
  const left = held();
  const stop = watchTerms(left.read, fakeFront(), undefined, 50);
  stop();
  t.mock.timers.tick(50);
  left.answers[0]!(false);
  await settle();
  assert.deepEqual([termsAsked.value, termsKnown.value, termsUnread.value], [false, false, false], 'whoever reads now says so');
});

test('without a time a silent reading goes on waiting, as before', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  termsKnown.value = false; termsUnread.value = false; termsReading.value = true;
  const stop = watchTerms(() => new Promise(() => {}), fakeFront());
  t.mock.timers.tick(1_000_000);
  assert.deepEqual([termsUnread.value, termsReading.value], [false, true]);
  stop();
});