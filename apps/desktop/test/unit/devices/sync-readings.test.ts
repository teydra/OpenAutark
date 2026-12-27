// A plan's limit readings as units of the version-vector sync (devices/sync/kinds/readings.ts, owner 22.11.2026: a
// greyed-out Codex reading on the PC the agent worked on), on the rig's devices: a reading one PC took reaches every PC
// that shares the plan – my own PCs and an employee's PC – and is shown there; the newest reading time wins, an older one
// never replaces it, nothing echoes; a plan kept "Only on this PC" and the person's own plan stay; a clock behind never
// loses (the link's measured offset); anything that is no reading is left out.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Account } from '../../../src/shared/model/providers.ts';
import { readingOf } from '../../../src/runtime/devices/sync/kinds/readings.ts';
import { markOrigin } from '../../../src/runtime/devices/sync/employee.ts';
import { personPlan, planShared } from '../../../src/runtime/devices/sync/plan-peers.ts';
import { noteClock, noteRoundTrip } from '../../../src/runtime/devices/link-quality.ts';
import { link, makePc, Net, settle, unitCalls, type Pc } from './sync-net.ts';
import { limits, plan, withAccounts } from './sync-kinds-rig.ts';

const LENA = 'per_lena000001';
const used = (pc: { accounts: Account[] }, account = 'acc_cx') => pc.accounts.find((entry) => entry.id === account)?.limits?.windows[0]?.usedPercent;

/** A device with an accounts list, its sync started again so the readings kind is on. */
function withPlans(net: Net, id: string, accounts: Account[]): Pc & ReturnType<typeof withAccounts> {
  const pc = makePc(net, id);
  const plans = withAccounts(pc, accounts);
  pc.restart();
  return Object.assign(pc, plans);
}

test('a reading reaches my other PC and is shown there; the newer one wins, an older one never replaces it, nothing echoes', async () => {
  const net = new Net();
  const now = Date.UTC(2026, 9, 17, 9, 0, 0);
  const a = withPlans(net, 'dev_a', [plan('acc_cx', { limits: limits(40, now - 1_000) })]);
  const b = withPlans(net, 'dev_b', [plan('acc_cx', { limits: limits(20, now - 5_000) })]); // its own read failed since
  const c = withPlans(net, 'dev_c', [plan('acc_cx')]);
  link(a, b); link(b, c);
  for (let i = 0; i < 3; i++) await settle();
  assert.equal(used(b), 40, 'the newer reading is the one shown');
  assert.equal(used(c), 40, 'and goes on to the devices that device links');

  b.set({ ...b.accounts[0], limits: limits(55, now + 2_000) }); // B read the plan itself
  for (let i = 0; i < 3; i++) await settle();
  assert.equal(used(a), 55, 'a reading taken there comes here at once');
  assert.equal(used(c), 55);

  const before = unitCalls(net, 'readings').length;
  b.set({ ...b.accounts[0] }); // the account changed, its reading did not
  await settle();
  assert.equal(unitCalls(net, 'readings').length, before, 'an event that changed no reading sends nothing');
  const older = [{ k: 'readings', id: 'acc_cx', l: 1_000_000, by: b.id, at: now + 9_000, s: { limits: limits(10, now + 1_000) } }];
  await a.sync.receive(older, 'dev_b');
  assert.equal(used(a), 55, 'an older reading never replaces a newer one, whatever its version');
});

test('an employee\'s PC gets the company\'s plan readings and sends back those of that plan only; a plan kept on its PC stays', async () => {
  const net = new Net();
  const now = Date.UTC(2026, 9, 17, 9, 0, 0);
  const a = withPlans(net, 'dev_a', [plan('acc_cx', { limits: limits(30, now - 1_000) }), plan('acc_mine', { limits: limits(70, now - 1_000), thisPcOnly: true })]);
  const e = withPlans(net, 'dev_e', [plan('acc_cx'), plan('acc_mine'), plan('acc_lena', { limits: limits(5, now) })]);
  markOrigin(e.h.db, { t: 'accounts', id: 'acc_cx', row: {} }, 'dev_a', 0); // the company's plan came with its row
  link(a, e, LENA);
  for (let i = 0; i < 3; i++) await settle();
  assert.equal(used(e), 30, 'the company\'s plan, read on the company\'s PC, shows on the employee\'s PC');
  assert.equal(used(e, 'acc_mine'), undefined, 'a plan kept on that PC sends none');

  e.set({ ...e.accounts[0], limits: limits(35, now + 2_000) });
  for (let i = 0; i < 3; i++) await settle();
  assert.equal(used(a), 35, 'the employee\'s PC reads the company\'s plan too, and the company sees it');
  assert.equal(a.accounts.some((account) => account.id === 'acc_lena'), false);
  assert.equal(used(a, 'acc_mine'), 70);
});

