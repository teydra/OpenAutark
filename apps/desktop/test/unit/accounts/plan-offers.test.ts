// The plans of a person's other PCs, offered with "Use" (remote/plan-offers.ts, accounts/adoption.ts), on two PCs of one person
// and one of a colleague that share the company Team; the first PC also holds the person's company Studio, where the plan was
// signed in. Offered to the person without a question whose PC it is, never to the colleague, whose PC can write no entry for
// one of theirs; used with one click, whereupon the row and the login arrive by the real sync; a PC that is off is named; a
// plan declined before stays under "Not used here" and still works; the two PCs renew the same login one after the other and
// neither is signed out. A PC hands on only offers of its own, and "Not mine" about a PC refuses it, can be taken back and
// ends with that PC. 23.12.2026: Remove takes a plan from both PCs, from one that was off once it is on again, whichever of the
// row's end and the word of the removal comes first; one added again since works on both, also on a PC that was off all the
// while; of two plans at one address only the removed one goes, whichever login is newer, and another CEO's plan stays theirs.
// Owns: these assertions only. Never: a real CLI, account, login or network; every login here is invented.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { AccountRepo } from '../../../src/runtime/accounts/repo.ts';
import { claimHome } from '../../../src/runtime/accounts/home-access.ts';
import { placeable } from '../../../src/runtime/company/rules.ts';
import { readNote, writeNote } from '../../../src/runtime/accounts/cli-homes.ts';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate } from '../../../src/runtime/db/migrate.ts';
import { forgetWord, heardFrom, PlanOffers } from '../../../src/runtime/remote/plan-offers.ts';
import { profileLogins } from '../../../src/runtime/root/profiles.ts';
import { LOCAL_PROFILE_FILE } from '../../../src/shared/model/companies.ts';
import type { Device } from '../../../src/shared/model/devices.ts';
import type { FoundLogin } from '../../../src/shared/model/providers.ts';
import { link, makePc, Net, quietWatch, relink, settle } from '../devices/sync-net.ts';
import { until } from '../devices/sync-kinds-rig.ts';
import { harness, row } from './harness.ts';

const MAX = 'per_max00000001';
const EMAIL = 'lena@example.com';
const claudeLogin = (refresh: string, expiresAt: number) => JSON.stringify({ claudeAiOauth: { accessToken: `a-${refresh}`, refreshToken: refresh, expiresAt, scopes: [], subscriptionType: 'max' } });
const T1 = 1_793_800_000_000;
const HOUR = 3_600_000;
const code = (value: string) => (error: unknown) => (error as { code?: string }).code === value;

/** A PC that runs Team, and Studio beside it when `studio`: real account service, real plan sync, invented logins. */
function plansPc(t: { after(fn: () => void): void }, net: Net, id: string, { user = 1, studio = false } = {}) {
  const base = mkdtempSync(path.join(os.tmpdir(), `plan-offers-${id}-`));
  const root = path.join(base, 'companies');
  const companies = { dir: root, first: path.join(root, 'first') };
  const homeDir = path.join(base, 'user');
  for (const made of [root, homeDir]) mkdirSync(made);
  for (const [folder, company] of studio ? [['first', 'Team'], ['company-2', 'Studio']] : [['first', 'Team']]) {
    mkdirSync(path.join(root, folder));
    writeFileSync(path.join(root, folder, 'settings.json'), JSON.stringify({ profile: { name: 'Lena', company } }));
    writeFileSync(path.join(root, folder, LOCAL_PROFILE_FILE), '{"id":"legacy"}');
    const books = new Db(path.join(root, folder, 'workforce.db')); // whose devices were in it is read there (accounts/signer.ts)
    try { migrate(books); } finally { books.close(); }
  }
  const app = { dataDir: companies.first, companies };
  const logins = profileLogins(app)!;
  const pc = makePc(net, id, { user });
  const accounts = harness({ app, db: pc.h.db, bus: pc.h.bus, accounts: logins, homeDir, realMkdir: true, numbers: pc.numbers });
  accounts.login.codex = false;
  Object.assign(pc.h.services.host, { app });
  Object.assign(pc.h.services, { accounts: accounts.service, paths: { data: app.dataDir, workspace: path.join(root, 'workspace'), accounts: logins, blobs: path.join(root, 'blobs'), resources: root } });
  const watchers = new Map<string, (event: string, name: string) => void>();
  pc.restart({ logins: { platform: 'win32', env: {}, homeDir, watch: (dir, listener) => { watchers.set(dir, listener as never); return quietWatch(); } } });
  const offers = new PlanOffers({
    here: () => ({ app, db: pc.h.db, numbers: pc.numbers }),
    device: (device) => pc.repo.get(device),
    mesh: {
      list: () => pc.repo.list() as unknown as Device[],
      online: (device) => pc.h.services.devices.online(device),
      call: (device, method, params) => pc.h.services.devices.call(device, method, params),
      register: (method, handler) => { pc.handlers.set(method, async (params, from) => handler(params, from, new AbortController().signal)); },
    },
    own: () => accounts.service.ownOffers(),
    use: (key, everyone) => accounts.service.useFound(key, everyone),
    removed: () => accounts.service.removedPlans(),
    takeRemoved: (logins) => accounts.service.takeRemoved(logins),
    now: () => accounts.clock.now(),
  });
  accounts.service.setOtherPcs(offers);
  t.after(async () => { // a login that just came is still being checked: first that ends
    await settle();
    pc.detach();
    pc.h.db.close();
    rmSync(base, { recursive: true, force: true });
  });
  const file = (plan: string) => path.join(accounts.repo.get(plan)?.home ?? path.join(logins, 'claude', plan), '.credentials.json');
  return Object.assign(pc, {
    accounts, service: accounts.service, offers, homeDir, file,
    /** A plan signed in to in Studio on this PC. */
    studioPlan: (plan: string, refresh: string, signer: 'own' | 'other' = 'own', email = EMAIL) => {
      const home = claimHome({ dataDir: path.join(root, 'company-2'), companies }, logins, 'claude', plan, false);
      mkdirSync(home, { recursive: true });
      writeFileSync(path.join(home, '.credentials.json'), claudeLogin(refresh, T1));
      writeNote(home, { email, signer });
      const db = new Db(path.join(root, 'company-2', 'workforce.db'));
      try { migrate(db); new AccountRepo(db).save(row(plan, { provider: 'claude', auth: 'cli', home, email })); } finally { db.close(); }
    },
    /** A plan signed in to in Team on this PC; it goes to the PCs Team shares it with. */
    teamPlan: (plan: string, refresh: string, { signer = 'own', email = EMAIL, thisPcOnly = true, org, expires = T1 + 5 * HOUR }: { signer?: 'own' | 'unclear'; email?: string; thisPcOnly?: boolean; org?: string; expires?: number } = {}) => {
      const home = claimHome(app, logins, 'claude', plan, false);
      mkdirSync(home, { recursive: true });
      writeFileSync(path.join(home, '.credentials.json'), claudeLogin(refresh, expires));
      if (org) writeFileSync(path.join(home, '.claude.json'), JSON.stringify({ oauthAccount: { emailAddress: email, organizationUuid: org } }));
      writeNote(home, { email, signer });
      accounts.repo.save(row(plan, { provider: 'claude', auth: 'cli', home, email, thisPcOnly, createdAt: accounts.clock.now() }));
      pc.h.bus.emit('account.upserted', accounts.repo.get(plan)!);
    },
    later: (ms: number) => { accounts.clock.advance(ms); pc.h.clock.advance(ms); },
    login: (plan: string) => { try { return readFileSync(file(plan), 'utf8'); } catch { return undefined; } },
    /** The CLI on this PC renewed the login: its home's watch fires. */
    renew: (plan: string, text: string, at = file(plan)) => { writeFileSync(at, text); watchers.get(path.dirname(at))?.('rename', '.credentials.json'); },
    others: async (): Promise<FoundLogin[]> => ((await accounts.service.detect()).found ?? []).filter((found) => found.where === 'other-device'),
    notMine: async () => (await accounts.service.detect()).notMine,
  });
}

