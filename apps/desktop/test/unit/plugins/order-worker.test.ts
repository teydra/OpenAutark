// What a PC does with the orders for it: real rows, a real store on this PC (store-helpers.ts), real folders and programs, and
// the small company of order-helpers.ts as its users and devices. Only the clock runs ahead where a test waits for a retry.
// Owns: these assertions only. Never: who may order what (order-rules.test.ts), or how a row travels.

import assert from 'node:assert/strict';
import test from 'node:test';
import { orderKey, reportKey, type First, type Order } from '../../../src/runtime/plugins/orders/order.ts';
import { until, version } from './code-helpers.ts';
import { COMPANY, of, on } from './order-helpers.ts';
import { idOf, pc } from './order-pc.ts';
import { inPlugins, install, LIST, type Entry } from './store-helpers.ts';

const CLOCK = 'ada.clock';
const PAGE = { 'index.html': '<!doctype html><title>Clock</title><p>12:00</p>' };
/** An install whose own row is gone: a pause or a resume took its place and hands it on. */
const missed = ({ commit, hash, dashboard, program, internet }: Entry, n = 900): First => ({ id: idOf(n), pin: { commit, hash }, access: { dashboard, program, internet } });
const aWhile = (): Promise<void> => new Promise((resolve) => { setTimeout(resolve, 300); });

test('my order on my other PC installs exactly that version, says nothing, and is done once', async (t) => {
  const { s, w, rows, notices, worker, send, stands, here } = await pc(t, 'ada-2');
  const one = send(s.put(CLOCK, { ...PAGE, 'plugin.ts': version('one') }), on('ada-2'), 'human');
  await stands(one, 'done');
  assert.ok(here());
  await until('its program runs', () => w.ran().some(({ name }) => name === 'one'));
  assert.deepEqual(notices, []);
  assert.equal(w.store.cameBy('clock'), undefined, 'what I ordered for my own PC is mine there too');
  await until('the report names it', () => rows.report(reportKey('ada-2', 'own'))?.plugins.some(({ store, order: about }) => store === CLOCK && about?.stage === 'done') === true);
  assert.deepEqual(rows.report(reportKey('ada-2', 'company')), { plugins: [] }, 'what I ordered for my own PC is nothing for the company');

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
  assert.equal(rows.note(one)?.why, 'newer');
  assert.equal(here(), false);
  await until('the CEOs can read why', () => rows.report(reportKey('cleo-1', 'company'))?.plugins[0]?.order?.why === 'newer');
});

test('more access than was said: nothing is installed', async (t) => {
  const { s, rows, send, stands, here } = await pc(t, 'cleo-1');
  const entry = s.put(CLOCK, { ...PAGE, 'plugin.ts': version('one') });
  const one = send(entry, COMPANY, 'human', { access: { dashboard: true, program: false, internet: false } });
  await stands(one, 'failed');
  assert.equal(rows.note(one)?.why, 'more');
  assert.equal(here(), false);
});

