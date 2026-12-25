// What a PC does with the orders for it: real rows, a real store on this PC (store-helpers.ts), real folders and programs, and
// the small company of order-helpers.ts as its users and devices. Only the clock runs ahead where a test waits for a retry.
// Owns: these assertions only. Never: who may order what (order-rules.test.ts), or how a row travels.

import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import test, { type TestContext } from 'node:test';
import type { NotificationInput } from '../../../src/runtime/contracts.ts';
import type { Numbers } from '../../../src/runtime/numbers/types.ts';
import { barOf, orderKey, reportKey, type Order, type Stage } from '../../../src/runtime/plugins/orders/order.ts';
import { onOrderRows, OrderRows } from '../../../src/runtime/plugins/orders/store.ts';
import { OrderWorker } from '../../../src/runtime/plugins/orders/worker.ts';
import { OWN_BAR, type PluginChoice, type PluginPatch } from '../../../src/shared/model/plugins.ts';
import { until, version, type WorldOptions } from './code-helpers.ts';
import { company, COMPANY, on, order } from './order-helpers.ts';
import { inPlugins, install, LIST, market, type Entry } from './store-helpers.ts';

const CLOCK = 'ada.clock';
const PAGE = { 'clock.html': '<!doctype html><title>Clock</title><p>12:00</p>' };
const idOf = (n: number): string => String(n).padStart(16, '0');

/** One PC of the company with its worker running. */
async function pc(t: TestContext, key: string, options: WorldOptions = {}) {
  let worker: OrderWorker | undefined;
  t.after(() => worker?.stop());
  const { s, w } = await market(t, options);
  const { db } = w.fixture.services;
  const people = company();
  const me = people.side(key);
  const rows = new OrderRows(db);
  const notices: Array<Pick<NotificationInput, 'title' | 'body' | 'route'>> = [];
  let bars: PluginChoice['bars'] = {};
  const numbers = {
    ...people.known, self: () => ({ device: me.device.n, user: me.user.n }), device: (n: number) => people.devices.find((one) => one.n === n),
  } as unknown as Numbers;
  worker = new OrderWorker({
    rows, listen: (listener) => onOrderRows(db, listener), bus: w.fixture.bus, numbers: () => numbers, secure: () => !w.state.trust, store: w.store, plugins: w.plugins,
    choice: () => ({ paused: w.state.paused, bars } as PluginChoice),
    choose: (patch: PluginPatch) => {
      if (patch.bars) bars = { ...bars, ...patch.bars };
      w.set(patch.paused ? { paused: patch.paused } : {});
    },
    deviceId: (one) => (one === 'ada-phone' ? 'dev_1' : undefined), deviceKey: (id) => (id === 'dev_1' ? 'ada-phone' : undefined),
    notify: (notice) => { notices.push(notice); }, now: () => Date.now() + w.state.ahead,
  });
  worker.start();
  let made = 0;
  return {
    s, w, rows, notices, worker, people, bars: () => bars,
    /** An order for the version this entry names, brought by a PC of its orderer. */
    send(entry: Entry, scope: Order['scope'], orderer: string, more: Partial<Order> = {}): Order {
      const { commit, hash, dashboard, program, internet } = entry;
      const whole = order(scope, orderer, { id: idOf(++made), pin: { commit, hash }, access: { dashboard, program, internet }, ...more });
      const { pin: _pin, access: _access, ...bare } = whole;
      const one = whole.want === 'install' ? whole : bare;
      rows.take(one, orderer, Date.now());
      return one;
    },
    stands: ({ id }: Order, stage: Stage) => until(`${id} is ${stage}, not ${JSON.stringify(rows.note(id))}`, () => rows.note(id)?.stage === stage),
    here: () => existsSync(w.dir('clock')),
  };
}

test('my order on my other PC installs exactly that version, says nothing, and is done once', async (t) => {
  const { s, w, rows, notices, worker, send, stands, here } = await pc(t, 'ada-2');
  const one = send(s.put(CLOCK, { ...PAGE, 'plugin.ts': version('one') }), on('ada-2'), 'human');
  await stands(one, 'done');
  assert.ok(here());
  await until('its program runs', () => w.ran().some(({ name }) => name === 'one'));
  assert.deepEqual(notices, []);
  assert.deepEqual(w.store.cameBy('clock'), { orderer: 'human', on: 'device' });
  await until('the report names it', () => rows.report(reportKey('ada-2', 'own'))?.plugins.some(({ store, order: about }) => store === CLOCK && about?.stage === 'done') === true);
  assert.equal(rows.report(reportKey('ada-2', 'company')), undefined, 'what I ordered for my own PC is nothing for the company');

  await w.plugins.remove('clock');
  worker.poke();
  await until('the report says it is gone', () => rows.report(reportKey('ada-2', 'own'))?.plugins.some(({ store, is }) => store === CLOCK && is === 'absent') === true);
  assert.equal(here(), false, 'removed by hand, it stays away until somebody orders anew');
});

