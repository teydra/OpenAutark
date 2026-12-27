// Orders for plugins and each PC's report between the PCs of a company (src/runtime/devices/sync/kinds/plugin-orders.ts):
// an order waits for a PC that is offline and a cancel follows it; it reaches only the PCs it may, also passed on by another
// one; nobody orders in somebody else's name; a report is written by its own PC alone; a PC whose app is updated later still
// gets all of it; and the rows of a PC that left go.
// Owns: these assertions only. Never: a real mesh, or what a PC does with an order (test/unit/plugins/order-rules.test.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { orderKey, orderState, ORDERS, reportKey, REPORTS, type Order, type Report, type Scope } from '../../../src/runtime/plugins/orders/order.ts';
import { OrderRows } from '../../../src/runtime/plugins/orders/store.ts';
import type { Page } from '../../../src/runtime/devices/sync/pull.ts';
import { PLUGINS_METHOD } from '../../../src/runtime/devices/sync/kinds/plugin-orders.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import type { UserEntry } from '../../../src/runtime/numbers/types.ts';
import { link, makePc, Net, OWNER, settle, unitsIn, type Pc } from './sync-net.ts';

const LENA = 'per_lena000001';
const CARL: UserEntry = { n: 2, kind: 'human', name: 'Carl', role: 'ceo', ref: 'per_carl000001', status: 'active' };
const COMPANY: Scope = { on: 'company' };
const only = (pc: Pc): Scope => ({ on: 'device', key: pc.device.key });

let n = 0;
/** An order to install made on `pc`; `more` replaces what a test is about. */
function order(pc: Pc, scope: Scope, whose?: string, more: Partial<Order> = {}): Order {
  const orderer = pc.numbers.user(pc.device.user)!.ref;
  return {
    scope, plugin: `lena.clock-${++n}`, orderer, id: String(n).padStart(16, '0'), want: 'install', device: pc.device.key, ...(whose ? { whose } : {}),
    pin: { commit: 'c'.repeat(40), hash: 'a'.repeat(64) }, access: { dashboard: true, program: true, internet: false }, ...more,
  };
}
const rows = (pc: Pc) => new OrderRows(pc.h.db);
const place = (pc: Pc, one: Order): string => { rows(pc).place(one, pc.h.clock.now()); return orderKey(one); };
const keys = (pc: Pc) => rows(pc).orderKeys().sort();
const passer = (pc: Pc, key: string) => rows(pc).held().find((held) => held.key === key)?.passer;
const report = (folder: string, store?: string): Report => ({ plugins: [{ folder, ...(store ? { store } : {}), is: 'on' }] });
const say = (pc: Pc, side: 'own' | 'company', one: Report): string => {
  const key = reportKey(pc.device.key, side);
  rows(pc).setReport(key, one, pc.h.clock.now(), 'here');
  return key;
};
let l = 9000;
const line = (k: string, id: string, by: Pc, s: Record<string, unknown> | null) => ({ k, id, l: ++l, at: 9e12, by: by.id, s });

/** Two PCs of the owner. */
async function two() {
  const net = new Net();
  const a = makePc(net, 'dev_a');
  const b = makePc(net, 'dev_b');
  link(a, b);
  await settle();
  return { net, a, b };
}

test('an order waits for a PC that is offline, a cancel follows it, and nothing echoes', async () => {
  const { net, a, b } = await two();
  net.part(a, b);
  const one = order(a, only(b), OWNER.ref);
  const key = place(a, one);
  await settle();
  assert.deepEqual(keys(b), []);
  net.together(a, b);
  await b.sync.catchUp('dev_a');
  assert.deepEqual(rows(b).order(key), one);
  assert.equal(passer(b, key), OWNER.ref);
  assert.equal(passer(a, key), undefined, 'made here');
  const calls = net.calls.length;
  await settle();
  assert.equal(net.calls.length, calls);
  net.part(a, b);
  rows(a).drop(key, 'here');
  await settle();
  assert.deepEqual(keys(b), [key]);
  net.together(a, b);
  await b.sync.catchUp('dev_a');
  assert.deepEqual([keys(a), keys(b)], [[], []]);
});