/** Waits until `check` holds and fails when it never does (`until` alone gives up in silence). */
async function soon(check: () => boolean): Promise<void> {
  await until(check);
  assert.ok(check(), `never came: ${check}`);
}

/** Everything under way between the PCs has come to rest: for what must not happen. */
async function calm(): Promise<void> {
  for (let i = 0; i < 12; i++) { await settle(); await new Promise((done) => setTimeout(done, 20)); }
}

/** Lena's laptop (Team and Studio) and desk (Team), linked; with `max`, his PC in Team, linked to both. */
function world(t: { after(fn: () => void): void }, { max = false } = {}) {
  const net = new Net();
  const laptop = plansPc(t, net, 'laptop', { studio: true });
  const desk = plansPc(t, net, 'desk');
  link(laptop, desk);
  const colleague = max ? plansPc(t, net, 'max-pc') : undefined;
  if (colleague) { link(laptop, colleague, MAX); link(desk, colleague, MAX); }
  return { net, laptop, desk, colleague };
}
const KEY = 'device:laptop:claude:plan-1';

test('a plan signed in to in the other company on the other PC is offered on this one without a question whose PC it is, and one click brings it', async (t) => {
  const { laptop, desk, colleague } = world(t, { max: true });
  laptop.studioPlan('plan-1', 'r1');
  assert.deepEqual(await desk.others(), [{ key: KEY, provider: 'claude', where: 'other-device', device: 'laptop', company: 'Studio', email: EMAIL }]);
  assert.deepEqual([await desk.notMine(), await laptop.notMine()], [undefined, undefined], 'nothing to say about either PC');
  assert.equal(desk.accounts.repo.get('plan-1'), undefined, 'offered, not adopted');
  assert.deepEqual(await colleague!.others(), [], 'the colleague in the same company sees nothing');

  const used = await desk.service.useFound(KEY);
  assert.equal(used.id, 'plan-1');
  await soon(() => desk.login('plan-1') !== undefined && readNote(path.dirname(desk.file('plan-1'))).signer === 'own'); // the mark comes last, after the file
  assert.equal(desk.login('plan-1'), claudeLogin('r1', T1), 'the login came over the plan sync');
  assert.equal(readNote(path.dirname(desk.file('plan-1'))).signer, 'own', 'still known as hers here');
  assert.deepEqual(await desk.others(), [], 'in use: not offered any more');
  assert.equal((await desk.service.useFound(KEY)).id, 'plan-1', 'Use again of what is in use here gives the same plan');
  assert.equal(desk.accounts.repo.list().length, 1);
  await settle();
  assert.equal(colleague!.accounts.repo.get('plan-1'), undefined, 'only her own PCs got it');
});

