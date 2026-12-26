// What must not happen when a PC does an order: something the person here took back by a no, or that was replaced or cancelled
// while this PC was at it, and one order passing for another with the same id. And what the CEOs do not get to read about a
// plugin that was somebody's own. The rig is order-pc.ts.
// Owns: these assertions only. Never: what an order does when nothing comes between (order-worker.test.ts).

import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { orderKey, reportKey, type Order } from '../../../src/runtime/plugins/orders/order.ts';
import { until } from './code-helpers.ts';
import { COMPANY, of, on } from './order-helpers.ts';
import { idOf, pc } from './order-pc.ts';
import { install, LIST } from './store-helpers.ts';

const CLOCK = 'ada.clock';
const PAGE = { 'index.html': '<!doctype html><title>Clock</title><p>12:00</p>' };
const LATER = { 'index.html': '<!doctype html><title>Clock</title><p>13:00</p>' };
const LONG = { ...PAGE, 'long.txt': 'x'.repeat(3 * 1024 * 1024) };
type Pc = Awaited<ReturnType<typeof pc>>;

const rest = (ms = 300): Promise<void> => new Promise((resolve) => { setTimeout(resolve, ms); });
/** The only question that stands here, as its mark. */
const asked = ({ worker }: Pc): string => { const all = worker.waiting(); assert.equal(all.length, 1); return all[0].mark; };
async function agree(one: Pc, order: Order): Promise<void> {
  await one.stands(order, 'asks');
  assert.equal(one.worker.answer(asked(one), true), true);
  await one.stands(order, 'done');
}
const told = ({ rows }: Pc, side: 'own' | 'company') => rows.report(reportKey('cleo-1', side))?.plugins;

test('a no after the yes ends the order while it downloads', async (t) => {
  const one = await pc(t, 'cleo-1', { trust: false });
  const entry = one.s.put(CLOCK, LONG);
  const order = one.send(entry, COMPANY, 'human');
  await one.stands(order, 'asks');
  const mark = asked(one);
  assert.equal(one.worker.waiting()[0].agreed, undefined);
  assert.equal(one.worker.answer(mark, true), true);
  await until('it downloads', () => one.s.asked.includes(one.s.fileAt(entry, 'long.txt')));
  assert.deepEqual(one.worker.waiting().map((waits) => [waits.mark, waits.agreed]), [[mark, true]], 'it still stands there, with its yes');
  assert.equal(one.worker.answer(mark, false), true);
  await rest(3000);
  assert.deepEqual([one.here(), one.rows.note(order)?.stage, one.rows.note(order)?.why, one.worker.waiting()], [false, 'ended', 'no', []]);
});

test('a no after the yes ends the order while the store cannot be reached', async (t) => {
  const one = await pc(t, 'cleo-1', { trust: false });
  const order = one.send(one.s.put(CLOCK, PAGE), COMPANY, 'human');
  const list = one.s.served.get(LIST)!;
  one.s.served.set(LIST, 500);
  await one.stands(order, 'asks');
  const mark = asked(one);
  assert.equal(one.worker.answer(mark, true), true);
  await until('it waits for the store', () => one.rows.note(order)?.why === 'offline');
  assert.equal(one.worker.waiting()[0].agreed, true);
  assert.equal(one.worker.answer(mark, false), true);
  one.s.served.set(LIST, list);
  one.w.state.ahead = 2 * 60 * 60_000;
  one.worker.poke();
  await rest();
  assert.deepEqual([one.here(), one.rows.note(order)?.stage, one.rows.note(order)?.why, one.worker.waiting()], [false, 'ended', 'no', []]);
});

test('a no while the download breaks off stays a no, and nothing is tried again', async (t) => {
  const one = await pc(t, 'cleo-1', { trust: false });
  const order = one.send(one.s.put(CLOCK, PAGE), COMPANY, 'human');
  one.s.served.set(LIST, 500);
  await one.stands(order, 'asks');
  const mark = asked(one);
  const ordered = one.w.store.ordered.bind(one.w.store);
  let tries = 0;
  one.w.store.ordered = async (...args) => {
    tries++;
    try { return await ordered(...args); } catch (error) { assert.equal(one.worker.answer(mark, false), true); throw error; }
  };
  assert.equal(one.worker.answer(mark, true), true);
  await one.stands(order, 'ended');
  await rest();
  assert.deepEqual([tries, one.rows.note(order)?.stage, one.rows.note(order)?.why], [1, 'ended', 'no']);
});

test('once the folder goes, a no comes too late and is not taken', async (t) => {
  const one = await pc(t, 'cleo-1', { trust: false });
  const entry = one.s.put(CLOCK, PAGE);
  await agree(one, one.send(entry, COMPANY, 'human'));
  const order = one.send(entry, COMPANY, 'human', { want: 'remove' });
  await one.stands(order, 'asks');
  const mark = asked(one);
  const remove = one.w.plugins.remove.bind(one.w.plugins);
  let taken: boolean | undefined;
  one.w.plugins.remove = async (id, still) => remove(id, () => { still?.(); taken = one.worker.answer(mark, false); });
  assert.equal(one.worker.answer(mark, true), true);
  await one.stands(order, 'done');
  assert.deepEqual([taken, one.here(), one.rows.note(order)?.why], [false, false, undefined]);
});