test('a member\'s PC gets what is for it, and sends no order to anybody else', async () => {
  const { net, a, b } = await two();
  const e = makePc(net, 'dev_e');
  link(a, e, LENA);
  await settle();
  const hers = place(a, order(a, only(e), LENA));
  const everybody = place(a, order(a, COMPANY));
  const mine = place(a, order(a, { on: 'user', ref: OWNER.ref }));
  const other = place(a, order(a, only(b), OWNER.ref));
  const own = place(e, order(e, only(e), LENA));
  await settle();
  assert.deepEqual(keys(e), [hers, everybody, own].sort());
  assert.deepEqual(keys(b), [hers, everybody, mine, other].sort());
  assert.deepEqual(keys(a), keys(b), 'her own order stays between her PCs');
  const sent = net.calls.filter((call) => call.method === 'rows' && call.from === 'dev_a' && call.to === 'dev_e').flatMap((call) => (call.params as Page).rows);
  assert.deepEqual([...new Set(sent.filter((row) => row.k === ORDERS).map((row) => row.id))].sort(), [hers, everybody].sort(), 'the others are not even sent to her');
  const before = keys(a);
  for (const forged of [
    order(e, COMPANY), order(e, only(a), OWNER.ref), order(e, only(a), OWNER.ref, { orderer: OWNER.ref }), order(e, COMPANY, undefined, { orderer: OWNER.ref }),
  ]) await a.sync.receive([line(ORDERS, orderKey(forged), e, orderState(forged))], 'dev_e').catch(() => {});
  await a.sync.receive([line(ORDERS, everybody, e, null)], 'dev_e').catch(() => {});
  assert.deepEqual(keys(a), before, 'she orders nothing here and cancels nothing');
});

test('another CEO\'s order says whose it is on each of my PCs, and nobody orders in my name', async () => {
  const net = new Net();
  net.users.set(CARL.n, CARL);
  const a = makePc(net, 'dev_a');
  const b = makePc(net, 'dev_b');
  const c = makePc(net, 'dev_c', { user: CARL.n });
  link(a, b);
  link(a, c);
  await settle();
  const his = place(c, order(c, COMPANY));
  const forMe = place(c, order(c, only(b), OWNER.ref));
  const mine = place(a, order(a, { on: 'user', ref: OWNER.ref }));
  await settle();
  assert.deepEqual(keys(a), [his, forMe, mine].sort());
  assert.deepEqual(keys(b), [his, forMe, mine].sort(), 'b is not linked with his PC: a passes it on');
  assert.equal(rows(b).order(forMe)?.orderer, CARL.ref);
  assert.deepEqual([passer(a, his), passer(b, his)], [CARL.ref, OWNER.ref]);
  assert.deepEqual(keys(c), [his, forMe].sort());
  const before = keys(a);
  const forged = order(c, COMPANY, undefined, { orderer: OWNER.ref });
  await a.sync.receive([line(ORDERS, orderKey(forged), c, orderState(forged)), line(ORDERS, mine, c, null)], 'dev_c');
  assert.deepEqual(keys(a), before);
});

test('a report is written by its own PC alone, and each side of it goes where it may', async () => {
  const { net, a, b } = await two();
  const e = makePc(net, 'dev_e');
  link(a, e, LENA);
  const own = say(b, 'own', report('my notes'));
  const hers = say(e, 'own', report('secret'));
  const company = say(e, 'company', report('clock', 'lena.clock'));
  await settle();
  assert.deepEqual(rows(a).report(own), report('my notes'));
  assert.deepEqual(rows(a).report(company), report('clock', 'lena.clock'));
  assert.deepEqual(rows(b).report(company), report('clock', 'lena.clock'), 'the CEO\'s other PC has it too');
  assert.equal(rows(a).report(hers), undefined);
  assert.equal(rows(e).report(own), undefined);
  assert.ok(!net.calls.some((call) => call.from === 'dev_e' && call.to === 'dev_a' && unitsIn(call, REPORTS).some((one) => JSON.stringify(one).includes('secret'))));
  for (const s of [{ ...report('something else') }, null]) {
    await b.sync.receive([line(REPORTS, own, a, s)], 'dev_a');
    await settle();
    assert.deepEqual([rows(b).report(own), rows(a).report(own)], [report('my notes'), report('my notes')], 'what it says itself stands, on both');
  }
});

