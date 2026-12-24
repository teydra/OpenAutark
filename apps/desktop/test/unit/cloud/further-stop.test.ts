// A further machine whose start is not wanted any more, or whose plan is held back (cloud/machines.ts window, further.ts refusal):
// no window opens on it, and the agent reads why and until when.
// Owns: nothing in production. Never: a real start.

import assert from 'node:assert/strict';
import test from 'node:test';
import { CloudError } from '../../../src/runtime/cloud/channel.ts';
import { planRow, T0 } from './fake.ts';
import { HOUR, MIN, row, world } from './line-world.ts';

test('"Stop all" while the folder of a further machine is packed: its window never opens and the list is as it was', async () => {
  const w = world();
  w.add('cj_a'); await w.clock.run(1_000);
  w.packing.then = () => { w.on.stopped = true; w.jobs.stopAll('stopped'); };
  w.ask('cj_b'); await w.clock.run(MIN);
  assert.deepEqual([w.starts.length, w.ids()], [0, ['cm_one']]);
});

test('"Stop all" and Resume while the folder is packed: a start from before the stop opens no window though jobs wait, one asked for afterwards does', async () => {
  const w = world();
  w.add('cj_a'); await w.clock.run(1_000);
  w.packing.then = () => { delete w.packing.then; w.on.stopped = true; w.jobs.stopAll('stopped'); w.on.stopped = false; w.add('cj_new', 'cj_more'); };
  w.ask('cj_b'); await w.clock.run(MIN);
  assert.deepEqual([w.starts.length, w.ids(), w.counts().waiting], [0, ['cm_one'], 1]);
  assert.equal(w.ask('cj_c'), 'Cloud machine 2'); await w.clock.run(1_000);
  assert.equal(w.starts.length, 1);
});

test('the first machine is removed while the folder is packed, and the next one runs on another plan: none opens on the old plan', async () => {
  const w = world([row('cm_one'), row('cm_two', { account: 'acc_other' })]);
  w.add('cj_a', 'cj_b'); await w.clock.run(1_000);
  w.packing.then = () => { w.remove('cm_one'); };
  w.ask('cj_c'); await w.clock.run(MIN);
  assert.deepEqual([w.starts.length, w.ids(), w.counts().waiting], [0, ['cm_two'], 1]);
});

test('a machine the person removes while its folder is packed opens no window and does not come back, also their own first one', async () => {
  const w = world([]);
  w.packing.then = () => { for (const id of w.ids()) w.remove(id); };
  w.machines.start(); await w.clock.run(MIN);
  assert.deepEqual([w.starts.length, w.ids()], [0, []]);
  const more = world();
  more.add('cj_a'); await more.clock.run(1_000);
  more.packing.then = () => { more.remove(more.ids()[1]); };
  more.ask('cj_b'); await more.clock.run(MIN);
  assert.deepEqual([more.starts.length, more.ids()], [0, ['cm_one']]);
});

test('Check again on a start the plan refused leaves its limit in place until its time, then the place is free again', async () => {
  const w = world();
  w.add('cj_a'); w.ask('cj_b'); await w.clock.run(1_000);
  w.starts[0].fail(new CloudError('limit', 'hit limit', { freeAt: T0 + HOUR })); await w.clock.run(1_000);
  assert.equal((await w.machines.check(w.starts[0].id)).state, 'limit');
  assert.match(w.ask('cj_c'), /Plan limit reached/);
  await w.clock.run(MIN);
  assert.equal(w.starts.length, 1);
  await w.clock.run(HOUR);
  assert.equal((await w.machines.check(w.starts[0].id)).state, 'failed');
});

test('a plan that is switched off, signed out or used up gets no further session, and the agent reads why and until when', async () => {
  const used = { windows: [{ name: '5h', windowMinutes: 300, usedPercent: 100, resetsAt: T0 + 2 * HOUR }], readAt: T0 };
  for (const [plan, why] of [
    [planRow({ enabled: false }), /switched off in Settings › Models; further cloud machines start only on the plan of Cloud machine\./],
    [planRow({ enabled: false, hold: { reason: 'billing', since: T0 } }), /switched off in Settings › Models \(.+\); further cloud machines start only/],
    [planRow({ state: 'needs_login' }), /signed out on this PC; further cloud machines start only/],
    [undefined, /signed out on this PC; further cloud machines start only/],
    [planRow({ limits: used }), new RegExp(`Plan limit reached – goes on at ${T0 + 2 * HOUR}; further cloud machines start only`)],
    [planRow({ coolingUntil: T0 + 5 * MIN }), new RegExp(`pauses after an error – goes on at ${T0 + 5 * MIN}; further cloud machines start only`)],
  ] as const) {
    const w = world();
    w.add('cj_a'); w.on.plan = plan;
    assert.match(w.ask('cj_b'), why);
    await w.clock.run(MIN);
    assert.deepEqual([w.starts.length, w.ids()], [0, ['cm_one']], String(why));
    w.on.plan = planRow();
    assert.equal(w.ask('cj_c'), 'Cloud machine 2', 'and once it is free again one starts');
  }
});

test('a plan switched off between the agent\'s call and the window: none opens', async () => {
  for (const when of ['waits', 'packs'] as const) {
    const w = world();
    const off = () => { w.on.plan = planRow({ enabled: false }); };
    w.add('cj_a'); await w.clock.run(1_000);
    if (when === 'packs') w.packing.then = off;
    assert.equal(w.ask('cj_b'), 'Cloud machine 2');
    if (when === 'waits') off();
    await w.clock.run(MIN);
    assert.deepEqual([w.starts.length, w.ids()], [0, ['cm_one']], when);
  }
});
