// 25.12.2026 (15.1.10): a person's plans between their own PCs in a company with a second CEO (remote/plan-offers.ts,
// accounts/removed-logins.ts, accounts/removed-rows.ts), by the real sync. Lena and Max are both CEOs of Team; Lena's laptop holds
// her company Studio too. Her plans are offered to the PC she let in herself, never to one that is only listed as hers and never to
// Max's. Remove signs a plan out on every PC of hers in this company, whichever of them it was signed in on, removed on, or off at
// that time, removed here or in another company of hers there, whether or not she let that PC in by hand, and whatever another PC
// changed of the plan meanwhile; one the other CEO says is his stays his, also when an older app between the two loses that word:
// the PCs come to rest then too. For her other companies a PC that is only listed as hers
// is refused, as before: they keep the plan and its login. So does a sign-in that a plan found by its address alone, one another
// company here uses, and one of a plan added since.
// Owns: these assertions only. Never: a real CLI, account, login or network; every login here is invented.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { byAddress } from '../../../src/runtime/accounts/address-home.ts';
import { readNote, writeNote } from '../../../src/runtime/accounts/cli-homes.ts';
import { whoseKey } from '../../../src/runtime/accounts/dismissed.ts';
import { claimHome } from '../../../src/runtime/accounts/home-access.ts';
import { keptTo } from '../../../src/runtime/accounts/only-me.ts';
import { takingOut } from '../../../src/runtime/accounts/taking-out.ts';
import { keepHand } from '../../../src/runtime/remote/profile-pc.ts';
import { keepRemoved } from '../../../src/runtime/root/home-owners.ts';
import { bound, owners } from '../../../src/runtime/root/person.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { POSITION_NS, PULL_METHOD, type Page } from '../../../src/runtime/devices/sync/pull.ts';
import { link, Net, relink, settle } from '../devices/sync-net.ts';
import { until } from '../devices/sync-kinds-rig.ts';
import { calm, claudeLogin, EMAIL, HOUR, plansPc, soon, T1 } from './plans-rig.ts';

const MAX = 'per_max00000001';
const KEY = 'device:laptop:claude:plan-1';
const HERS = { ref: 'human', at: 1 };
const code = (value: string) => (error: unknown) => (error as { code?: string }).code === value;
type PlansPc = ReturnType<typeof plansPc>;

/** Lena pressed Accept for `pc` on the PC `on` (remote/accept.ts). */
const accept = (on: PlansPc, pc: PlansPc) => keepHand(on.h.db, pc.device, true);
/** `pc` comes on again, as the PC `on` sees it. */
const comesOn = (on: PlansPc, pc: PlansPc) => { for (const status of ['offline', 'online'] as const) on.offers.came({ id: pc.id, kind: 'pc', self: false, status }); };

