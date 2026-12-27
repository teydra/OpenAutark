// A removal by order that takes its time, and what comes meanwhile: an install ordered anew is done once the folder is gone,
// and the removal takes no other folder than the one it was about. The rig is order-pc.ts.
// Owns: these assertions only. Never: what the person here removes or installs themselves (order-worker-removed.test.ts).

import assert from 'node:assert/strict';
import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { OrderMet } from '../../../src/runtime/plugins/orders/met.ts';
import type { Order } from '../../../src/runtime/plugins/orders/order.ts';
import type { HeldOrder, OrderRows } from '../../../src/runtime/plugins/orders/store.ts';
import { until } from './code-helpers.ts';
import { COMPANY, of, on } from './order-helpers.ts';
import { pc } from './order-pc.ts';
import { install } from './store-helpers.ts';

const CLOCK = 'ada.clock';
const PAGE = { 'index.html': '<!doctype html><title>Clock</title><p>12:00</p>' };
type Pc = Awaited<ReturnType<typeof pc>>;

const rest = (ms = 400): Promise<void> => new Promise((resolve) => { setTimeout(resolve, ms); });
const over = (one: Pc, order: Order) => until(`${order.id} is over`, () => ['done', 'ended', 'failed'].includes(one.rows.note(order)?.stage ?? ''));
const how = (one: Pc, order: Order) => { const { stage, why } = one.rows.note(order) ?? {}; return [one.here(), stage, why]; };

/** What the Recycle Bin does here with a folder; `real` is the rig's own. */
function bin(one: Pc, does: (folder: string, real: (folder: string) => Promise<void>) => Promise<void>): void {
  const { deps } = one.w.plugins as unknown as { deps: { trash: () => (folder: string) => Promise<void> } };
  const { trash } = deps;
  deps.trash = () => (folder) => does(folder, trash());
}

/** Another step about the clock is at work in the store until `free`; `waits`: a removal by order stands in line behind it. */
function busy(one: Pc) {
  let free = (): void => undefined;
  let queued = false;
  void one.w.store.inTurn(CLOCK, () => new Promise<void>((resolve) => { free = resolve; }));
  const inTurn = one.w.store.inTurn.bind(one.w.store);
  one.w.store.inTurn = (id, work) => { queued = true; return inTurn(id, work); };
  return { free: () => free(), waits: () => until('the removal stands in line', () => queued) };
}

/** Cleo's PC with the clock that a CEO ordered for the company. */
async function withClock(t: Parameters<typeof pc>[0]) {
  const one = await pc(t, 'cleo-1');
  const entry = one.s.put(CLOCK, PAGE);
  await one.stands(one.send(entry, COMPANY, 'human'), 'done');
  await rest();
  return { one, entry };
}

for (const [name, scope, more] of [['for the company', COMPANY, {}], ['for this PC', on('cleo-1'), { whose: 'per_cleo' }]] as const) {
  test(`ordered again ${name} while the folder goes to the Recycle Bin, it is installed again`, async (t) => {
    const { one, entry } = await withClock(t);
    let goes = false;
    bin(one, async (folder, real) => { goes = true; await rest(); await real(folder); });
    one.send(entry, COMPANY, 'human', { want: 'remove' });
    await until('the folder goes', () => goes);
    const again = one.send(entry, scope, 'human', more);
    await over(one, again);
    await rest();
    assert.deepEqual(how(one, again), [true, 'done', undefined]);
  });
}

for (const slow of [false, true]) {
  test(`ordered again while the removal stands in line, it is installed again${slow ? ', also when the look for the folder ends after it went' : ''}`, async (t) => {
    const { one, entry } = await withClock(t);
    const line = busy(one);
    one.send(entry, COMPANY, 'human', { want: 'remove' });
    await line.waits();
    if (slow) {
      const folderOf = one.w.store.folderOf.bind(one.w.store);
      one.w.store.folderOf = async (id) => {
        one.w.store.folderOf = folderOf; // only the first
        const here = await folderOf(id);
        await until('the folder is gone', () => !one.here());
        return here;
      };
    }
    const again = one.send(entry, on('cleo-1'), 'human', { whose: 'per_cleo' });
    await rest(50);
    line.free();
    await over(one, again);
    await rest();
    assert.deepEqual(how(one, again), [true, 'done', undefined]);
  });
}