test('Use says for whom: only her own PCs, or everyone in this company, and she can change that later on either PC', async (t) => {
  const { laptop, desk, colleague } = world(t, { max: true });
  laptop.studioPlan('plan-1', 'r1');
  assert.equal((await desk.others()).length, 1);
  await desk.service.useFound(KEY, true);
  await soon(() => colleague!.login('plan-1') !== undefined);
  assert.equal(colleague!.login('plan-1'), claudeLogin('r1', T1), 'for everyone: the colleague has it too');
  assert.deepEqual([laptop, desk].map((pc) => !!pc.accounts.repo.get('plan-1')!.thisPcOnly), [false, false], 'both of her PCs say the same');

  laptop.service.update('plan-1', { thisPcOnly: true });
  await soon(() => !!desk.accounts.repo.get('plan-1')!.thisPcOnly);
  await soon(() => colleague!.login('plan-1') === undefined);
  assert.equal(desk.login('plan-1'), claudeLogin('r1', T1), 'back to only her: her other PC keeps it');
});

test('for everyone also holds when the PC that has the plan is from before that choice', async (t) => {
  const { laptop, desk } = world(t);
  laptop.studioPlan('plan-1', 'r1');
  const answer = laptop.handlers.get('plans.use')!;
  laptop.handlers.set('plans.use', (params, from) => answer({ key: (params as { key: string }).key }, from)); // it does not read more
  assert.equal((await desk.others()).length, 1);
  const used = await desk.service.useFound(KEY, true);
  assert.equal(!!used.thisPcOnly, false);
  await soon(() => !laptop.accounts.repo.get('plan-1')!.thisPcOnly);
});

test('no other user\'s PC gets a plan: not by asking, not with an entry for the devices list that calls one the person\'s, not after its removal', async (t) => {
  const { laptop, desk, colleague } = world(t, { max: true });
  laptop.studioPlan('plan-1', 'r1');
  laptop.studioPlan('plan-2', 'r2', 'other', 'someone@example.com');
  const ask = (from: string) => laptop.handlers.get('plans.offers')!({}, from);
  const use = (from: string, key = 'claude:plan-1') => laptop.handlers.get('plans.use')!({ key }, from);
  await assert.rejects(ask('max-pc'), code('forbidden'));
  await assert.rejects(use('max-pc'), code('forbidden'));
  await assert.rejects(ask('unknown'), code('forbidden'));

  const written = { ...colleague!.device, n: 40, ref: 'max-second', key: 'key-max-second', user: 1 }; // what his PC could write
  assert.deepEqual(placeable(laptop.numbers, colleague!.device.user, { users: [], devices: [written] }), [], 'her list takes a PC of hers from her own devices alone');
  assert.deepEqual(placeable(laptop.numbers, 1, { users: [], devices: [written] }), [written]);

  laptop.numbers.deviceList.set(colleague!.device.n, { ...colleague!.device, user: 1 }); // in the list as hers all the same
  laptop.service.planPc('max-pc', false);
  assert.deepEqual(await ask('max-pc'), { plans: [] }, '"Not mine" always refuses');
  await assert.rejects(use('max-pc'), code('forbidden'));

  assert.deepEqual((await desk.others()).map((found) => found.key), [KEY], 'a plan somebody else signed in to is not among them');
  laptop.numbers.deviceList.set(desk.device.n, { ...desk.device, removedAt: 5 });
  await assert.rejects(ask('desk'), code('forbidden'));
  await assert.rejects(use('desk'), code('forbidden'));
  assert.equal(laptop.accounts.repo.get('plan-1'), undefined, 'and nothing was made here');
});

test('with another CEO in the company nothing of another PC is offered or used, at either end; once they are a member it is again', async (t) => {
  const { net, laptop, desk } = world(t, { max: true });
  laptop.studioPlan('plan-1', 'r1');
  const max = net.member(MAX);
  const role = (is: 'ceo' | 'member', status: 'active' | 'removed' = 'active') => { for (const pc of [laptop, desk]) pc.numbers.put({ list: 'users', entry: { ...max, role: is, status } }); };
  const ask = () => laptop.handlers.get('plans.offers')!({}, 'desk');
  const use = () => laptop.handlers.get('plans.use')!({ key: 'claude:plan-1' }, 'desk');
  const asked = () => net.calls.filter(({ method }) => method.startsWith('plans.')).length;
  assert.deepEqual((await desk.others()).map((found) => found.key), [KEY], 'a member changes nothing');

  role('ceo');
  const before = asked();
  assert.deepEqual(await desk.others(), [], 'what was heard before is not shown either');
  await assert.rejects(desk.service.useFound(KEY), (error: Error) => code('forbidden')(error) && /another CEO/.test(error.message));
  await assert.rejects(desk.offers.use({ device: 'laptop', key: 'claude:plan-1' }, false), code('forbidden'));
  assert.equal(asked(), before, 'this PC does not even ask');
  assert.deepEqual(await ask(), { plans: [] }, 'a PC that asks all the same hears of none');
  await assert.rejects(use(), code('forbidden'));

  role('member');
  const [hears, uses] = [ask(), use()];
  role('ceo'); // while both are on their way
  assert.deepEqual(await hears, { plans: [] });
  await assert.rejects(uses, code('forbidden'));
  assert.deepEqual([laptop, desk].map((pc) => pc.accounts.repo.list().length), [0, 0], 'nothing was made anywhere');

  role('ceo', 'removed');
  assert.deepEqual((await desk.others()).map((found) => found.key), [KEY], 'a CEO who left does not count');
  role('member');
  assert.deepEqual((await desk.others()).map((found) => found.key), [KEY], 'offered again');
  assert.equal((await desk.service.useFound(KEY)).id, 'plan-1');
  await soon(() => desk.login('plan-1') !== undefined);
  assert.equal(desk.login('plan-1'), claudeLogin('r1', T1));
});

