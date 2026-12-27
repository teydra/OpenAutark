// What an order does while the earlier folder of a broken-off update is put away, while its folder gets another name, and what
// an old note of the store does to a plugin the person installed since. The rig is order-pc.ts.
// Owns: these assertions only. Never: what the person here removes while an order waits (order-worker-removed.test.ts).

import assert from 'node:assert/strict';
import { existsSync, renameSync, rmSync } from 'node:fs';
import test, { type TestContext } from 'node:test';
import type { Order } from '../../../src/runtime/plugins/orders/order.ts';
import { Crash } from '../../../src/runtime/plugins/store/swap.ts';
import { until } from './code-helpers.ts';
import { COMPANY } from './order-helpers.ts';
import { pc } from './order-pc.ts';
import { CLICK, inPlugins, install, look } from './store-helpers.ts';

const CLOCK = 'ada.clock';
const PAGE = { 'index.html': '<!doctype html><title>Clock</title><p>12:00</p>' };
const LATER = { 'index.html': '<!doctype html><title>Clock</title><p>13:00</p>' };
type Pc = Awaited<ReturnType<typeof pc>>;

const rest = (ms = 400): Promise<void> => new Promise((resolve) => { setTimeout(resolve, ms); });
const over = (one: Pc, order: Order) => until(`${order.id} is over`, () => ['done', 'ended', 'failed'].includes(one.rows.note(order)?.stage ?? ''));
const how = (one: Pc, order: Order) => { const { stage, why } = one.rows.note(order) ?? {}; return [one.here(), stage, why]; };

/** No other event is needed to look again. A failure is an answer too, so it fails the assertion without a timeout. */
async function waits(one: Pc, order: Order, stage?: 'works'): Promise<void> {
  const timers = one.worker as unknown as { retry?: NodeJS.Timeout };
  await until('a retry is set', () => !!timers.retry || ['done', 'failed', 'ended'].includes(one.rows.note(order)?.stage ?? ''));
  assert.ok(timers.retry);
  assert.equal(one.rows.note(order)?.stage, stage);
}

/** Cleo's PC with the clock a CEO ordered; the next update after `breaks()` ends with the earlier folder put away. */
async function withClock(t: TestContext) {
  let stopAt = '';
  const one = await pc(t, 'cleo-1', { store: { step: (at) => { if (at === stopAt) { stopAt = ''; throw new Crash('held'); } } } });
  const first = one.s.put(CLOCK, PAGE);
  await one.stands(one.send(first, COMPANY, 'human'), 'done');
  await rest();
  return { one, first, breaks: (at = 'move') => { stopAt = at; } };
}

for (const want of ['install', 'remove', 'pause', 'resume'] as const) {
  test(`an order to ${want} that arrives while the earlier folder is put away is done once that is back`, async (t) => {
    const { one, breaks } = await withClock(t);
    if (want === 'resume') await one.stands(one.send(one.s.put(CLOCK, PAGE), COMPANY, 'human', { want: 'pause' }), 'done');
    const later = one.s.put(CLOCK, LATER);
    breaks();
    await over(one, one.send(later, COMPANY, 'human'));
    assert.equal(one.here(), false, 'the earlier folder is put away');
    const order = one.send(later, COMPANY, 'human', { want });
    await waits(one, order);
    await one.w.store.tick();
    one.worker.poke(); // its next try
    await over(one, order);
    await rest();
    assert.deepEqual(how(one, order), [want !== 'remove', 'done', undefined]);
    assert.deepEqual(one.w.state.paused, want === 'pause' ? ['clock'] : []);
    if (want === 'install') assert.equal((await one.w.store.folderOf(CLOCK))?.hash, later.hash);
  });
}

for (const want of ['remove', 'install'] as const) {
  test(`an order to ${want} the earlier version queued behind an interrupted update waits for the folder to come back`, async (t) => {
    const { one, first, breaks } = await withClock(t);
    const later = one.s.put(CLOCK, LATER);
    one.w.state.ahead += 2 * 60 * 60_000; // the store looks at the newer list
    const { shown } = await look(one.w, CLOCK);
    assert.equal(shown, later.hash);
    let free = (): void => undefined;
    let queued = false;
    void one.w.store.inTurn(CLOCK, () => new Promise<void>((resolve) => { free = resolve; }));
    breaks();
    const update = assert.rejects(one.w.store.install(CLOCK, CLICK, { shown, agreed: true }), Crash);
    const inTurn = one.w.store.inTurn.bind(one.w.store);
    one.w.store.inTurn = (id, work) => { queued = true; return inTurn(id, work); };
    const order = one.send(first, COMPANY, 'human', { want });
    try { await until('the order stands in line', () => queued); } finally { free(); }
    await update;
    await waits(one, order, want === 'install' ? 'works' : undefined);
    assert.equal(one.here(), false);
    await one.w.store.tick();
    one.worker.poke();
    await over(one, order);
    await rest();
    assert.deepEqual(how(one, order), [want === 'install', 'done', undefined]);
    if (want === 'install') assert.equal((await one.w.store.folderOf(CLOCK))?.hash, first.hash);
  });
}

