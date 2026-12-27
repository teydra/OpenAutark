// What the person here does to a plugin themselves while an order about it waits or is being done: what they removed stays
// away until somebody orders anew, and what they installed themselves is not met by an order that saw the PC without it.
// The rig is order-pc.ts.
// Owns: these assertions only. Never: a no, or an order replaced meanwhile (order-worker-no.test.ts).

import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { reportKey, type First, type Order } from '../../../src/runtime/plugins/orders/order.ts';
import { Crash } from '../../../src/runtime/plugins/store/swap.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { until } from './code-helpers.ts';
import { COMPANY, of, on } from './order-helpers.ts';
import { idOf, pc } from './order-pc.ts';
import { CLICK, install, LIST, look, market, type Entry } from './store-helpers.ts';

const CLOCK = 'ada.clock';
const PAGE = { 'index.html': '<!doctype html><title>Clock</title><p>12:00</p>' };
const LATER = { 'index.html': '<!doctype html><title>Clock</title><p>13:00</p>' };
const long = (files: Record<string, string>) => ({ ...files, 'long.txt': 'x'.repeat(3 * 1024 * 1024) });
type Pc = Awaited<ReturnType<typeof pc>>;

const rest = (ms = 400): Promise<void> => new Promise((resolve) => { setTimeout(resolve, ms); });
const over = (one: Pc, order: Order) => until(`${order.id} is over`, () => ['done', 'ended', 'failed'].includes(one.rows.note(order)?.stage ?? ''));
const how = (one: Pc, order: Order) => { const { stage, why } = one.rows.note(order) ?? {}; return [one.here(), stage, why]; };
const told = (one: Pc) => one.rows.report(reportKey('cleo-1', 'company'))?.plugins;
/** The install a pause stands on, as a PC of its orderer sends it along. */
const first = ({ commit, hash, dashboard, program, internet }: Entry, id = idOf(800)): { first: First } => ({ first: { id, pin: { commit, hash }, access: { dashboard, program, internet } } });
/** The store cannot be reached; the answer brings it back, hours later. */
function away(one: Pc): () => void {
  const list = one.s.served.get(LIST)!;
  one.s.served.set(LIST, 500);
  one.w.state.ahead += 2 * 60 * 60_000;
  return () => { one.s.served.set(LIST, list); one.w.state.ahead += 9 * 60 * 60_000; one.worker.poke(); };
}

for (const [name, orderer, scope, trust] of [
  ["a CEO's, for the company", 'human', COMPANY, true], ['her own, for all her PCs', 'per_cleo', of('per_cleo'), true],
  ["a CEO's with her yes, in Secure mode", 'human', COMPANY, false],
] as const) {
  test(`removed by hand while an update waits for the store, it stays away: ${name}`, async (t) => {
    const one = await pc(t, 'cleo-1', { trust });
    one.s.put(CLOCK, PAGE);
    await install(one.w, CLOCK);
    const entry = one.s.put(CLOCK, LATER);
    const back = away(one);
    const order = one.send(entry, scope, orderer);
    if (!trust) { await one.stands(order, 'asks'); assert.equal(one.worker.answer(one.worker.waiting()[0].mark, true), true); }
    await until('it waits for the store', () => one.rows.note(order)?.why === 'offline');
    await one.w.plugins.remove('clock');
    back();
    await over(one, order);
    await rest();
    assert.deepEqual(how(one, order), [false, 'ended', 'absent']);
    if (!trust) return;
    await one.stands(one.send(entry, scope, orderer), 'done');
    assert.equal(one.here(), true, 'a new order brings it back');
  });
}

test('an order that waited behind another one does not bring back what was removed meanwhile', async (t) => {
  const one = await pc(t, 'cleo-1');
  one.s.put(CLOCK, PAGE);
  await install(one.w, CLOCK);
  const entry = one.s.put(CLOCK, LATER);
  const back = away(one);
  const wide = one.send(entry, COMPANY, 'human');
  const close = one.send(entry, on('cleo-1'), 'per_cleo');
  await until('the closest waits for the store', () => one.rows.note(close)?.why === 'offline');
  await one.w.plugins.remove('clock');
  back();
  await over(one, wide);
  await rest();
  assert.deepEqual([how(one, close), how(one, wide)], [[false, 'ended', 'absent'], [false, 'ended', 'absent']]);
});