test('"Not mine" ends the offers and every use at once, is shown so that it can be taken back, and then they are there again', async (t) => {
  const { laptop, desk } = world(t);
  laptop.studioPlan('plan-1', 'r1');
  const use = async () => laptop.handlers.get('plans.use')!({ key: 'claude:plan-1' }, 'desk');
  assert.deepEqual((await desk.others()).map((found) => [found.key, found.company]), [[KEY, 'Studio']]);
  laptop.service.planPc('desk', false);
  assert.deepEqual(await desk.others(), []);
  await assert.rejects(use, code('forbidden'));
  assert.deepEqual([await laptop.notMine(), await desk.notMine()], [[{ device: 'desk', name: 'desk' }], undefined]);
  laptop.service.planPc('desk', true);
  assert.deepEqual((await desk.others()).map((found) => found.key), [KEY]);
  assert.equal(await laptop.notMine(), undefined);
});

test('a PC that is off is named and its plan cannot be used; the same login on a PC that is on is offered instead', async (t) => {
  const { net, laptop, desk } = world(t);
  laptop.studioPlan('plan-1', 'r1');
  assert.equal((await desk.others()).length, 1);
  net.part(laptop, desk);
  assert.deepEqual(await desk.others(), [{ key: KEY, provider: 'claude', where: 'other-device', device: 'laptop', company: 'Studio', email: EMAIL, off: true }]);
  await assert.rejects(desk.service.useFound(KEY), (error: Error) => /laptop is off/.test(error.message));

  const mini = plansPc(t, net, 'mini', { studio: true });
  link(mini, desk);
  mini.studioPlan('plan-1', 'r1');
  const [offer, ...rest] = await desk.others();
  assert.deepEqual([offer.device, offer.off, rest.length], ['mini', undefined, 0]);
});

test('Remove takes the plan from her other PC too, and ends its sign-in there; the colleague can say no such thing', async (t) => {
  const { laptop, desk, colleague } = world(t, { max: true });
  laptop.studioPlan('plan-1', 'r1');
  laptop.studioPlan('plan-2', 'r2', 'own', 'lena.second@example.com');
  await desk.others();
  await desk.service.useFound(KEY);
  await soon(() => desk.login('plan-1') !== undefined && readNote(path.dirname(desk.file('plan-1'))).signer === 'own'); // the mark comes last, after the file
  const [laptopFile, deskFile] = [laptop.file('plan-1'), desk.file('plan-1')];

  await desk.service.remove('plan-1', { everywhere: true });
  assert.equal(existsSync(deskFile), false, 'signed out here at once');
  await soon(() => !existsSync(laptopFile));
  assert.deepEqual([laptop, desk].map((pc) => pc.accounts.repo.list().length), [0, 0]);
  assert.deepEqual(laptop.service.removedPlans(), desk.service.removedPlans(), 'both know it, so Studio drops it at its next start');
  assert.equal(laptop.service.removedPlans().length, 1);
  assert.ok(!JSON.stringify(laptop.service.removedPlans()).includes('example.com'), 'no address travels');
  assert.deepEqual((await desk.others()).map((found) => found.key), ['device:laptop:claude:plan-2'], 'her other plan stays');

  const known = laptop.service.removedPlans()[0]!; // what is said wrongly has the form of a real one
  const say = (from: string) => laptop.handlers.get('plans.removed')!({ logins: [{ ...known, key: known.key.replace(/.$/, (last) => (last === '0' ? '1' : '0')) }] }, from);
  assert.deepEqual(colleague!.service.removedPlans(), [], 'nobody else hears of it');
  await assert.rejects(say('max-pc'), code('forbidden'));
  laptop.service.planPc('desk', false);
  await assert.rejects(say('desk'), code('forbidden'));
  assert.equal(laptop.service.removedPlans().length, 1);
});

test('a PC that was off when a plan was removed hears of it once it is on, and only once', async (t) => {
  const { net, laptop, desk } = world(t);
  laptop.studioPlan('plan-1', 'r1');
  await desk.others();
  await desk.service.useFound(KEY);
  await soon(() => desk.login('plan-1') !== undefined && readNote(path.dirname(desk.file('plan-1'))).signer === 'own'); // the mark comes last, after the file
  const laptopFile = laptop.file('plan-1');
  net.part(laptop, desk);
  await desk.service.remove('plan-1', { everywhere: true });
  await settle();
  assert.ok(existsSync(laptopFile), 'it cannot know yet');

  net.apart.clear();
  relink(net);
  const on = { id: 'laptop', kind: 'pc', self: false, status: 'online' } as const;
  desk.offers.came(on);
  await soon(() => !existsSync(laptopFile));
  assert.equal(laptop.accounts.repo.get('plan-1'), undefined);
  await settle();
  const told = () => net.calls.filter(({ method }) => method === 'plans.removed').length;
  const before = told();
  desk.offers.came(on);
  desk.offers.came({ ...on, status: 'offline' });
  desk.offers.came(on);
  await desk.others();
  await laptop.others();
  await settle();
  assert.equal(told(), before, 'what a PC knows it is not told again');
});