/** Lena's laptop and desk, and Max's PC, linked; both are CEOs, or she alone (`second` false). `accepted`: she let the desk in on the laptop. */
async function world(t: { after(fn: () => void): void }, { accepted = true, studio = false, second = true } = {}) {
  const net = new Net();
  const laptop = plansPc(t, net, 'laptop', { studio: true });
  const desk = plansPc(t, net, 'desk', { studio });
  link(laptop, desk);
  const max = plansPc(t, net, 'max-pc');
  link(laptop, max, MAX);
  link(desk, max, MAX);
  const ceo = { ...net.member(MAX), role: 'ceo' as const };
  if (second) {
    for (const pc of [laptop, desk, max]) pc.numbers.put({ list: 'users', entry: ceo });
    net.users.set(ceo.n, ceo); // what a PC linked later hears of him
  }
  if (accepted) accept(laptop, desk);
  await settle();
  return { net, laptop, desk, max };
}
/** A third PC of hers, "mini", linked to `others`. */
async function third(t: { after(fn: () => void): void }, net: Net, others: PlansPc[], options: { studio?: boolean } = {}) {
  const mini = plansPc(t, net, 'mini', options);
  for (const pc of others) link(pc, mini);
  await settle();
  return mini;
}
/** A sign-in of hers on `pc`, in the home "left", that no company there uses. */
function signInLeft(pc: PlansPc): void {
  const home = claimHome(pc.app, pc.logins, 'claude', 'left', false);
  mkdirSync(home, { recursive: true });
  writeFileSync(path.join(home, '.credentials.json'), claudeLogin('r1', T1));
  writeNote(home, { email: EMAIL, signer: 'own' });
}
/** Who signed in to `plan` on `pc` is settled: the home says 'open' or 'unclear' while its login still arrives. */
const settled = (pc: PlansPc, plan: string) => ['own', 'other'].includes(readNote(path.dirname(pc.file(plan))).signer ?? '');
/** The plan and its login are on `pc`, with the mark who signed in, which comes last. */
const has = (pc: PlansPc, plan: string) => soon(() => pc.login(plan) !== undefined && settled(pc, plan));
/** What the change list of `pc` says of plan-1. */
const lineOf = (pc: PlansPc) => pc.h.db.get<{ l: number; h: string }>("SELECT l, h FROM feed WHERE kind = 'accounts' AND id = 'plan-1'");
/** Nobody's line of plan-1 moves any more: no PC goes on answering another for ever. */
async function atRest(pcs: PlansPc[]): Promise<void> {
  const versions = async () => { await calm(); return pcs.map((pc) => lineOf(pc)?.l); };
  const end = Date.now() + 40_000;
  for (let before = await versions(); ;) {
    await new Promise((done) => setTimeout(done, 1500));
    const now = await versions();
    if (isDeepStrictEqual(now, before)) return;
    assert.ok(Date.now() < end, `no PC goes on answering the other: ${before} became ${now}`);
    before = now;
  }
}
/** `pc` runs an app from before "Only me": whose a plan is and who removed it is neither kept there nor passed on. */
function older(pc: PlansPc): void {
  const without = (page: Page): Page => ({ ...page, rows: page.rows.map(({ who: _who, ...line }) => {
    if (line.k !== 'accounts' || !line.s) return line;
    const { only_for: _word, ...s } = line.s;
    return { ...line, s };
  }) });
  const [serve, devices] = [pc.handlers.get(PULL_METHOD)!, pc.h.services.devices];
  const call = devices.call.bind(devices);
  pc.handlers.set(PULL_METHOD, async (params, from) => without(await serve(params, from) as Page));
  devices.call = async (device, method, params, ...more) => { const answer = await call(device, method, params, ...more); return method === PULL_METHOD ? without(answer as Page) : answer; };
}
const told = (net: Net) => net.calls.filter(({ method }) => method === 'plans.removed').length;

test('beside a second CEO her plan is offered on the PC she let in, one click brings it there, and the other CEO\'s PC gets nothing', async (t) => {
  const { laptop, desk, max } = await world(t);
  laptop.studioPlan('plan-1', 'r1');
  assert.deepEqual((await desk.others()).map((found) => [found.key, found.company]), [[KEY, 'Studio']]);
  assert.deepEqual(await max.others(), []);
  for (const method of ['plans.offers', 'plans.use']) await assert.rejects(laptop.handlers.get(method)!({ key: 'claude:plan-1' }, 'max-pc'), code('forbidden'));

  assert.equal((await desk.service.useFound(KEY)).id, 'plan-1');
  await has(desk, 'plan-1');
  assert.equal(desk.login('plan-1'), claudeLogin('r1', T1));
  await calm();
  assert.deepEqual([laptop, desk].map((pc) => keptTo(pc.accounts.repo.get('plan-1')!)), ['human', 'human'], 'hers alone');
  assert.deepEqual([max.accounts.repo.get('plan-1'), max.login('plan-1')], [undefined, undefined]);
});

test('a PC that is only listed as hers beside a second CEO is offered nothing and can use nothing, until she says on the other that it is hers', async (t) => {
  const { laptop, desk } = await world(t, { studio: true }); // she let the desk in on the laptop; nothing on the desk speaks for the laptop
  desk.studioPlan('plan-2', 'r2');
  assert.deepEqual(await laptop.others(), []);
  await assert.rejects(desk.handlers.get('plans.use')!({ key: 'claude:plan-2' }, 'laptop'), code('forbidden'));
  assert.deepEqual([laptop, desk].map((pc) => pc.accounts.repo.list().length), [0, 0], 'nothing was made anywhere');
  desk.service.planPc('laptop', true);
  assert.deepEqual((await laptop.others()).map((found) => found.key), ['device:desk:claude:plan-2']);
});