test('a folder that gets another name while its removal stands in line is removed all the same', async (t) => {
  const { one } = await withClock(t);
  const entry = one.s.put(CLOCK, PAGE);
  let free = (): void => undefined;
  let queued = false;
  void one.w.store.inTurn(CLOCK, () => new Promise<void>((resolve) => { free = resolve; }));
  const inTurn = one.w.store.inTurn.bind(one.w.store);
  one.w.store.inTurn = (id, work) => { queued = true; return inTurn(id, work); };
  const order = one.send(entry, COMPANY, 'human', { want: 'remove' });
  await until('the removal stands in line', () => queued);
  renameSync(one.w.dir('clock'), one.w.dir('my-clock'));
  free();
  await over(one, order);
  await rest();
  assert.deepEqual([existsSync(one.w.dir('my-clock')), ...how(one, order)], [false, false, 'done', undefined]);
});

test("what she installed herself stays hers, also when a company's update had broken off before", async (t) => {
  const { one, breaks } = await withClock(t);
  const later = one.s.put(CLOCK, LATER);
  breaks();
  await over(one, one.send(later, COMPANY, 'human'));
  for (const name of inPlugins(one.w)) if (name.startsWith('.replaced-')) rmSync(one.w.dir(name), { recursive: true }); // by hand
  assert.equal(await install(one.w, CLOCK), 'clock');
  assert.equal(one.w.store.cameBy('clock'), undefined);
  assert.deepEqual(one.w.kv.list('plugin-store', 'swap:'), []);
  await one.w.store.tick(); // the next hour
  assert.equal(one.w.store.cameBy('clock'), undefined, 'the old note says nothing about it');
  const order = one.send(later, COMPANY, 'human', { want: 'remove' });
  await over(one, order);
  await rest();
  assert.deepEqual(how(one, order), [true, 'ended', 'own']);
});

test('the last check of a removal finds the folder held: it tries again, still asking who may remove it', async (t) => {
  const { one } = await withClock(t);
  const holds = one.w.store.holds.bind(one.w.store);
  one.w.store.holds = () => { throw Object.assign(new Error('held'), { code: 'EPERM' }); };
  const order = one.send(one.s.put(CLOCK, PAGE), COMPANY, 'human', { want: 'remove' });
  await waits(one, order);
  assert.ok(one.here());
  one.w.store.holds = holds;
  one.w.set({ trust: false });
  await one.stands(order, 'asks');
  assert.ok(one.here());
  assert.equal(one.worker.answer(one.worker.waiting()[0].mark, true), true);
  await one.stands(order, 'done');
  assert.equal(one.here(), false);
});

for (const at of ['move', 'record']) {
  test(`after an interrupted update the old copy is restored, even if a second try stops before "${at}"`, async (t) => {
    const { one, first, breaks } = await withClock(t);
    const later = one.s.put(CLOCK, LATER);
    breaks();
    await one.stands(one.send(later, COMPANY, 'human'), 'failed');
    assert.equal(one.w.store.aside(CLOCK), true);
    assert.ok((await look(one.w, CLOCK)).update, 'the earlier folder came back');
    assert.equal((await one.w.store.folderOf(CLOCK))?.hash, first.hash);
    breaks(at);
    await assert.rejects(install(one.w, CLOCK), Crash);
    await one.w.store.tick();
    assert.equal((await one.w.store.folderOf(CLOCK))?.hash, at === 'record' ? later.hash : first.hash);
    assert.deepEqual(one.w.store.cameBy('clock'), { orderer: 'human', on: 'company' });
  });

  test(`her own install after the old folder was deleted by hand stops before "${at}": only the copy that moved counts`, async (t) => {
    const { one, breaks } = await withClock(t);
    const { store, kv, plugins } = one.w;
    const later = one.s.put(CLOCK, LATER);
    breaks();
    await one.stands(one.send(later, COMPANY, 'human'), 'failed');
    assert.equal(store.aside(CLOCK), true);
    for (const name of inPlugins(one.w)) if (name.startsWith('.replaced-')) rmSync(one.w.dir(name), { recursive: true });
    assert.equal(store.aside(CLOCK), false);
    breaks(at);
    await assert.rejects(install(one.w, CLOCK), Crash);
    const notes = kv.list<{ prior?: string[] }>('plugin-store', 'swap:');
    assert.equal(notes.length, 2);
    // Take away luck with the keys: the new note would be read first, followed by the old one.
    const last = notes.find(({ value }) => value.prior?.length)!;
    kv.delete('plugin-store', last.key);
    kv.set('plugin-store', 'swap:!', last.value, Date.now());
    kv.set('plugin-store', 'looked', Date.now(), Date.now()); // no daily look to tell the windows instead
    let told = false;
    const changed = plugins.changed.bind(plugins);
    plugins.changed = () => { told = true; changed(); };
    await store.tick();
    assert.ok(told, 'the windows hear that the repair ended');
    assert.deepEqual(kv.list('plugin-store', 'swap:'), []);
    const here = await store.folderOf(CLOCK);
    assert.deepEqual(here, at === 'record' ? { name: 'clock', hash: later.hash } : undefined);
    if (here) assert.equal(store.cameBy(here.name), undefined, 'the old note cannot give her copy to the company');
  });
}