for (const first of ['row', 'word'] as const) test(`the sign-in on the other PC ends when the ${first} of the removal gets there first`, async (t) => {
  const net = new Net();
  const [laptop, desk] = [plansPc(t, net, 'laptop'), plansPc(t, net, 'desk')];
  link(laptop, desk);
  laptop.teamPlan('plan-1', 'r1');
  await soon(() => desk.login('plan-1') !== undefined);
  const file = laptop.file('plan-1');
  for (const pc of [laptop, desk]) pc.later(10_000);
  const hear = laptop.handlers.get('plans.removed')!;
  let word: (() => Promise<unknown>) | undefined;
  laptop.handlers.set('plans.removed', async (params, from) => { word = async () => hear(params, from); if (first === 'word') await word(); return {}; });
  await desk.service.remove('plan-1', { everywhere: true });
  await soon(() => word !== undefined && laptop.accounts.repo.get('plan-1') === undefined);
  if (first === 'row') {
    await settle();
    assert.ok(existsSync(file), 'the row alone does not say that it is removed everywhere');
    await word!();
  }
  await soon(() => !existsSync(file));
  assert.equal(laptop.service.removedPlans().length, 1);
});

for (const again of ['laptop', 'desk'] as const) test(`a plan signed in to again on the ${again} after its Remove works on both PCs`, async (t) => {
  const { laptop, desk } = world(t);
  laptop.studioPlan('plan-1', 'r1');
  await desk.others();
  await desk.service.useFound(KEY);
  await soon(() => desk.login('plan-1') !== undefined && readNote(path.dirname(desk.file('plan-1'))).signer === 'own');
  const homes = [laptop, desk].map((pc) => path.dirname(pc.file('plan-1')));
  for (const home of homes) writeNote(home, { email: EMAIL }); // as a PC's own check of the plan writes it
  for (const pc of [laptop, desk]) pc.later(10_000);
  await desk.service.remove('plan-1', { everywhere: true });
  await soon(() => homes.every((home) => readNote(home).signedOut !== undefined));
  await settle();

  for (const pc of [laptop, desk]) pc.later(10_000);
  const [there, other] = again === 'laptop' ? [laptop, desk] : [desk, laptop];
  there.teamPlan('plan-3', 'r9');
  await soon(() => other.login('plan-3') !== undefined);
  await settle();
  for (const pc of [there, other]) {
    assert.equal(pc.accounts.repo.get('plan-3')?.state, 'ok');
    assert.equal(pc.login('plan-3'), claudeLogin('r9', T1 + 5 * HOUR));
    assert.equal(readNote(path.dirname(pc.file('plan-3'))).signedOut, undefined, 'and nothing says that it is signed out');
  }
});

for (const first of ['word', 'sync', 'both'] as const) test(`a PC that was off while a plan was removed and signed in to again takes the new sign-in (first comes: ${first})`, async (t) => {
  const net = new Net();
  const [laptop, desk] = [plansPc(t, net, 'laptop'), plansPc(t, net, 'desk')];
  link(laptop, desk);
  laptop.teamPlan('plan-1', 'r1');
  await soon(() => desk.login('plan-1') !== undefined);
  await calm();
  for (const pc of [laptop, desk]) writeNote(path.dirname(pc.file('plan-1')), { email: EMAIL });
  for (const pc of [laptop, desk]) pc.later(10_000);
  net.part(laptop, desk);
  await desk.service.remove('plan-1', { everywhere: true });
  for (const pc of [laptop, desk]) pc.later(HOUR);
  desk.teamPlan('plan-3', 'r9');
  await calm();
  for (const pc of [laptop, desk]) pc.later(HOUR);
  laptop.accounts.answers.set('plan-3', { state: 'needs_login' }); // what a check says where no login lies

  const word = () => laptop.handlers.get('plans.removed')!({ logins: desk.service.removedPlans() }, 'desk');
  if (first === 'word') await word();
  net.apart.clear();
  relink(net);
  if (first === 'both') desk.offers.came({ id: 'laptop', kind: 'pc', self: false, status: 'online' });
  await calm();
  if (first === 'sync') await word();
  await laptop.service.detect(true);
  await calm();
  assert.deepEqual(laptop.accounts.repo.list().map(({ id }) => id), ['plan-3']);
  assert.equal(laptop.login('plan-3'), claudeLogin('r9', T1 + 5 * HOUR), 'the sign-in made since is there');
  assert.equal(readNote(path.dirname(laptop.file('plan-3'))).signedOut, undefined);
});