for (const accepted of [true, false]) for (const signedIn of ['laptop', 'desk'] as const) for (const removedOn of ['laptop', 'desk'] as const) {
  test(`beside a second CEO, Remove on the ${removedOn} ends a plan signed in on the ${signedIn} on both PCs of hers, ${accepted ? 'one let in by hand' : 'neither let in by hand'}`, async (t) => {
    const pcs = await world(t, { accepted });
    const { laptop, desk, max } = pcs;
    max.teamPlan('max-1', 'm1', { email: 'max@example.com', thisPcOnly: false });
    pcs[signedIn].teamPlan('plan-1', 'r1', { onlyFor: HERS });
    for (const pc of [laptop, desk]) { await has(pc, 'plan-1'); await has(pc, 'max-1'); }
    for (const pc of [laptop, desk, max]) pc.later(10_000);
    const files = [laptop, desk].map((pc) => pc.file('plan-1'));

    await pcs[removedOn].service.remove('plan-1', { everywhere: true });
    await soon(() => files.every((file) => !existsSync(file)));
    await calm();
    assert.deepEqual([laptop, desk].map((pc) => pc.accounts.repo.list().map(({ id }) => id)), [['max-1'], ['max-1']]);
    assert.deepEqual([laptop, desk, max].map((pc) => pc.login('max-1')), Array(3).fill(max.login('max-1')), 'the other CEO\'s plan stays');
    assert.deepEqual([laptop, desk, max].map((pc) => pc.service.removedPlans().length > 0), [removedOn === 'laptop', removedOn === 'desk', false], 'for her other companies it counts where she removed it');
  });
}

for (const { signedIn, changedOn, second } of [
  { signedIn: 'desk', changedOn: 'desk', second: true }, { signedIn: 'laptop', changedOn: 'desk', second: true },
  { signedIn: 'laptop', changedOn: 'max', second: true }, { signedIn: 'desk', changedOn: 'desk', second: false },
] as const) {
  test(`${second ? 'beside a second CEO' : 'with one CEO'} a removed plan does not come back by what the PC "${changedOn}" changed of it before it heard of that (signed in on the ${signedIn})`, async (t) => {
    const pcs = await world(t, { second });
    const { net, laptop, desk, max } = pcs;
    const all = changedOn === 'max' ? [laptop, desk, max] : [laptop, desk]; // Max's PC has a plan of hers only when she shares it
    pcs[signedIn].teamPlan('plan-1', 'r1', changedOn === 'max' ? { thisPcOnly: false } : { onlyFor: HERS });
    for (const pc of all) await has(pc, 'plan-1');
    await calm();
    for (const pc of [laptop, desk, max]) pc.later(10_000);
    const files = all.map((pc) => pc.file('plan-1'));
    for (const pc of [laptop, desk]) if (pc !== pcs[changedOn]) net.part(pc, pcs[changedOn]);
    await laptop.service.remove('plan-1', { everywhere: true });
    await calm();
    for (const label of ['Changed', 'Changed again']) { // as a check of the login does with what it reads: the newer line by every rule
      max.later(HOUR); desk.later(HOUR);
      pcs[changedOn].service.update('plan-1', { label });
      await calm();
    }
    assert.equal(pcs[changedOn].accounts.repo.get('plan-1')?.label, 'Changed again', 'it has not heard of the removal yet');

    net.apart.clear();
    relink(net);
    comesOn(laptop, desk);
    await soon(() => files.every((file) => !existsSync(file)));
    await calm();
    assert.deepEqual(all.map((pc) => pc.accounts.repo.list().length), all.map(() => 0));
  });
}

test('beside a second CEO a plan he made his own while his PC had not heard of her Remove stays his, and the two PCs come to rest', async (t) => {
  const { net, laptop, desk, max } = await world(t);
  laptop.teamPlan('plan-1', 'r1', { thisPcOnly: false });
  for (const pc of [laptop, desk, max]) await has(pc, 'plan-1');
  await calm();
  for (const pc of [laptop, desk, max]) pc.later(10_000);
  for (const pc of [laptop, desk]) net.part(pc, max);
  writeNote(path.dirname(max.file('plan-1')), { signer: 'own' }); // he signed in to the same plan on his PC
  await laptop.service.remove('plan-1', { everywhere: true });
  max.later(HOUR);
  max.service.update('plan-1', { thisPcOnly: false });
  assert.equal(max.accounts.repo.get('plan-1')?.onlyFor?.was, MAX, 'he says it is his, for everyone');
  const highest = Math.max(...[laptop, max].map((pc) => lineOf(pc)!.l));

  net.apart.clear();
  relink(net);
  await until(() => [laptop, desk].every((pc) => pc.accounts.repo.get('plan-1') !== undefined));
  await atRest([laptop, desk, max]);
  assert.deepEqual([laptop, desk, max].map((pc) => pc.accounts.repo.get('plan-1')?.onlyFor?.was), [MAX, MAX, MAX]);
  assert.ok(lineOf(max)!.l <= highest + 1, 'her PCs take his word at once');
});