test('ordered again while the removal stands in line, and then removed by hand, it stays away', async (t) => {
  const { one, entry } = await withClock(t);
  const line = busy(one);
  one.send(entry, COMPANY, 'human', { want: 'remove' });
  await line.waits();
  const again = one.send(entry, on('cleo-1'), 'human', { whose: 'per_cleo' });
  await rest(50);
  await one.w.plugins.remove('clock');
  line.free();
  await over(one, again);
  await rest();
  assert.deepEqual(how(one, again), [false, 'ended', 'absent']);
});

test('the folder is gone although the Recycle Bin says no: the removal is done', async (t) => {
  const { one, entry } = await withClock(t);
  let sawFolder = false;
  bin(one, async (folder) => {
    renameSync(folder, path.join(one.w.dir('.'), '..', 'gone'));
    sawFolder = one.rows.met(order); // a failed move can still have taken it; this order must know
    throw new Error('the bin said no');
  });
  const order = one.send(entry, COMPANY, 'human', { want: 'remove' });
  await over(one, order);
  await rest();
  assert.equal(sawFolder, true);
  assert.deepEqual(how(one, order), [false, 'done', undefined]);
});

test('a later update is marked as having met the plugin after a previous removal', async (t) => {
  const { one, entry } = await withClock(t);
  await one.stands(one.send(entry, COMPANY, 'human', { want: 'remove' }), 'done');
  assert.equal(one.here(), false);
  await one.stands(one.send(entry, COMPANY, 'human'), 'done');
  one.w.set({ trust: false });
  const update = one.send(one.s.put(CLOCK, { 'index.html': '<title>Clock 2</title>' }), COMPANY, 'human');
  await one.stands(update, 'asks');
  assert.ok(one.rows.met(update));
  await one.w.plugins.remove('clock');
  one.worker.poke();
  await over(one, update);
  assert.deepEqual(how(one, update), [false, 'ended', 'absent']);
});

test('a different local copy installed by the owner stays when the company removal waits', async (t) => {
  const { one, entry } = await withClock(t);
  const store = one.w.store;
  const inTurn = store.inTurn.bind(store);
  let replaced = false;
  store.inTurn = async (id, work) => {
    store.inTurn = inTurn;
    await one.w.plugins.remove('clock');
    await install(one.w, CLOCK); // same store entry and folder name, no longer the company's
    replaced = true;
    return inTurn(id, work);
  };
  const remove = one.send(entry, COMPANY, 'human', { want: 'remove' });
  await over(one, remove);
  assert.equal(replaced, true);
  assert.deepEqual(how(one, remove), [true, 'ended', 'own']);
});

test('her own order to remove it leaves alone the folder of her own that got its name meanwhile', async (t) => {
  const one = await pc(t, 'cleo-1');
  const entry = one.s.put(CLOCK, PAGE);
  await install(one.w, CLOCK);
  await rest();
  const line = busy(one);
  const order = one.send(entry, of('per_cleo'), 'per_cleo', { want: 'remove' });
  await line.waits();
  await one.w.plugins.remove('clock');
  const mine = path.join(one.w.dir('.'), '..', 'hers', 'clock');
  mkdirSync(mine, { recursive: true });
  writeFileSync(path.join(mine, 'index.html'), '<title>My own clock</title>');
  assert.deepEqual(await one.w.plugins.add(mine), { id: 'clock' });
  line.free();
  await over(one, order);
  await rest();
  assert.deepEqual(how(one, order), [true, 'done', undefined]);
});

test('one look reads the orders once, however many plugins they are about', async () => {
  const held = Array.from({ length: 12 }, (_, n) => ({ order: { id: `o${n}`, plugin: `ada.p${n}`, want: 'install', orderer: 'human' } }) as unknown as HeldOrder);
  let reads = 0;
  const asked: string[] = [];
  const met = new OrderMet({
    rows: { met: () => false } as unknown as OrderRows,
    store: { folderOf: async (id) => { asked.push(id); return undefined; } },
    now: () => 0,
  }, () => { reads++; return held; });
  met.look();
  met.look(); // both are one
  await rest(0);
  assert.deepEqual([reads, asked.length], [1, 12]);
});