/** Lena's own plan and her seat in a team, both at her one address, on the laptop; her own came to the desk before the seat was there. `seat`: until when the seat's login holds; `told`: the desk knows which workspace the login it has is for. */
async function twoPlans(t: { after(fn: () => void): void }, { seat = T1 + 5 * HOUR, told = true } = {}) {
  const net = new Net();
  const [laptop, desk] = [plansPc(t, net, 'laptop'), plansPc(t, net, 'desk')];
  link(laptop, desk);
  laptop.teamPlan('plan-max', 'r1', { org: 'org-own' });
  await soon(() => desk.login('plan-max') !== undefined);
  await calm();
  if (!told) writeNote(path.dirname(desk.file('plan-max')), { who: undefined });
  for (const pc of [laptop, desk]) pc.later(10_000);
  laptop.teamPlan('plan-team', 'r2', { org: 'org-team', expires: seat });
  await calm();
  for (const pc of [laptop, desk]) pc.later(10_000);
  const look = async () => { await calm(); for (const pc of [laptop, desk]) { await pc.service.detect(true); await calm(); } };
  /** The CLI on the laptop renewed the seat's login, and the desk heard of it (a home's change gathers half a second first). */
  const renewSeat = async (text: string) => { laptop.renew('plan-team', text); await new Promise((done) => setTimeout(done, 1200)); await calm(); };
  return { laptop, desk, look, renewSeat, files: { max: laptop.file('plan-max'), team: laptop.file('plan-team'), desk: desk.file('plan-max') } };
}

for (const known of [true, false]) test(`Remove of the team's seat leaves the person's own plan at the same address on both PCs${known ? '' : ', also where a login came before its workspace was told'}`, async (t) => {
  const { laptop, desk, look, files } = await twoPlans(t);
  assert.equal(readNote(path.dirname(files.desk)).who !== undefined, true, 'the desk was told which workspace its login is for');
  if (!known) writeNote(path.dirname(files.desk), { who: undefined });
  await laptop.service.remove('plan-team', { everywhere: true });
  await look();
  assert.deepEqual([laptop, desk].map((pc) => pc.accounts.repo.list().map(({ id }) => id)), [['plan-max'], ['plan-max']]);
  assert.deepEqual([files.max, files.team, files.desk].map(existsSync), [true, false, true]);
});

for (const [how, told, renewed] of [['is newer', true, false], ['is renewed later', true, true], ['is newer and the PC does not know its own login\'s workspace', false, false]] as const) test(`a seat at the same address never takes the place of the person's own plan on the other PC where the seat's login ${how}, and its Remove leaves that plan on both`, async (t) => {
  const { laptop, desk, look, renewSeat, files } = await twoPlans(t, { seat: T1 + 6 * HOUR, told });
  if (renewed) await renewSeat(claudeLogin('r3', T1 + 9 * HOUR));
  const own = claudeLogin('r1', T1 + 5 * HOUR);
  assert.equal(desk.login('plan-max'), own, 'the desk keeps the login of the person\'s own plan');
  await laptop.service.remove('plan-team', { everywhere: true });
  await look();
  assert.deepEqual([laptop, desk].map((pc) => pc.accounts.repo.list().map(({ id }) => id)), [['plan-max'], ['plan-max']]);
  assert.deepEqual([laptop, desk].map((pc) => pc.login('plan-max')), [own, own]);
  assert.equal(existsSync(files.team), false);
});

for (const hours of [5, 6]) test(`a PC whose own plan already holds the seat's login (from before workspaces were told; ${hours === 6 ? 'the same' : 'an older'} one) keeps that plan when the seat is removed`, async (t) => {
  const { laptop, desk, look, renewSeat, files } = await twoPlans(t);
  writeFileSync(files.desk, claudeLogin('r2', T1 + hours * HOUR));
  writeNote(path.dirname(files.desk), { who: undefined });
  await renewSeat(claudeLogin('r2', T1 + 6 * HOUR));
  assert.equal(readNote(path.dirname(files.desk)).who, undefined, 'the seat does not give its workspace to the other plan');
  await laptop.service.remove('plan-team', { everywhere: true });
  await look();
  assert.deepEqual([laptop, desk].map((pc) => pc.accounts.repo.list().map(({ id }) => id)), [['plan-max'], ['plan-max']]);
  assert.deepEqual([files.max, files.team, files.desk].map(existsSync), [true, false, true]);
});

for (const seat of [5, 6]) test(`Remove of the person's own plan on the PC that got it leaves the team's seat at the same address where it is${seat === 6 ? ', also a newer one' : ''}`, async (t) => {
  const { laptop, desk, look, files } = await twoPlans(t, { seat: T1 + seat * HOUR });
  await desk.service.remove('plan-max', { everywhere: true });
  await look();
  assert.ok(laptop.accounts.repo.get('plan-team'), 'the seat stays');
  assert.deepEqual([laptop, desk].map((pc) => pc.accounts.repo.get('plan-max')), [undefined, undefined]);
  assert.deepEqual([files.max, files.team, files.desk].map(existsSync), [false, true, false]);
});

for (const on of ['laptop', 'desk'] as const) test(`a login that came before its workspace was told goes as well when its plan is removed on the ${on}`, async (t) => {
  const net = new Net();
  const [laptop, desk] = [plansPc(t, net, 'laptop'), plansPc(t, net, 'desk')];
  link(laptop, desk);
  laptop.teamPlan('plan-1', 'r1', { org: 'org-own' });
  await soon(() => desk.login('plan-1') !== undefined);
  await calm();
  const files = [laptop, desk].map((pc) => pc.file('plan-1'));
  writeNote(path.dirname(files[1]!), { email: EMAIL, who: undefined });
  for (const pc of [laptop, desk]) pc.later(10_000);
  await (on === 'laptop' ? laptop : desk).service.remove('plan-1', { everywhere: true });
  await soon(() => !files.some(existsSync));
  await calm();
  assert.deepEqual([laptop, desk].map((pc) => pc.accounts.repo.list().length), [0, 0]);
});