test('a plan that comes back by key after a removal asks for its login in that pull, not on another retry', async (t) => {
  const { net, laptop, desk, max } = await world(t);
  net.part(laptop, desk);
  net.part(laptop, max);
  older(desk);
  max.teamPlan('plan-1', 'r1', { thisPcOnly: false, onlyFor: { was: MAX, at: 1 } });
  await has(desk, 'plan-1');
  await calm();
  net.part(desk, max);
  net.together(desk, max); // no link-up notices: the test drives each pull
  const kv = new KvRepo(desk.h.db);
  const retry = () => kv.get<{ retry: string[][] }>(POSITION_NS, max.id)!.retry;
  await takingOut(desk.h.db, ['claude'], async () => {
    await desk.service.remove('plan-1');
    assert.ok(await max.sync.core.pull(desk.id)); // the plan is his: his row goes back above the removal
    assert.ok(await desk.sync.core.pull(max.id)); // still taking out the old copy, even on the last page
    assert.equal(desk.accounts.repo.get('plan-1'), undefined);
    assert.deepEqual(retry(), [['accounts', 'plan-1']]);
  });
  const start = net.calls.length;
  assert.ok(await desk.sync.core.pull(max.id));
  assert.ok(desk.accounts.repo.get('plan-1'));
  assert.deepEqual(retry(), [], 'the login and readings were asked for, not counted as another failed pull');
  assert.ok(net.calls.slice(start).some(({ method, from, params }) => method === PULL_METHOD && from === desk.id
    && (params as { retry: string[][] }).retry.some(([kind, id]) => kind === 'logins' && id === 'plan-1')));
});

for (const way of ['straight', 'through her desk'] as const) test(`beside a second CEO a plan he made his own comes to rest too when its row reaches her PC through an older app (${way})`, async (t) => {
  const { net, laptop, desk, max } = await world(t);
  const old = plansPc(t, net, 'max-old');
  older(old);
  for (const pc of [laptop, desk]) link(pc, old, MAX);
  link(max, old);
  const chain = way === 'straight' ? [laptop, old, max] : [laptop, desk, old, max]; // each hears only of its neighbours
  const beside = (a: PlansPc, b: PlansPc) => chain.some((pc, at) => pc === a && chain[at + 1] === b);
  const all = [laptop, desk, old, max];
  for (const [at, a] of all.entries()) for (const b of all.slice(at + 1)) if (!beside(a, b)) net.part(a, b);
  laptop.teamPlan('plan-1', 'r1', { thisPcOnly: false });
  for (const pc of chain) await has(pc, 'plan-1');
  await calm();
  for (const pc of all) pc.later(10_000);
  writeNote(path.dirname(max.file('plan-1')), { signer: 'own' }); // he signed in to the same plan on his PC
  max.service.update('plan-1', { thisPcOnly: false });
  assert.equal(max.accounts.repo.get('plan-1')?.onlyFor?.was, MAX, 'he says it is his, for everyone');
  await soon(() => lineOf(laptop)?.l === lineOf(max)?.l);
  assert.equal(laptop.accounts.repo.get('plan-1')?.onlyFor, undefined, 'her PC did not hear whose it is');

  for (const pc of all) pc.later(10_000);
  await laptop.service.remove('plan-1', { everywhere: true });
  assert.equal(laptop.accounts.repo.get('plan-1'), undefined);
  // Her PC takes his row once it has said her removal ten times; between two of them a PC may wait seconds for the next try of a pull.
  await soon(() => laptop.accounts.repo.get('plan-1') !== undefined, 60_000);
  await atRest(chain);
  assert.deepEqual(chain.map((pc) => pc.accounts.repo.get('plan-1') !== undefined), chain.map(() => true), 'it is his, so it stands');
});