test('a question about an update goes with the plugin, and Trust AI later does not bring it back', async (t) => {
  const one = await pc(t, 'cleo-1', { trust: false });
  one.s.put(CLOCK, PAGE);
  await install(one.w, CLOCK);
  const order = one.send(one.s.put(CLOCK, LATER), COMPANY, 'human');
  await one.stands(order, 'asks');
  await one.w.plugins.remove('clock');
  await one.stands(order, 'ended');
  assert.deepEqual(one.worker.waiting(), []);
  one.w.set({ trust: true });
  one.worker.poke();
  await rest();
  assert.deepEqual(how(one, order), [false, 'ended', 'absent']);
});

for (const moment of ['right before the store looks', 'while it downloads'] as const) {
  test(`removed ${moment}, an update does not bring it back`, async (t) => {
    const one = await pc(t, 'cleo-1');
    one.s.put(CLOCK, PAGE);
    await install(one.w, CLOCK);
    const entry = one.s.put(CLOCK, long(LATER));
    if (moment === 'right before the store looks') {
      const ordered = one.w.store.ordered.bind(one.w.store);
      one.w.store.ordered = async (...args) => { if (one.here()) await one.w.plugins.remove('clock'); return ordered(...args); };
    }
    const order = one.send(entry, COMPANY, 'human');
    if (moment === 'while it downloads') {
      await until('it downloads', () => one.s.asked.includes(one.s.fileAt(entry, 'long.txt')));
      await one.w.plugins.remove('clock');
    }
    await over(one, order);
    await rest();
    assert.deepEqual(how(one, order), [false, 'ended', 'absent']);
  });
}

for (const [name, scope, orderer] of [["a CEO's", COMPANY, 'human'], ['her own', of('per_cleo'), 'per_cleo']] as const) {
  for (const moment of ['lies behind it', 'comes meanwhile'] as const) {
    test(`removed while this PC is busy with another plugin, it stays away: ${name} order ${moment}`, async (t) => {
      const one = await pc(t, 'cleo-1');
      one.s.put(CLOCK, PAGE);
      await install(one.w, CLOCK);
      await rest();
      const slow = one.s.put('ada.alarm', long(PAGE));
      const entry = one.s.put(CLOCK, LATER);
      const other = one.send(slow, COMPANY, 'human', { plugin: 'ada.alarm' });
      const early = moment === 'lies behind it' ? one.send(entry, scope, orderer) : undefined;
      await until('the other one downloads', () => one.s.asked.includes(one.s.fileAt(slow, 'long.txt')));
      const order = early ?? one.send(entry, scope, orderer);
      if (!early) await rest(20);
      assert.equal(one.rows.note(order), undefined, 'nothing has looked at it yet');
      await one.w.plugins.remove('clock');
      await over(one, other);
      await over(one, order);
      await rest();
      assert.deepEqual([one.rows.note(other)?.stage, how(one, order)], ['done', [false, 'ended', 'absent']]);
    });
  }
}

test('removed between the last look and the store, an update does not bring it back', async (t) => {
  const one = await pc(t, 'cleo-1');
  one.s.put(CLOCK, PAGE);
  await install(one.w, CLOCK);
  await rest();
  const folderOf = one.w.store.folderOf.bind(one.w.store);
  let looks = 0;
  one.w.store.folderOf = async (id) => {
    const here = await folderOf(id);
    if (++looks === 2) await one.w.plugins.remove('clock'); // the first is made as the order comes, the second by the pass
    return here;
  };
  const order = one.send(one.s.put(CLOCK, LATER), COMPANY, 'human');
  await over(one, order);
  await rest();
  assert.ok(looks >= 3);
  assert.deepEqual(how(one, order), [false, 'ended', 'absent']);
});

for (const want of ['pause', 'resume'] as const) {
  test(`an install that met the plugin does not bring it back through a ${want} that takes its place`, async (t) => {
    const one = await pc(t, 'cleo-1');
    one.s.put(CLOCK, PAGE);
    await install(one.w, CLOCK);
    const entry = one.s.put(CLOCK, LATER);
    const back = away(one);
    const waits = one.send(entry, COMPANY, 'human');
    await until('it waits for the store', () => one.rows.note(waits)?.why === 'offline');
    await rest();
    back();
    await one.w.plugins.remove('clock');
    const order = one.send(entry, COMPANY, 'human', { want, ...first(entry, waits.id) }); // before a pass has seen that it is gone
    await over(one, order);
    await rest();
    assert.deepEqual(how(one, order), [false, 'ended', 'absent']);
  });
}