test('only readings: anything malformed is left out, a clock far ahead counts as now; who shares a plan', () => {
  const now = 1_800_000_000_000;
  assert.equal(readingOf({ account: 'acc_cx', limits: { windows: [{ name: 'weekly' }], readAt: 1 } }, now), undefined);
  assert.equal(readingOf({ account: 'acc_cx', limits: { windows: 'x', readAt: 1 } }, now), undefined);
  assert.equal(readingOf({ account: '', limits: limits(1, 1) }, now), undefined);
  assert.equal(readingOf({ account: 'acc_cx', limits: { ...limits(150, now * 2), token: 'x' } }, now)?.limits.readAt, now + 60_000);
  assert.deepEqual(Object.keys(readingOf({ account: 'acc_cx', limits: { ...limits(150, 5), token: 'x' } }, now)!.limits).sort(), ['readAt', 'windows'], 'nothing beside the reading is kept');
  assert.equal(readingOf({ account: 'acc_cx', limits: limits(150, 5) }, now)!.limits.windows[0].usedPercent, 100);
  assert.equal(readingOf({ account: 'acc_cx', limits: { ...limits(20, 5), overageUntil: now + 9 } }, now)?.limits.overageUntil, now + 9, '3.1.81: paid extra usage holds the plan on every device');
  assert.equal(readingOf({ account: 'acc_cx', limits: { ...limits(20, 5), overageUntil: 'x' } }, now), undefined);

  assert.equal(personPlan({ provider: 'codex', auth: 'cli' }), true);
  assert.equal(personPlan({ provider: 'gemini-cli', auth: 'cli' }), false, 'one sign-in per PC: the person\'s own would pass for the company\'s');
  const net = new Net();
  const db = makePc(net, 'dev_x').h.db;
  const ceo = { user: { n: 1, role: 'ceo' as const } };
  const member = { user: { n: 2, role: 'member' as const } };
  const key = { id: 'acc_k', provider: 'openai', auth: 'api_key' } as unknown as Account;
  assert.equal(planShared(db, key, ceo, { user: { n: 3, role: 'ceo' } }), true, 'the CEO users\' PCs share every plan');
  assert.equal(planShared(db, key, ceo, member), false, 'an API key is no plan a member\'s PC runs');
  assert.equal(planShared(db, plan('acc_cx'), ceo, member), true, 'the company\'s CLI plan goes to the member');
  assert.equal(planShared(db, plan('acc_cx', { thisPcOnly: true }), ceo, ceo), true, 'a person\'s own PCs share it, shared with others or not');
  assert.equal(planShared(db, plan('acc_cx', { thisPcOnly: true }), ceo, member), false, 'not shared with others');
  assert.equal(planShared(db, plan('acc_own'), member, ceo), false, 'the person\'s own plan never goes to the company');
});

test('3.1.81: paid extra usage read on one PC is known on my other PC, and ends there with the next reading without it', async () => {
  const net = new Net();
  const now = Date.UTC(2026, 9, 17, 9, 0, 0);
  const a = withPlans(net, 'dev_a', [plan('acc_cx', { limits: { ...limits(30, now - 1_000), overageUntil: now + 3_600_000 } })]);
  const b = withPlans(net, 'dev_b', [plan('acc_cx')]);
  link(a, b);
  for (let i = 0; i < 3; i++) await settle();
  assert.deepEqual([used(b), b.accounts[0].limits?.overageUntil], [30, now + 3_600_000]);
  a.set({ ...a.accounts[0], limits: limits(5, now + 2_000) });
  for (let i = 0; i < 3; i++) await settle();
  assert.deepEqual([used(b), b.accounts[0].limits?.overageUntil], [5, undefined]);
});

test('review 22.11.2026: a clock behind never loses – an arriving reading counts in this device\'s time', async () => {
  const net = new Net();
  const now = Date.UTC(2026, 9, 17, 9, 0, 0);
  const a = withPlans(net, 'dev_a', [plan('acc_cy', { limits: limits(10, now - 60_000) })]);
  const c = withPlans(net, 'dev_c', [plan('acc_cy', { limits: limits(20, now - 240_000) })]); // read 4 min ago by C's clock = 1 min after A's reading
  const t0 = Date.now();
  noteRoundTrip('dev_c', 20, t0);
  noteClock('dev_c', t0 - 20, t0 - 10 - 300_000, t0); // C's clock runs 5 min behind A's
  link(a, c);
  for (let i = 0; i < 3; i++) await settle();
  c.set({ ...c.accounts[0], limits: limits(20, now - 240_000 + 1) }); // C's reading travels as a change
  for (let i = 0; i < 3; i++) await settle();
  assert.equal(used(a, 'acc_cy'), 20, 'C\'s newer reading wins although its clock is behind');
});

test('2.1.118: a Kimi plan\'s reading goes to my other PC too; Gemini CLI has none to share', async () => {
  const net = new Net();
  const now = Date.UTC(2026, 9, 17, 9, 0, 0);
  const both = (read: boolean) => [plan('acc_kimi', { provider: 'kimi-cli', ...(read ? { limits: limits(35, now - 1_000) } : {}) }), plan('acc_gem', { provider: 'gemini-cli', ...(read ? { limits: limits(35, now - 1_000) } : {}) })];
  const a = withPlans(net, 'dev_a', both(true)), b = withPlans(net, 'dev_b', both(false));
  link(a, b);
  for (let i = 0; i < 3; i++) await settle();
  assert.deepEqual([used(b, 'acc_kimi'), used(b, 'acc_gem')], [35, undefined]);
});