test('beside a second CEO a plan that she and then he removed goes from her other PC too, where she had made it hers alone unheard, and her two PCs come to rest', async (t) => {
  const { net, laptop, desk, max } = await world(t, { accepted: false });
  laptop.teamPlan('plan-1', 'r1', { thisPcOnly: false });
  for (const pc of [laptop, desk, max]) await has(pc, 'plan-1');
  await calm();
  for (const pc of [laptop, desk, max]) pc.later(10_000);
  const files = [laptop, desk].map((pc) => pc.file('plan-1'));
  for (const [a, b] of [[laptop, desk], [laptop, max], [desk, max]] as const) net.part(a, b);
  writeNote(path.dirname(files[1]!), { signer: 'own' }); // she signed in to it on the desk too
  desk.service.update('plan-1', { thisPcOnly: true });
  assert.equal(keptTo(desk.accounts.repo.get('plan-1')!), 'human');
  await laptop.service.remove('plan-1', { everywhere: true });
  max.later(HOUR);
  max.service.update('plan-1', { label: 'Changed' });
  await max.service.remove('plan-1');
  net.together(laptop, max);
  relink(net);
  await soon(() => lineOf(laptop)?.h === `by:${MAX}`); // his removal is the newer one, and the last the laptop heard
  assert.ok(desk.accounts.repo.get('plan-1'), 'the desk has heard of neither');

  net.apart.clear();
  relink(net);
  comesOn(laptop, desk);
  await soon(() => desk.accounts.repo.get('plan-1') === undefined && files.every((file) => !existsSync(file)));
  await atRest([laptop, desk, max]);
  assert.deepEqual([laptop, desk, max].map((pc) => pc.accounts.repo.list().length), [0, 0, 0]);
});

test('beside a second CEO a plan she removed in another company of hers goes from this one on both PCs too, whatever her other PC changed of it before it heard of that', async (t) => {
  const { net, laptop, desk } = await world(t, { accepted: false });
  desk.teamPlan('plan-1', 'r1', { onlyFor: HERS });
  await has(laptop, 'plan-1');
  await calm();
  for (const pc of [laptop, desk]) pc.later(10_000);
  const files = [laptop, desk].map((pc) => pc.file('plan-1'));
  net.part(laptop, desk);
  owners(laptop.app, (db) => keepRemoved(db, bound(laptop.app)!.id, [[whoseKey('claude', EMAIL), laptop.accounts.clock.now()]])); // her Remove in Studio on the laptop
  await laptop.service.detect(); // Studio nudges Team
  assert.deepEqual([laptop.accounts.repo.get('plan-1'), existsSync(files[0]!)], [undefined, false]);
  desk.later(HOUR);
  desk.service.update('plan-1', { label: 'Changed' });
  await calm();
  assert.equal(desk.accounts.repo.get('plan-1')?.label, 'Changed', 'it has not heard of the removal yet');

  net.apart.clear();
  relink(net);
  comesOn(laptop, desk);
  await soon(() => files.every((file) => !existsSync(file)));
  await calm();
  assert.deepEqual([laptop, desk].map((pc) => pc.accounts.repo.list().length), [0, 0]);
});

for (const first of ['word', 'row', 'both'] as const) test(`beside a second CEO a PC that was off ends the sign-in made on it once it is on again (first comes: ${first})`, async (t) => {
  const { net, laptop, desk } = await world(t, { accepted: false });
  desk.teamPlan('plan-1', 'r1', { onlyFor: HERS });
  await has(laptop, 'plan-1');
  for (const pc of [laptop, desk]) pc.later(10_000);
  const file = desk.file('plan-1');
  net.part(laptop, desk);
  await laptop.service.remove('plan-1', { everywhere: true });
  await calm();
  const word = () => desk.handlers.get('plans.removed')!({ rows: laptop.service.removedRows() }, 'laptop');
  if (first === 'word') await word();
  await calm();
  assert.ok(existsSync(file) && desk.accounts.repo.get('plan-1'), 'the word alone takes nothing');

  net.apart.clear();
  relink(net);
  if (first === 'both') comesOn(laptop, desk);
  await soon(() => desk.accounts.repo.get('plan-1') === undefined);
  await calm();
  if (first === 'row') {
    assert.ok(existsSync(file), 'she signed in here herself, and nobody said yet that this ends');
    await word();
  }
  await soon(() => !existsSync(file));
  if (first !== 'both') return;
  const before = told(net);
  assert.ok(before > 0);
  comesOn(laptop, desk);
  await calm();
  assert.equal(told(net), before, 'what a PC knows it is not told again');
});