test('with two CEOs, Remove everywhere is for one\'s own plans: the other\'s, and one nobody knows whose it is, go from this company only', async (t) => {
  const net = new Net();
  const [lena, max] = [plansPc(t, net, 'lena-pc', { studio: true }), plansPc(t, net, 'max-pc')];
  link(lena, max, MAX);
  const other = net.member(MAX);
  for (const pc of [lena, max]) pc.numbers.put({ list: 'users', entry: { ...other, role: 'ceo' } });
  await settle();
  max.teamPlan('max-1', 'm1', { email: 'max@example.com', thisPcOnly: false });
  await soon(() => lena.login('max-1') !== undefined && readNote(path.dirname(lena.file('max-1'))).signer === 'other');
  lena.teamPlan('odd', 'o1', { signer: 'unclear', email: 'office@example.com' });
  lena.teamPlan('hers', 'h1');
  for (const pc of [lena, max]) pc.later(10_000);

  for (const plan of ['max-1', 'odd']) {
    await lena.service.remove(plan, { everywhere: true });
    assert.equal(lena.accounts.repo.get(plan), undefined, 'it goes from this company');
    assert.deepEqual(lena.service.removedPlans(), [], 'and nothing says that she removed it everywhere');
  }
  const file = lena.file('hers');
  await lena.service.remove('hers', { everywhere: true });
  assert.deepEqual([lena.service.removedPlans().length, existsSync(file)], [1, false], 'her own goes everywhere');
});

test('a plan declined before stays visible as not used here, and Use still brings it', async (t) => {
  const { laptop, desk } = world(t);
  laptop.studioPlan('plan-1', 'r1');
  await desk.others();
  await desk.service.declineFound(KEY);
  assert.deepEqual((await desk.others()).map(({ key, declined }) => [key, declined]), [[KEY, true]]);
  await desk.service.useFound(KEY);
  await soon(() => desk.login('plan-1') !== undefined && readNote(path.dirname(desk.file('plan-1'))).signer === 'own'); // the mark comes last, after the file
  assert.equal(desk.login('plan-1'), claudeLogin('r1', T1));
});

test('a PC from before this offers nothing and breaks nothing', async (t) => {
  const { laptop, desk } = world(t);
  laptop.studioPlan('plan-1', 'r1');
  for (const method of ['plans.offers', 'plans.use']) laptop.handlers.delete(method);
  assert.deepEqual(await desk.others(), []);
  laptop.handlers.set('plans.offers', async () => ({ plans: [], ask: true })); // one that still waits for "It is mine" (0.3.76-beta.7)
  assert.deepEqual(await desk.others(), []);
  assert.equal(await desk.notMine(), undefined);
});

test('the two PCs renew the login they share one after the other: the newest reaches the other, an older one never comes back, nobody is signed out', async (t) => {
  const { laptop, desk } = world(t);
  laptop.studioPlan('plan-1', 'r1');
  await desk.others();
  await desk.service.useFound(KEY);
  await soon(() => desk.login('plan-1') !== undefined && readNote(path.dirname(desk.file('plan-1'))).signer === 'own'); // the mark comes last, after the file

  const second = claudeLogin('r2', T1 + HOUR);
  desk.renew('plan-1', second);
  await soon(() => laptop.login('plan-1') === second);
  assert.equal(laptop.login('plan-1'), second, 'one home at the laptop, so Studio runs on the renewed login too');
  const third = claudeLogin('r3', T1 + 2 * HOUR);
  laptop.renew('plan-1', third);
  await soon(() => desk.login('plan-1') === third);
  assert.equal(desk.login('plan-1'), third);
  laptop.renew('plan-1', second); // the spent one appears again
  await soon(() => laptop.login('plan-1') === third);
  assert.deepEqual([laptop.login('plan-1'), desk.login('plan-1')], [third, third]);
  for (const pc of [laptop, desk]) assert.notEqual(pc.accounts.repo.get('plan-1')?.state, 'needs_login');
});

test('a plan in the other PC\'s own Claude Code sign-in is used the same way, and renews in both places', async (t) => {
  const { laptop, desk } = world(t);
  laptop.accounts.login.claude = true;
  const own = path.join(laptop.homeDir, '.claude', '.credentials.json');
  mkdirSync(path.dirname(own));
  writeFileSync(own, claudeLogin('r1', T1));
  const [offer] = await desk.others();
  assert.deepEqual([offer?.key, offer?.device, offer?.company], ['device:laptop:claude:default', 'laptop', undefined]);
  const { id } = await desk.service.useFound(offer.key);
  await soon(() => desk.login(id) !== undefined);
  assert.equal(desk.login(id), claudeLogin('r1', T1));
  const second = claudeLogin('r2', T1 + HOUR);
  desk.renew(id, second);
  await soon(() => readFileSync(own, 'utf8') === second);
  assert.equal(readFileSync(own, 'utf8'), second);
  assert.equal((await desk.service.useFound(offer.key)).id, id, 'Use again of what is in use here gives the same plan');
});