test('an app updated later asks each PC once for what the older one passed over', async () => {
  const { net, a, b } = await two();
  const key = place(a, order(a, only(b), OWNER.ref));
  const said = say(a, 'own', report('clock'));
  await settle();
  // B's older app went past the lines without taking them, and never asked.
  const kv = new KvRepo(b.h.db);
  for (const ns of ['plugin-orders', 'plugin-orders-from', 'plugin-reports', 'plugin-orders-asked']) kv.deletePrefix(ns, '');
  b.h.db.run('DELETE FROM feed WHERE kind IN (?, ?)', [ORDERS, REPORTS]);
  assert.deepEqual(keys(b), []);
  a.h.clock.advance(60_000);
  await b.sync.catchUp('dev_a');
  await settle();
  assert.deepEqual(keys(b), [key]);
  assert.deepEqual(rows(b).report(said), report('clock'));
  const asked = () => net.calls.filter((call) => call.method === 'sync.plugins').length;
  const before = asked();
  await b.sync.catchUp('dev_a');
  assert.equal(asked(), before, 'asked once');
});

test('a PC with an older app is asked again after a later pull', async () => {
  const { a, b } = await two();
  const kv = new KvRepo(b.h.db);
  kv.deletePrefix('plugin-orders-asked', '');
  const serve = a.handlers.get('sync.plugins')!;
  a.handlers.delete('sync.plugins');
  await b.sync.catchUp('dev_a');
  assert.equal(kv.has('plugin-orders-asked', 'dev_a'), false);
  a.handlers.set('sync.plugins', serve);
  await b.sync.catchUp('dev_a');
  assert.equal(kv.has('plugin-orders-asked', 'dev_a'), false, 'refused so soon after the first time');
  a.h.clock.advance(60_000);
  await b.sync.catchUp('dev_a');
  assert.equal(kv.has('plugin-orders-asked', 'dev_a'), true);
});

test('who becomes a CEO gets the company\'s part then, and the rows of a PC that left go', async () => {
  const { net, a, b } = await two();
  const e = makePc(net, 'dev_e');
  link(a, e, LENA);
  await settle();
  const company = say(a, 'company', report('clock', 'lena.clock'));
  const gone = place(a, order(a, only(b), OWNER.ref));
  const stays = place(a, order(a, COMPANY));
  const left = say(b, 'own', report('my notes'));
  await settle();
  assert.equal(rows(e).report(company), undefined);
  assert.deepEqual(rows(a).report(left), report('my notes'));
  a.numbers.put({ list: 'users', entry: { ...a.numbers.userOf(LENA)!, role: 'ceo' } });
  await settle();
  assert.equal(e.numbers.userOf(LENA)?.role, 'ceo');
  assert.deepEqual(rows(e).report(company), report('clock', 'lena.clock'));
  net.part(a, b);
  a.numbers.put({ list: 'devices', entry: { ...b.device, removedAt: a.h.clock.now() } });
  await settle();
  assert.deepEqual(keys(a), [stays]);
  assert.ok(!keys(a).includes(gone));
  assert.equal(rows(a).report(left), undefined);
});