test('nor does a resume, when only the pause before it had met the plugin', async (t) => {
  const one = await pc(t, 'cleo-1');
  one.s.put(CLOCK, PAGE);
  await install(one.w, CLOCK);
  await rest();
  const slow = one.s.put('ada.alarm', long(PAGE));
  const entry = one.s.put(CLOCK, LATER);
  one.send(slow, COMPANY, 'human', { plugin: 'ada.alarm' });
  await until('the other one downloads', () => one.s.asked.includes(one.s.fileAt(slow, 'long.txt')));
  one.send(entry, COMPANY, 'human', { want: 'pause', ...first(entry) }); // the install itself never came here
  await rest(20);
  await one.w.plugins.remove('clock');
  const order = one.send(entry, COMPANY, 'human', { want: 'resume', ...first(entry) });
  await over(one, order);
  await rest();
  assert.deepEqual(how(one, order), [false, 'ended', 'absent']);
});

test('the folder went but cleanup failed: never turn that into success, and keep the details on this PC', async (t) => {
  const one = await pc(t, 'cleo-1', { afterRemove: async () => { throw new WorkforceError('conflict', 'private local detail'); } });
  const entry = one.s.put(CLOCK, PAGE);
  await one.stands(one.send(entry, COMPANY, 'human'), 'done');
  const order = one.send(entry, COMPANY, 'human', { want: 'remove' });
  await over(one, order);
  assert.deepEqual(how(one, order), [false, 'failed', 'other']);
  one.worker.poke();
  await until('the report says that it failed', () => told(one)?.[0]?.order?.stage === 'failed');
  assert.deepEqual(told(one)?.[0]?.order, { id: order.id, stage: 'failed', why: 'other' });
  assert.equal(one.notices.filter(({ title }) => title.includes('could not be deleted')).length, 1);
  assert.doesNotMatch(JSON.stringify([one.warned, one.notices, told(one)]), /private local detail/);
});

test('a settings failure does not stop file cleanup or become a successful order', async (t) => {
  const cleaned: string[] = [];
  const one = await pc(t, 'cleo-1', {
    settings: () => ({
      check: async () => {}, look: () => {}, needs: () => [],
      remove: async () => { throw new Error('private form detail'); },
    }),
    afterRemove: async (folder) => { cleaned.push(folder); },
  });
  const entry = one.s.put(CLOCK, PAGE);
  await one.stands(one.send(entry, COMPANY, 'human'), 'done');
  const order = one.send(entry, COMPANY, 'human', { want: 'remove' });
  await over(one, order);
  assert.deepEqual(cleaned, ['clock']);
  assert.deepEqual(how(one, order), [false, 'failed', 'other']);
  assert.equal(one.notices.filter(({ title }) => title.includes('could not be deleted')).length, 1);
  assert.doesNotMatch(JSON.stringify([one.warned, one.notices, told(one)]), /private form detail/);
});

test('an update that broke off with the earlier folder held says why, even after it comes back', async (t) => {
  let breaks = false;
  const one = await pc(t, 'cleo-1', { store: { step: (at) => { if (breaks && at === 'move') throw new Crash('held'); } } });
  await one.stands(one.send(one.s.put(CLOCK, PAGE), COMPANY, 'human'), 'done');
  breaks = true;
  const order = one.send(one.s.put(CLOCK, LATER), COMPANY, 'human');
  await over(one, order);
  assert.match(one.warned.join('\n'), /could not be carried out.*held/, 'the log names what held it');
  assert.deepEqual(how(one, order), [false, 'failed', 'other']);
  await one.w.store.tick();
  assert.deepEqual(how(one, order), [true, 'failed', 'other']);
});

test('an install that failed while the plugin lay here does not come back with a pause after it was removed', async (t) => {
  const one = await pc(t, 'cleo-1');
  await one.stands(one.send(one.s.put(CLOCK, PAGE), COMPANY, 'human'), 'done');
  writeFileSync(path.join(one.w.dir('clock'), 'index.html'), 'changed by her');
  const entry = one.s.put(CLOCK, LATER);
  const failed = one.send(entry, COMPANY, 'human');
  await one.stands(failed, 'failed');
  assert.equal(one.rows.note(failed)?.why, 'changed');
  await one.w.plugins.remove('clock');
  const pause = one.send(entry, COMPANY, 'human', { want: 'pause', ...first(entry, failed.id) });
  await over(one, pause);
  await rest();
  assert.deepEqual(how(one, pause), [false, 'ended', 'absent']);
});