test('a no while the code of a plugin is being stopped for its removal still counts: it stays', async (t) => {
  const one = await pc(t, 'cleo-1', { trust: false });
  const entry = one.s.put(CLOCK, PAGE);
  await agree(one, one.send(entry, COMPANY, 'human'));
  const order = one.send(entry, COMPANY, 'human', { want: 'remove' });
  await one.stands(order, 'asks');
  const mark = asked(one);
  const remove = one.w.plugins.remove.bind(one.w.plugins);
  let taken: boolean | undefined;
  one.w.plugins.remove = async (...args) => { taken = one.worker.answer(mark, false); return remove(...args); };
  assert.equal(one.worker.answer(mark, true), true);
  await one.stands(order, 'ended');
  await rest();
  assert.deepEqual([taken, one.here(), one.rows.note(order)?.why], [true, true, 'no']);
});

test('once an installed folder gets its place, a no comes too late and is not taken', async (t) => {
  const one = await pc(t, 'cleo-1', { trust: false });
  const order = one.send(one.s.put(CLOCK, PAGE), COMPANY, 'human');
  await one.stands(order, 'asks');
  const mark = asked(one);
  const ordered = one.w.store.ordered.bind(one.w.store);
  let taken: boolean | undefined;
  one.w.store.ordered = (id, how) => ordered(id, { ...how, still: () => { how.still(); queueMicrotask(() => { taken = one.worker.answer(mark, false); }); } });
  assert.equal(one.worker.answer(mark, true), true);
  await until('the no was said', () => taken !== undefined);
  await one.stands(order, 'done');
  assert.deepEqual([taken, one.here(), one.rows.note(order)?.why], [false, true, undefined]);
});

test('an order that is cancelled or replaced just now changes nothing about how a plugin came here', async (t) => {
  for (const how of ['cancelled', 'replaced'] as const) {
    const one = await pc(t, 'cleo-1', { trust: false });
    const entry = one.s.put(CLOCK, PAGE);
    await agree(one, one.send(entry, on('cleo-1'), 'human'));
    const close = { orderer: 'human', on: 'device' };
    assert.deepEqual(one.w.store.cameBy('clock'), close);
    await rest();
    const folderOf = one.w.store.folderOf.bind(one.w.store);
    let wide: Order | undefined;
    let looks = 0;
    one.w.store.folderOf = async (id) => {
      const found = await folderOf(id);
      if (!wide || ++looks < 2) return found; // the second look is the one right before it would be noted
      const now = wide;
      wide = undefined;
      if (now && how === 'cancelled') one.rows.drop(orderKey(now), 'came');
      if (now && how === 'replaced') one.rows.take({ ...now, id: idOf(700), pin: { ...now.pin!, hash: 'c'.repeat(64) } }, 'human', Date.now());
      return found;
    };
    wide = one.send(entry, COMPANY, 'human');
    await until('it was looked for', () => wide === undefined);
    await rest();
    assert.deepEqual(one.w.store.cameBy('clock'), close, how);
  }
});

test('she changed files of her own plugin: the CEOs read that it is hers, and not that', async (t) => {
  const one = await pc(t, 'cleo-1');
  one.s.put(CLOCK, PAGE);
  await install(one.w, CLOCK);
  writeFileSync(path.join(one.w.dir('clock'), 'index.html'), '<!doctype html><title>Clock</title><p>mine</p>');
  const order = one.send(one.s.put(CLOCK, LATER), COMPANY, 'human');
  await one.stands(order, 'failed');
  assert.equal(one.rows.note(order)?.why, 'changed');
  await until('the CEOs can read it', () => told(one, 'company')?.[0]?.order !== undefined);
  assert.deepEqual(told(one, 'company'), [{ folder: 'clock', store: CLOCK, is: 'absent', order: { id: order.id, stage: 'ended', why: 'own' } }]);
  assert.equal(told(one, 'own')?.[0]?.order?.why, 'changed', 'on her own PCs she reads why');
});

test('one id for "this PC" and "the whole company": what is done stays done', async (t) => {
  const one = await pc(t, 'cleo-1');
  const entry = one.s.put(CLOCK, PAGE);
  const wide = one.send(entry, COMPANY, 'human');
  const close = one.send(entry, on('cleo-1'), 'human', { id: wide.id });
  await one.stands(close, 'done');
  await rest();
  assert.equal(one.rows.note(close)?.stage, 'done');
  await one.w.plugins.remove('clock');
  one.worker.poke();
  await rest();
  assert.deepEqual([one.here(), one.rows.note(close)?.stage], [false, 'done'], 'and is not done a second time');
});

test('what somebody ordered for their own PCs is their own: once the PC is another person\'s, no order of a CEO takes it away', async (t) => {
  for (const scope of [on('ada-2'), of('human')]) {
    const one = await pc(t, 'ada-2');
    const entry = one.s.put(CLOCK, PAGE);
    await one.stands(one.send(entry, scope, 'human'), 'done');
    one.given('per_dan');
    const order = one.send(entry, COMPANY, 'human', { want: 'remove' });
    await one.stands(order, 'ended');
    assert.deepEqual([one.here(), one.rows.note(order)?.why], [true, 'own'], scope.on);
  }
});