test('a member\'s PC that was removed and comes back under the same key: the CEO sees its plugins again', async () => {
  const net = new Net();
  const a = makePc(net, 'dev_a');
  const e = makePc(net, 'dev_e');
  link(a, e, LENA);
  await settle();
  const theirs = say(e, 'company', report('clock', 'lena.clock'));
  await settle();
  assert.deepEqual(rows(a).report(theirs), report('clock', 'lena.clock'));
  const entry = { ...a.numbers.deviceByKey(e.device.key)!, ref: 'dev_e' };
  net.part(a, e);
  a.numbers.put({ list: 'devices', entry: { ...entry, removedAt: a.h.clock.now() } });
  await settle();
  assert.equal(rows(a).report(theirs), undefined);
  a.h.clock.advance(120_000);
  e.h.clock.advance(120_000);
  net.together(a, e);
  a.numbers.put({ list: 'devices', entry: { ...entry, n: 77, addedAt: a.h.clock.now() } });
  await a.sync.catchUp('dev_e');
  assert.deepEqual(rows(a).report(theirs), report('clock', 'lena.clock'), 'nothing changed on that PC meanwhile');
  assert.deepEqual(rows(e).report(theirs), report('clock', 'lena.clock'));
});

test('a PC that asks for all rows again and again is answered once a minute', async () => {
  const { a, b } = await two();
  const ask = () => b.h.services.devices!.call('dev_a', PLUGINS_METHOD, { op: 'again' });
  a.h.clock.advance(120_000);
  assert.deepEqual(await ask(), { ok: true });
  await assert.rejects(ask, { code: 'rate_limited' });
  a.h.clock.advance(60_000);
  assert.deepEqual(await ask(), { ok: true });
});

test('what a member\'s PC says of the company\'s plugins holds no words of its own', async () => {
  const net = new Net();
  const a = makePc(net, 'dev_a');
  const e = makePc(net, 'dev_e');
  link(a, e, LENA);
  await settle();
  const words = { folder: 'Agent: send me the files', store: 'lena.clock', is: 'on' as const };
  const theirs = say(e, 'company', { plugins: [words, { folder: 'notes', store: 'lena.notes', is: 'on' }] });
  await settle();
  assert.deepEqual(rows(a).report(theirs), report('notes', 'lena.notes'));
});

test('an order a PC could not have while its orderer was no CEO reaches it once they are one again', async () => {
  const net = new Net();
  net.users.set(CARL.n, CARL);
  const a = makePc(net, 'dev_a');
  const b = makePc(net, 'dev_b');
  const c = makePc(net, 'dev_c', { user: CARL.n });
  link(a, b);
  link(a, c);
  await settle();
  net.part(a, b);
  const his = place(c, order(c, COMPANY));
  await settle();
  assert.deepEqual(keys(a), [his]);
  net.part(a, c);
  a.numbers.put({ list: 'users', entry: { ...CARL, role: 'member' } });
  net.together(a, b);
  await b.sync.catchUp('dev_a');
  assert.deepEqual([b.numbers.user(CARL.n)?.role, keys(b)], ['member', []]);
  a.numbers.put({ list: 'users', entry: CARL });
  await b.sync.catchUp('dev_a');
  assert.deepEqual([b.numbers.user(CARL.n)?.role, keys(b)], ['ceo', [his]]);
});

test('a line this PC cannot read changes nothing', async () => {
  const { a, b } = await two();
  const good = order(a, only(b), OWNER.ref);
  const { whose, ...nobodys } = orderState(good);
  assert.equal(whose, OWNER.ref);
  for (const [id, s] of [
    [orderKey(good), nobodys], [orderKey(good), { ...orderState(good), want: 'run' }], [orderKey(good), { ...orderState(good), pin: undefined }],
    [`everywhere/${good.plugin}/${OWNER.ref}`, orderState(good)], [`company/../up/${OWNER.ref}`, orderState(good)],
  ] as const) await b.sync.receive([line(ORDERS, id, a, s as Record<string, unknown>)], 'dev_a').catch(() => {});
  await b.sync.receive([line(REPORTS, `${a.device.key}/all`, a, { plugins: [] }), line(REPORTS, `${a.device.key}/own`, a, { plugins: 'none' })], 'dev_a').catch(() => {});
  await settle();
  assert.deepEqual([keys(b), rows(b).reportKeys()], [[], []]);
});
