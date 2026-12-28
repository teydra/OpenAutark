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