test('beside a second CEO a removal reaches a third PC of hers that neither of the others let in', async (t) => {
  const { net, laptop, desk } = await world(t);
  const mini = await third(t, net, [laptop, desk]);
  mini.teamPlan('plan-1', 'r1', { onlyFor: HERS });
  for (const pc of [laptop, desk]) await has(pc, 'plan-1');
  for (const pc of [laptop, desk, mini]) pc.later(10_000);
  const files = [laptop, desk, mini].map((pc) => pc.file('plan-1'));
  await desk.service.remove('plan-1', { everywhere: true });
  await soon(() => files.every((file) => !existsSync(file)));
});

test('beside a second CEO, Remove from this company only leaves the sign-in on the PC where it was made', async (t) => {
  const { laptop, desk } = await world(t);
  desk.teamPlan('plan-1', 'r1', { onlyFor: HERS });
  await has(laptop, 'plan-1');
  for (const pc of [laptop, desk]) pc.later(10_000);
  const file = desk.file('plan-1');
  await laptop.service.remove('plan-1');
  await soon(() => desk.accounts.repo.get('plan-1') === undefined);
  await calm();
  assert.ok(existsSync(file));
  assert.deepEqual([laptop, desk].map((pc) => [pc.service.removedRows(), pc.service.removedPlans()]), [[[], []], [[], []]]);
});

test('beside a second CEO an old removal does not end the sign-in of a plan added since under the same id', async (t) => {
  const { laptop, desk } = await world(t);
  desk.teamPlan('plan-1', 'r1', { onlyFor: HERS });
  await has(laptop, 'plan-1');
  for (const pc of [laptop, desk]) pc.later(10_000);
  const file = desk.file('plan-1');
  await laptop.service.remove('plan-1', { everywhere: true });
  await soon(() => !existsSync(file) && desk.accounts.repo.get('plan-1') === undefined);
  await calm();

  for (const pc of [laptop, desk]) pc.later(HOUR);
  desk.teamPlan('plan-1', 'r2', { onlyFor: HERS, expires: T1 + 9 * HOUR });
  await soon(() => laptop.accounts.repo.get('plan-1') !== undefined);
  for (const pc of [laptop, desk]) pc.later(10_000);
  await desk.handlers.get('plans.removed')!({ rows: laptop.service.removedRows() }, 'laptop');
  await calm();
  assert.ok(desk.accounts.repo.get('plan-1'), 'said again it takes nothing');
  await laptop.service.remove('plan-1'); // from this company only
  await soon(() => desk.accounts.repo.get('plan-1') === undefined);
  await calm();
  assert.ok(existsSync(file));
});

for (const how of ['her plan of another company', 'a plan of its own at that plan\'s address'] as const) {
  test(`a PC that is only listed as hers removes ${how}: her other company keeps its plan and login, also on a PC of hers that is proven`, async (t) => {
    const { net, laptop, desk } = await world(t, { studio: true }); // nothing on the desk speaks for the laptop
    const mini = await third(t, net, [laptop, desk], { studio: true });
    accept(desk, mini);
    accept(mini, desk);
    for (const pc of [desk, mini]) pc.studioPlan('plan-1', 'r1');
    const plan = how === 'her plan of another company' ? 'plan-1' : 'plan-9';
    if (plan === 'plan-1') await desk.service.useFound('claude:plan-1');
    else laptop.teamPlan(plan, 'r9', { onlyFor: HERS, expires: T1 - HOUR });
    await soon(() => [laptop, desk, mini].every((pc) => pc.accounts.repo.get(plan) !== undefined));
    await has(laptop, plan);
    await calm();
    for (const pc of [laptop, desk, mini]) pc.later(10_000);

    await laptop.service.remove(plan, { everywhere: true });
    await soon(() => [desk, mini].every((pc) => pc.accounts.repo.get(plan) === undefined));
    await calm();
    assert.ok(laptop.service.removedPlans().length > 0, 'the laptop does say it');
    for (const pc of [desk, mini]) {
      assert.deepEqual(pc.service.removedPlans(), [], 'what her companies go by does not hold it');
      assert.equal(pc.login('plan-1'), claudeLogin('r1', T1));
    }
  });
}

