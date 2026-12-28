// The end to a wait (ui/lib/in-time.ts): an answer, a refusal, or none in time.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inTime } from '../../../src/ui/lib/in-time.ts';

test('an answer or a refusal comes through as it is, and leaves no timer behind', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  assert.equal(await inTime(Promise.resolve('here'), 50), 'here');
  await assert.rejects(inTime(Promise.reject(new Error('refused')), 50), /refused/);
  t.mock.timers.tick(1000);
});

test('no answer in time is a failure, and what comes later changes nothing', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let answer = (_: string) => {};
  const waited = inTime(new Promise<string>((resolve) => { answer = resolve; }), 50);
  t.mock.timers.tick(49);
  t.mock.timers.tick(1);
  await assert.rejects(waited, /did not answer/);
  answer('late');
  await assert.rejects(waited, /did not answer/);
});