test('she changed files of her own plugin and then removed it: the CEOs do not read that she had changed it', async (t) => {
  const one = await pc(t, 'cleo-1');
  one.s.put(CLOCK, PAGE);
  await install(one.w, CLOCK);
  writeFileSync(path.join(one.w.dir('clock'), 'index.html'), 'changed by her');
  const order = one.send(one.s.put(CLOCK, LATER), COMPANY, 'human');
  await one.stands(order, 'failed');
  await one.w.plugins.remove('clock');
  one.worker.poke();
  await until('the CEOs read that it is not there', () => told(one)?.[0]?.order?.why === 'absent');
  assert.deepEqual(told(one), [{ folder: 'clock', store: CLOCK, is: 'absent', order: { id: order.id, stage: 'ended', why: 'absent' } }]);
});

for (const moment of ['a moment before the order does', 'and her download still runs'] as const) {
  test(`a CEO's pause that would bring a plugin leaves alone what she installs herself, ${moment}`, async (t) => {
    const one = await pc(t, 'cleo-1');
    const entry = one.s.put(CLOCK, moment === 'and her download still runs' ? long(PAGE) : PAGE);
    const { shown } = await look(one.w, CLOCK);
    let hers: Promise<unknown> | undefined;
    const click = (): void => { hers = one.w.store.install(CLOCK, CLICK, { shown, agreed: true }); };
    if (moment === 'and her download still runs') click(); else {
      const ordered = one.w.store.ordered.bind(one.w.store);
      one.w.store.ordered = (...args) => { if (!hers) click(); return ordered(...args); }; // the order has looked already, and found nothing
    }
    const pause = one.send(entry, COMPANY, 'human', { want: 'pause', ...first(entry) });
    await over(one, pause);
    await hers;
    assert.deepEqual(how(one, pause), [true, 'ended', 'own']);
    assert.deepEqual([one.w.store.cameBy('clock'), [...one.w.state.paused]], [undefined, []]);
  });
}

test("a CEO's removal does not take what she installed herself while the order was looking", async (t) => {
  const one = await pc(t, 'cleo-1');
  const entry = one.s.put(CLOCK, PAGE);
  await one.stands(one.send(entry, COMPANY, 'human'), 'done');
  await rest();
  const remove = one.w.plugins.remove.bind(one.w.plugins);
  let hers = false;
  one.w.plugins.remove = async (id, still) => remove(id, still && (() => { // right before the folder goes; the company's copy was judged before
    if (!hers) { hers = true; one.w.store.removed('clock'); } // her own copy lies there now, no order brought it
    still();
  }));
  const order = one.send(entry, COMPANY, 'human', { want: 'remove' });
  await until('the removal has come to the folder', () => hers);
  await rest();
  assert.equal(one.here(), true);
});

test('a removal waits until her update of the same plugin is through, and then takes it', async (t) => {
  const one = await pc(t, 'cleo-1');
  await one.stands(one.send(one.s.put(CLOCK, PAGE), COMPANY, 'human'), 'done');
  await rest();
  const entry = one.s.put(CLOCK, long(LATER));
  one.w.state.ahead += 2 * 60 * 60_000;
  const { shown } = await look(one.w, CLOCK);
  await rest();
  const folderOf = one.w.store.folderOf.bind(one.w.store);
  let looks = 0;
  let hers: Promise<unknown> | undefined;
  one.w.store.folderOf = async (id) => {
    const here = await folderOf(id);
    if (++looks === 3) hers = one.w.store.install(CLOCK, CLICK, { shown, agreed: true }); // after the last look of the order
    return here;
  };
  const order = one.send(entry, COMPANY, 'human', { want: 'remove' });
  await over(one, order);
  assert.deepEqual(await hers, { step: 'done', plugin: 'clock' });
  await rest();
  assert.deepEqual(how(one, order), [false, 'done', undefined]);
});

test('during an update, while the folder is moved, the plugin is still said to be here', async (t) => {
  let store: Awaited<ReturnType<typeof market>>['w']['store'] | undefined;
  let looked: Promise<{ name: string; hash: string } | undefined> | undefined;
  const { s, w } = await market(t, { store: { step: (at) => { if (at === 'move' && store) looked = store.folderOf(CLOCK); } } });
  s.put(CLOCK, PAGE);
  await install(w, CLOCK);
  store = w.store;
  const entry = s.put(CLOCK, LATER);
  w.state.ahead = 2 * 60 * 60_000;
  await install(w, CLOCK);
  assert.deepEqual(await looked, { name: 'clock', hash: entry.hash });
});