test('a PC that is only listed as hers brings a plan with the address of a sign-in no company here uses, and removes it: that sign-in stays', async (t) => {
  const { laptop, desk } = await world(t, { accepted: false });
  signInLeft(desk);
  laptop.teamPlan('plan-9', 'r9', { onlyFor: HERS, expires: T1 - HOUR });
  await soon(() => desk.accounts.repo.get('plan-9') !== undefined);
  await calm();
  assert.ok(byAddress.has(desk.h.db, desk.accounts.repo.get('plan-9')!), 'it found that home by its address');
  for (const pc of [laptop, desk]) pc.later(10_000);
  await laptop.service.remove('plan-9', { everywhere: true });
  await soon(() => desk.accounts.repo.get('plan-9') === undefined);
  await calm();
  assert.equal(desk.login('left'), claudeLogin('r1', T1));
});

for (const used of [false, true]) test(`a plan that found its home by address and then got its own login there: its removal ${used ? 'leaves the sign-in to the other company that uses it' : 'ends that sign-in'}`, async (t) => {
  const { laptop, desk } = await world(t, { accepted: false, studio: true });
  if (used) desk.studioPlan('left', 'r1');
  else signInLeft(desk);
  const file = desk.file('left');
  laptop.teamPlan('plan-9', 'r1', { onlyFor: HERS });
  await soon(() => desk.login('plan-9') === claudeLogin('r1', T1 + 5 * HOUR));
  await calm();
  assert.deepEqual([desk.file('plan-9'), byAddress.has(desk.h.db, desk.accounts.repo.get('plan-9')!)], [file, false], 'the home is its own now');
  for (const pc of [laptop, desk]) pc.later(10_000);
  await laptop.service.remove('plan-9', { everywhere: true });
  await soon(() => desk.accounts.repo.get('plan-9') === undefined);
  if (!used) await soon(() => !existsSync(file));
  await calm();
  assert.equal(existsSync(file), used);
});

test('a PC that is only listed as hers is refused with a login, as before, until she says it is hers; the other CEO\'s PC always', async (t) => {
  const { laptop, desk } = await world(t);
  desk.teamPlan('plan-1', 'r1', { onlyFor: HERS });
  await has(laptop, 'plan-1');
  for (const pc of [laptop, desk]) pc.later(10_000);
  await laptop.service.remove('plan-1', { everywhere: true });
  await soon(() => desk.accounts.repo.get('plan-1') === undefined);
  await calm();
  const [logins, rows] = [laptop.service.removedPlans(), laptop.service.removedRows()];
  const say = (from: string, params: object) => desk.handlers.get('plans.removed')!(params, from);
  assert.ok(logins.length > 0 && rows.length > 0);
  await assert.rejects(say('laptop', { logins }), code('forbidden'));
  await assert.rejects(say('laptop', { logins, rows }), code('forbidden'), 'so the laptop says it again');
  assert.deepEqual(await say('laptop', { rows }), { ok: true });
  for (const params of [{ logins }, { rows }]) await assert.rejects(say('max-pc', params), code('forbidden'));
  assert.deepEqual(desk.service.removedPlans(), []);
  desk.service.planPc('laptop', true);
  assert.deepEqual(await say('laptop', { logins, rows }), { ok: true });
  assert.deepEqual(desk.service.removedPlans(), logins);
});

test('"Not mine" beside a second CEO: that PC is told nothing of a removal, and its word ends no sign-in', async (t) => {
  const { net, laptop, desk } = await world(t);
  laptop.teamPlan('plan-1', 'r1', { onlyFor: HERS });
  laptop.teamPlan('plan-2', 'r2', { onlyFor: HERS, email: 'lena.second@example.com' });
  for (const plan of ['plan-1', 'plan-2']) await has(desk, plan);
  for (const pc of [laptop, desk]) pc.later(10_000);
  laptop.service.planPc('desk', false);
  const before = told(net);
  await laptop.service.remove('plan-1', { everywhere: true });
  await calm();
  assert.equal(told(net), before);

  const known = laptop.service.removedPlans();
  const file = laptop.file('plan-2');
  await desk.service.remove('plan-2', { everywhere: true });
  await calm();
  await assert.rejects(laptop.handlers.get('plans.removed')!({ rows: desk.service.removedRows() }, 'desk'), code('forbidden'));
  await assert.rejects(laptop.handlers.get('plans.removed')!({ logins: desk.service.removedPlans() }, 'desk'), code('forbidden'));
  await calm();
  assert.ok(existsSync(file));
  assert.deepEqual(laptop.service.removedPlans(), known);
});