test('a CEO\'s order for the company installs on a member\'s PC and tells the person who and what', async (t) => {
  const { s, rows, notices, send, stands, here } = await pc(t, 'cleo-1');
  const one = send(s.put(CLOCK, PAGE), COMPANY, 'human');
  await stands(one, 'done');
  assert.ok(here());
  await until('the person is told', () => notices.length === 1);
  assert.match(notices[0].title, /^“Clock” was installed on this PC$/);
  assert.match(notices[0].body ?? '', /^human ordered this for the whole company\. Its dashboard can read what is in Autark\. You can pause or remove it/);
  await until('the CEOs can read it', () => rows.report(reportKey('cleo-1', 'company'))?.plugins[0]?.order?.stage === 'done');
});

test('in Secure mode it waits for the person\'s yes, asked once; the yes holds for exactly what they were shown', async (t) => {
  const { s, w, rows, notices, worker, send, stands, here } = await pc(t, 'cleo-1', { trust: false });
  const entry = s.put(CLOCK, PAGE);
  const one = send(entry, COMPANY, 'human');
  await stands(one, 'asks');
  worker.poke();
  w.set({});
  await new Promise((resolve) => { setTimeout(resolve, 300); });
  assert.equal(notices.length, 1);
  assert.match(notices[0].title, /^May Autark install “Clock” on this PC\?$/);
  assert.equal(here(), false);
  assert.deepEqual(inPlugins(w).filter((name) => name === 'clock'), []);

  const [waits] = worker.waiting();
  assert.equal(worker.answer('0'.repeat(64), true), false);
  rows.take({ ...one, access: { dashboard: true, program: true, internet: true } }, 'human', Date.now()); // the same name, something else behind it
  assert.equal(worker.answer(waits.mark, true), false, 'that yes was for another access');
  rows.take(one, 'human', Date.now());
  assert.equal(worker.answer(waits.mark, true), true);
  await stands(one, 'done');
  assert.ok(here());
  assert.equal(worker.waiting().length, 0);
});

test('another CEO\'s order asks also with Trust AI, and a no ends it', async (t) => {
  const { s, worker, notices, send, stands, here } = await pc(t, 'ben-1');
  const one = send(s.put(CLOCK, PAGE), COMPANY, 'human');
  await stands(one, 'asks');
  assert.equal(notices.length, 1);
  assert.equal(worker.answer(worker.waiting()[0].mark, false), true);
  await stands(one, 'ended');
  worker.poke();
  await new Promise((resolve) => { setTimeout(resolve, 300); });
  assert.equal(here(), false);
  assert.equal(notices.length, 1);
});

test('the store moved on since: nothing is installed, and the report says why', async (t) => {
  const { s, rows, send, stands, here } = await pc(t, 'cleo-1');
  const old = s.put(CLOCK, PAGE);
  s.put(CLOCK, { 'clock.html': '<!doctype html><title>Clock</title><p>13:00</p>' });
  const one = send(old, COMPANY, 'human');
  await stands(one, 'failed');
  assert.equal(rows.note(one.id)?.why, 'newer');
  assert.equal(here(), false);
  await until('the CEOs can read why', () => rows.report(reportKey('cleo-1', 'company'))?.plugins[0]?.order?.why === 'newer');
});

test('more access than was said: nothing is installed', async (t) => {
  const { s, rows, send, stands, here } = await pc(t, 'cleo-1');
  const entry = s.put(CLOCK, { ...PAGE, 'plugin.ts': version('one') });
  const one = send(entry, COMPANY, 'human', { access: { dashboard: true, program: false, internet: false } });
  await stands(one, 'failed');
  assert.equal(rows.note(one.id)?.why, 'more');
  assert.equal(here(), false);
});

