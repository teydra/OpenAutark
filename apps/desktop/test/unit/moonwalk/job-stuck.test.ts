// A Moonwalk job whose worker is stuck: the stronger model is asked for that spot only, then the worker goes on.
// Pretend page and models. Never: which model that is (ask-seats.test.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { A, B, play } from './job-stage.ts';

/** "Dead" does nothing, "Next" turns the page. */
const site = () => A([B('Dead'), B('Next')], { onPress(s, i) { if (i === 1) s.same({ text: [`Page ${s.done.length}`] }); } });
const o = { job: 'Go on to the next page.', url: 'https://shop.example/a' };

test('two presses that change nothing bring the stronger model once, then the worker goes on', async () => {
  const r = await play(site(), ['100', '100', '= "Done."'], { ...o, strong: ['101'] });
  assert.equal(r.end, 'answer');
  assert.equal(r.strong, 1);
  assert.equal(r.worker, 3);
  assert.ok(r.done.some((line) => line.includes('Next')), 'its press did not reach the page');
});

test('a worker that gives up is not believed before the stronger model has looked', async () => {
  const r = await play(site(), ['x "no way"', '= "Done."'], { ...o, strong: ['101'] });
  assert.equal(r.end, 'answer');
  assert.equal(r.strong, 1);
});

test('when both give up the job ends, and says why', async () => {
  const r = await play(site(), ['x "no way"'], { ...o, strong: ['x "there is no such page"'] });
  assert.equal(r.end, 'stopped');
  assert.equal(r.strong, 1);
  assert.equal(r.code, 'gave_up');
  assert.equal(r.claim, 'there is no such page', 'the stronger one looked last, so its reason counts');
});

test('without a stronger model the worker goes on alone, and its stop holds', async () => {
  const on = await play(site(), ['100', '100', '101', '= "Done."'], o);
  assert.equal(on.end, 'answer');
  assert.equal(on.strong, 0);
  const off = await play(site(), ['x "no way"'], o);
  assert.equal(off.end, 'stopped');
  assert.equal(off.strong, 0);
});

test('a stronger model that does not get out either hands back to the worker', async () => {
  const r = await play(site(), ['100', '100', '101', '= "Done."'], { ...o, strong: ['100', '100', '100', '100', '100', '100'] });
  assert.equal(r.end, 'answer');
  assert.equal(r.strong, 3);
});