test('without the store it tries again later, and then does it', async (t) => {
  const { s, w, rows, worker, send, stands, here } = await pc(t, 'cleo-1');
  const entry = s.put(CLOCK, PAGE);
  const list = s.served.get(LIST)!;
  s.served.set(LIST, 500);
  const one = send(entry, COMPANY, 'human');
  await until('it waits for the store', () => rows.note(one)?.why === 'offline');
  assert.equal(rows.note(one)?.stage, 'works');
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
  assert.notEqual(rows.note(one)?.stage, 'done');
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

test('a PC that was off while a plugin was installed and paused everywhere gets it paused, and runs it once that goes on', async (t) => {
  const { s, w, send, stands, here } = await pc(t, 'ada-2');
  const entry = s.put(CLOCK, { ...PAGE, 'plugin.ts': version('one') });
  const first = missed(entry);
  await stands(send(entry, of('human'), 'human', { want: 'pause', first }), 'done');
  assert.ok(here());
  assert.deepEqual(w.state.paused, ['clock']);
  await aWhile();
  assert.deepEqual(w.ran(), [], 'its program never ran, not even for a moment');
  await stands(send(entry, of('human'), 'human', { want: 'resume', first }), 'done');
  await until('its program runs', () => w.ran().some(({ name }) => name === 'one'));
  assert.deepEqual(w.state.paused, []);
});

test('what was removed here by hand stays away when the plugin is paused or goes on everywhere', async (t) => {
  const { s, w, rows, send, stands, here } = await pc(t, 'ada-2');
  const entry = s.put(CLOCK, PAGE);
  const installed = send(entry, of('human'), 'human');
  await stands(installed, 'done');
  await w.plugins.remove('clock');
  const pause = send(entry, of('human'), 'human', { want: 'pause', first: { ...missed(entry), id: installed.id } });
  await stands(pause, 'ended');
  assert.equal(rows.note(pause)?.why, 'absent');
  assert.equal(here(), false);

  await install(w, CLOCK); // back by hand, before this PC heard of a second install
  const first = missed(entry);
  await stands(send(entry, of('human'), 'human', { want: 'pause', first }), 'done');
  assert.deepEqual(w.state.paused, ['clock']);
  await w.plugins.remove('clock');
  await stands(send(entry, of('human'), 'human', { want: 'resume', first }), 'ended');
  assert.equal(here(), false, 'the pause found it here, so that install is settled');
});

test('a pause that brings a plugin here asks like an install, and a no holds for the resume after it', async (t) => {
  const { s, w, rows, notices, worker, send, stands, here } = await pc(t, 'cleo-1', { trust: false });
  const entry = s.put(CLOCK, PAGE);
  const first = missed(entry);
  const pause = send(entry, COMPANY, 'human', { want: 'pause', first });
  await stands(pause, 'asks');
  assert.match(notices[0].title, /^May Autark install “Clock” on this PC\?$/);
  assert.match(notices[0].body, /ada\.clock/, 'whose it is stands there too');
  assert.deepEqual(worker.waiting().map(({ installs }) => installs), [first]);
  assert.equal(worker.answer(worker.waiting()[0].mark, false), true);
  await stands(pause, 'ended');
  assert.equal(rows.note(pause)?.why, 'no');
  const resume = send(entry, COMPANY, 'human', { want: 'resume', first });
  await stands(resume, 'ended');
  assert.equal(rows.note(resume)?.why, 'absent');
  assert.equal(here(), false);

  const second = send(entry, COMPANY, 'human', { want: 'pause', first: missed(entry, 901) });
  await stands(second, 'asks');
  assert.equal(worker.answer(worker.waiting()[0].mark, true), true);
  await stands(second, 'done');
  assert.ok(here());
  assert.deepEqual(w.state.paused, ['clock']);
});

test('a no to a pause on this PC is one to the install for the whole company that it stands on', async (t) => {
  const { s, rows, notices, worker, send, stands, here } = await pc(t, 'cleo-1', { trust: false });
  const entry = s.put(CLOCK, PAGE);
  const wide = send(entry, COMPANY, 'human');
  const close = send(entry, on('cleo-1'), 'human', { want: 'pause', first: { ...missed(entry), id: wide.id } });
  await stands(close, 'asks');
  assert.equal(worker.answer(worker.waiting()[0].mark, false), true);
  await stands(wide, 'ended');
  worker.poke();
  await aWhile();
  assert.deepEqual([here(), rows.note(close)?.why, worker.waiting().length, notices.length], [false, 'no', 0, 1]);
});

test('a yes counts for the person who gave it, not for whoever has the PC a moment later', async (t) => {
  const { s, rows, worker, given, send, stands, here } = await pc(t, 'cleo-1', { trust: false });
  const one = send(s.put(CLOCK, PAGE), COMPANY, 'human');
  await stands(one, 'asks');
  assert.equal(worker.answer(worker.waiting()[0].mark, true), true);
  given('per_dan');
  await aWhile();
  assert.deepEqual([here(), rows.note(one)?.stage], [false, 'asks']);
});

test('a no counts until the plugin gets its place, also right after a yes', async (t) => {
  for (const looks of [1, 2, 3]) {
    const { s, w, rows, worker, send, stands, here } = await pc(t, 'cleo-1', { trust: false });
    const one = send(s.put(CLOCK, PAGE), COMPANY, 'human');
    await stands(one, 'asks');
    const [{ mark }] = worker.waiting();
    const folderOf = w.store.folderOf.bind(w.store);
    let left = looks;
    w.store.folderOf = async (id) => {
      const found = await folderOf(id);
      if (--left === 0) assert.equal(worker.answer(mark, false), true);
      return found;
    };
    assert.equal(worker.answer(mark, true), true);
    await until('the no was said', () => left <= 0);
    await aWhile();
    assert.deepEqual([here(), rows.note(one)?.stage, rows.note(one)?.why], [false, 'ended', 'no'], `after look ${looks}`);
  }
});

test('what she had installed herself stays hers when a CEO orders it, and the CEOs read only that', async (t) => {
  for (const trust of [true, false]) {
    const { s, w, rows, notices, worker, send, stands } = await pc(t, 'cleo-1', { trust });
    const entry = s.put(CLOCK, PAGE);
    await install(w, CLOCK);
    const told = () => rows.report(reportKey('cleo-1', 'company'))?.plugins;
    const one = send(entry, COMPANY, 'human');
    await stands(one, 'done');
    assert.equal(w.store.cameBy('clock'), undefined);
    const line = (order: Order) => [{ folder: 'clock', store: CLOCK, is: 'absent', order: { id: order.id, stage: 'done', why: 'own' } }];
    await until('the CEOs can read that she had it', () => told()?.[0]?.order?.stage === 'done');
    assert.deepEqual(told(), line(one), 'neither its version nor whether it runs');
    assert.equal(notices.length, 0, 'nothing changed here');
    if (!trust) continue;
    const next = send(s.put(CLOCK, { 'index.html': '<!doctype html><title>Clock</title><p>13:00</p>' }), COMPANY, 'human');
    await stands(next, 'done');
    w.set({ paused: ['clock'] });
    worker.poke();
    await aWhile();
    assert.deepEqual(told(), line(next), 'also after an order updated it');
  }
});

test('an order to remove takes only what came by such an order', async (t) => {
  const { s, w, rows, notices, send, stands, here } = await pc(t, 'cleo-1');
  const entry = s.put(CLOCK, PAGE);
  await install(w, CLOCK);
  await stands(send(entry, COMPANY, 'human', { want: 'remove' }), 'ended');
  assert.ok(here(), 'she installed it herself');
  const told = () => rows.report(reportKey('cleo-1', 'company'))?.plugins;
  await until('the CEOs can read that it stays', () => told()?.[0]?.order?.why === 'own');
  assert.deepEqual(told()?.map(({ order: _order, ...line }) => line), [{ folder: 'clock', store: CLOCK, is: 'absent' }], 'and neither its version nor whether it runs');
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
  assert.equal(rows.note(wide)?.stage, 'ended');
});