test('without the store it tries again later, and then does it', async (t) => {
  const { s, w, rows, worker, send, stands, here } = await pc(t, 'cleo-1');
  const entry = s.put(CLOCK, PAGE);
  const list = s.served.get(LIST)!;
  s.served.set(LIST, 500);
  const one = send(entry, COMPANY, 'human');
  await until('it waits for the store', () => rows.note(one.id)?.why === 'offline');
  assert.equal(rows.note(one.id)?.stage, 'works');
  s.served.set(LIST, list);
  worker.poke();
  await new Promise((resolve) => { setTimeout(resolve, 300); });
  assert.equal(here(), false, 'not before its time');
  w.state.ahead = 61_000;
  worker.poke();
  await stands(one, 'done');
  assert.ok(here());
});

test('cancelled while it downloads, nothing gets a place', async (t) => {
  const { s, w, rows, send, here } = await pc(t, 'cleo-1');
  const entry = s.put(CLOCK, { ...PAGE, 'long.txt': 'x'.repeat(3 * 1024 * 1024) });
  const one = send(entry, COMPANY, 'human');
  await until('it downloads', () => s.asked.includes(s.fileAt(entry, 'long.txt')));
  rows.drop(orderKey(one), 'came');
  await new Promise((resolve) => { setTimeout(resolve, 3000); });
  assert.equal(here(), false);
  assert.equal((await w.plugins.list()).length, 0);
  assert.notEqual(rows.note(one.id)?.stage, 'done');
});

test('a pause that was ordered ends by an order; one of the person\'s own does not', async (t) => {
  const { s, w, send, stands } = await pc(t, 'cleo-1');
  const entry = s.put(CLOCK, PAGE);
  await stands(send(entry, COMPANY, 'human'), 'done');
  await stands(send(entry, COMPANY, 'human', { want: 'pause' }), 'done');
  assert.deepEqual(w.state.paused, ['clock']);
  await stands(send(entry, COMPANY, 'human', { want: 'resume' }), 'done');
  assert.deepEqual(w.state.paused, []);
  w.set({ paused: ['clock'] });
  await stands(send(entry, COMPANY, 'human', { want: 'resume' }), 'ended');
  assert.deepEqual(w.state.paused, ['clock']);
});

test('an order to remove takes only what came by such an order', async (t) => {
  const { s, w, notices, send, stands, here } = await pc(t, 'cleo-1');
  const entry = s.put(CLOCK, PAGE);
  await install(w, CLOCK);
  await stands(send(entry, COMPANY, 'human', { want: 'remove' }), 'ended');
  assert.ok(here(), 'she installed it herself');
  await w.plugins.remove('clock');
  await stands(send(entry, COMPANY, 'human'), 'done');
  assert.ok(here());
  await stands(send(entry, COMPANY, 'human', { want: 'remove' }), 'done');
  assert.equal(here(), false);
  await until('she is told both', () => notices.length === 2);
  assert.match(notices[1].title, /^“Clock” was removed from this PC$/);
});

test('"not on this PC" holds against "in the whole company" of the same person', async (t) => {
  const { s, rows, people, worker, send, stands, here } = await pc(t, 'ada-2');
  assert.ok(people.side('ada-2'));
  const entry = s.put(CLOCK, PAGE);
  const wide = send(entry, COMPANY, 'human');
  const close = send(entry, on('ada-2'), 'human', { want: 'remove' });
  await stands(close, 'done');
  await stands(wide, 'ended');
  worker.poke();
  await new Promise((resolve) => { setTimeout(resolve, 300); });
  assert.equal(here(), false);
  assert.equal(rows.note(wide.id)?.stage, 'ended');
});

test('a bar that was set on another PC is this one\'s too, for its own window and for a phone', async (t) => {
  const { rows, bars, stands } = await pc(t, 'ada-2');
  const bar = { off: ['clock'], order: ['mail', 'clock'] };
  const set = (key: string, n: number): Order => ({
    scope: on('ada-2'), plugin: barOf(key), orderer: 'human', id: idOf(900 + n), want: 'bar', device: 'ada-1', whose: 'human', bar,
  });
  for (const [n, key] of ['ada-2', 'ada-phone'].entries()) {
    const one = set(key, n);
    rows.take(one, 'human', Date.now());
    await stands(one, 'done');
  }
  assert.deepEqual(bars(), { [OWN_BAR]: bar, dev_1: bar });
  await until('its report has both', () => Object.keys(rows.report(reportKey('ada-2', 'own'))?.bars ?? {}).length === 2);
  assert.deepEqual(rows.report(reportKey('ada-2', 'own'))?.bars, { 'ada-2': bar, 'ada-phone': bar });
});
