// The rhythm of an open page that looks at the runtime again and again (ui/lib/look-again.ts).

import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { lookAgain } from '../../../src/ui/lib/look-again.ts';

const settle = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); };

function page(t: TestContext): { visibilityState: string } {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const seen = { visibilityState: 'visible' };
  Object.assign(globalThis, { document: seen });
  t.after(() => { delete (globalThis as { document?: unknown }).document; });
  return seen;
}

test('the next question goes out after the answer, however long it takes: they never pile up', async (t) => {
  page(t);
  const asked: Array<PromiseWithResolvers<number>> = [];
  const shown: number[] = [];
  const stop = lookAgain(() => { asked.push(Promise.withResolvers<number>()); return asked.at(-1)!.promise; }, (answer) => { shown.push(answer); }, 5000);
  const pass = async (ms: number) => { t.mock.timers.tick(ms); await settle(); };
  assert.equal(asked.length, 0, 'the first question is the page\'s own');
  await pass(5000);
  assert.equal(asked.length, 1);
  for (let i = 0; i < 24; i++) await pass(5000);
  assert.equal(asked.length, 1, 'two minutes without an answer: still one question');
  asked[0].resolve(1);
  await settle();
  assert.deepEqual([shown, asked.length], [[1], 1]);
  await pass(4999);
  assert.equal(asked.length, 1);
  await pass(1);
  assert.equal(asked.length, 2);
  asked[1].reject(new Error('refused'));
  await settle();
  await pass(5000);
  assert.deepEqual([shown, asked.length], [[1], 3], 'a refusal shows nothing and does not end it');
  stop();
  asked[2].resolve(3);
  await settle();
  await pass(60_000);
  assert.deepEqual([shown, asked.length], [[1], 3], 'a closed page shows and asks nothing more');
});

test('nobody looks: nothing is asked until the window is there again', async (t) => {
  const seen = page(t);
  let asked = 0;
  const stop = lookAgain(async () => { asked++; }, () => {}, 5000);
  t.after(stop);
  seen.visibilityState = 'hidden';
  for (let i = 0; i < 5; i++) { t.mock.timers.tick(5000); await settle(); }
  assert.equal(asked, 0);
  seen.visibilityState = 'visible';
  t.mock.timers.tick(5000);
  await settle();
  assert.equal(asked, 1);
});
