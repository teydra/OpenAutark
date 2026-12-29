// What the person reads when a new device does not finish (My ID, 29.12.2026): right digits and then a broken line are not
// "That did not match", and wrong digits stay exactly that.
// Owns: these assertions only. The whole way with real devices: joining-found.test.ts.

import assert from 'node:assert/strict';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { realTimers } from '../../../src/runtime/flow/timers.ts';
import { Twins } from '../../../src/runtime/devices/typed-twins.ts';
import { Taking, type TakingDeps } from '../../../src/runtime/person/join/taking.ts';
import { Tries } from '../../../src/runtime/person/join/tries.ts';
import { root } from './app.ts';

type Spec = Parameters<TakingDeps['pairing']['listen']>[0];
const ASKED = { q: 'one', want: 'device', lane: 'internet', kind: 'pc', left: 3 } as unknown as Parameters<Spec['came']>[0];

/** A device that is in, with one request at it; the desk says to the typed digits what the test says. */
async function asked(t: TestContext, enter: (spec: Spec) => Promise<string>): Promise<Taking> {
  let spec!: Spec;
  const desk = { list: () => [ASKED], enter: () => enter(spec), decline: () => {}, crowded: false };
  const clock = { now: Date.now } as TakingDeps['clock'];
  const taking = new Taking({
    pairing: { listen: async (given: Spec) => { spec = given; return { desk, close: () => {} }; } } as unknown as TakingDeps['pairing'],
    speaker: {} as TakingDeps['speaker'], root: 'r', me: 'k', number: '123456789',
    tries: new Tries(path.join(root(t).first, 'tries.json'), clock), twins: new Twins(realTimers, () => {}), clock, timers: realTimers,
    card: () => ({}) as never, places: () => [], events: { changed: () => {}, ring: () => {}, came: () => {} },
  });
  t.after(() => taking.stop());
  await new Promise((resolve) => setImmediate(resolve));
  spec.came(ASKED);
  return taking;
}

test('the line breaks after the right digits: it says that the new device did not finish', async (t) => {
  const taking = await asked(t, async (spec) => {
    setImmediate(() => spec.over(ASKED, { ok: false, why: 'gone' } as Parameters<Spec['over']>[1]));
    return 'right';
  });
  await assert.rejects(taking.enter('4071'), /The new device did not finish\. Tap New numbers on it\./);
});

test('the third wrong digits: the request ends, the answer is about the digits, and nothing is left unheard', async (t) => {
  const taking = await asked(t, async (spec) => {
    spec.over(ASKED, { ok: false, why: 'wrong' } as Parameters<Spec['over']>[1]);
    return 'over';
  });
  assert.deepEqual(await taking.enter('4071'), { no: 'scan' });
  await new Promise((resolve) => setImmediate(resolve)); // a rejection nobody hears would fail this test
});