test('a PC gives a linked PC only what it offers that one itself: not a plan it was offered by a third PC, not somebody else\'s', async (t) => {
  const { net, laptop, desk } = world(t);
  const mini = plansPc(t, net, 'mini', { studio: true });
  link(mini, laptop);
  mini.studioPlan('plan-9', 'r9', 'own', 'lena.second@example.com');
  laptop.studioPlan('plan-1', 'r1');
  laptop.studioPlan('plan-2', 'r2', 'other', 'someone@example.com');
  assert.ok((await laptop.others()).some((found) => found.key === 'device:mini:claude:plan-9'), 'offered to the laptop');
  const use = (key: string) => laptop.handlers.get('plans.use')!({ key }, 'desk') as Promise<{ id: string }>;
  await assert.rejects(use('device:mini:claude:plan-9'), code('forbidden'));
  await assert.rejects(use('claude:plan-2'), code('forbidden'));
  assert.deepEqual([laptop, mini].map((pc) => pc.accounts.repo.list().length), [0, 0], 'nothing was made anywhere');
  const [first, again] = await Promise.all([use('claude:plan-1'), use('claude:plan-1')]);
  assert.deepEqual([first.id, again.id], ['plan-1', 'plan-1'], 'the same click twice at once');
  assert.deepEqual(await use('claude:plan-1'), { id: 'plan-1' }, 'and once more, when its plan is no longer on offer');
  assert.equal(laptop.accounts.repo.list().length, 1);
});

test('"Not mine" goes with that PC: removed or accepted anew it starts without it', async (t) => {
  const { laptop, desk } = world(t);
  laptop.studioPlan('plan-1', 'r1');
  laptop.service.planPc('desk', false);
  assert.deepEqual(await desk.others(), []);

  laptop.numbers.deviceList.set(desk.device.n, { ...desk.device, removedAt: 5 });
  laptop.offers.forgetRemoved(); // at every change of the list (devices/connect.ts); nobody has to look at the plans in between
  assert.deepEqual(await desk.others(), [], 'removed: it hears of nothing');
  laptop.numbers.deviceList.set(desk.device.n, desk.device);
  assert.equal(await laptop.notMine(), undefined);
  assert.equal((await desk.others()).length, 1);

  laptop.service.planPc('desk', false);
  forgetWord(laptop.h.db, 'key_desk'); // what each new Accept does (remote/service.ts)
  assert.equal((await desk.others()).length, 1);
});

test('"Not mine" about a PC takes back that a login signed in there counts as the person\'s here, and what it renews stays somebody else\'s', async (t) => {
  const { laptop, desk } = world(t);
  laptop.studioPlan('plan-1', 'r1');
  await desk.others();
  await desk.service.useFound(KEY);
  const signer = () => readNote(path.dirname(desk.file('plan-1'))).signer;
  await soon(() => desk.login('plan-1') !== undefined && signer() === 'own');
  desk.service.planPc('laptop', false);
  assert.equal(signer(), 'other');
  const second = claudeLogin('r2', T1 + HOUR);
  laptop.renew('plan-1', second);
  await soon(() => desk.login('plan-1') === second && signer() !== 'unclear');
  assert.equal(signer(), 'other');
  desk.service.planPc('laptop', true);
  const third = claudeLogin('r3', T1 + 2 * HOUR);
  laptop.renew('plan-1', third);
  await soon(() => desk.login('plan-1') === third && signer() !== 'unclear');
  assert.equal(signer(), 'own', 'said again that it is theirs: the next login from there counts');
});

test('no offer for a plan that is here already by provider and e-mail, or whose login is no file and so cannot come', async (t) => {
  const { laptop, desk } = world(t);
  laptop.studioPlan('plan-1', 'r1');
  laptop.studioPlan('plan-2', 'r2', 'own', 'lena.second@example.com');
  assert.equal((await desk.others()).length, 2);
  desk.accounts.repo.save(row('here', { provider: 'claude', auth: 'cli', home: path.join(desk.homeDir, 'here'), email: EMAIL }));
  assert.deepEqual((await desk.others()).map((found) => found.email), ['lena.second@example.com'], 'its login would go into the plan here and leave a second one without any');
  const said = laptop.handlers.get('plans.offers')!;
  laptop.handlers.set('plans.offers', async (params, from) => ({ plans: [...(await said(params, from) as { plans: object[] }).plans, { key: 'copilot:default', provider: 'copilot', where: 'this-pc' }] }));
  assert.deepEqual((await desk.others()).map((found) => found.provider), ['claude']);
});

test('what another PC answers is taken only as known providers, their own keys and short plain texts', () => {
  assert.deepEqual(heardFrom(undefined), { plans: [] });
  assert.deepEqual(heardFrom({ plans: 'x', ask: 'yes' }), { plans: [] });
  assert.deepEqual(heardFrom({ ask: true, plans: [null, { provider: '__proto__', key: '__proto__:a' }, { provider: 'claude', key: 'codex:a' }, { provider: 'claude', key: `claude:${'a'.repeat(300)}` },
    { provider: 'claude', key: 'claude:a', where: 'elsewhere', email: 7, company: 'Studio', token: 'never', declined: 'no' }] }),
  { plans: [{ key: 'claude:a', provider: 'claude', where: 'other-company', company: 'Studio' }] });
  const [odd] = heardFrom({ plans: [{ provider: 'claude', key: 'claude:a', email: 'lena@example.com and 3 more', who: 'org\u202e-1' }] }).plans;
  assert.deepEqual([odd.email, odd.who], [undefined, undefined], 'no sentence where an address stands, no hidden character');
  assert.equal(heardFrom({ plans: [{ provider: 'claude', key: 'claude:a', email: EMAIL }] }).plans[0].email, EMAIL);
  assert.equal(heardFrom({ plans: Array.from({ length: 80 }, (_, i) => ({ provider: 'claude', key: `claude:${i}` })) }).plans.length, 50);
});
