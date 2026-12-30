// The logins of a person's plans between their own PCs that share no company (remote/own-logins.ts): brought by a new company or by
// "Use", kept fresh on both sides, never another person's, gone with Remove. Every login here is invented.

import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { readNote, sharedLogins, writeNote } from '../../../src/runtime/accounts/cli-homes.ts';
import { claimHome } from '../../../src/runtime/accounts/home-access.ts';
import { AGAIN_MS } from '../../../src/runtime/remote/own-plans.ts';
import { herPc, Line, pair, type T } from './own-plans-rig.ts';
import { row } from './harness.ts';
import { calm, claudeLogin, EMAIL, HOUR, soon, T1 } from './plans-rig.ts';

const fileLogin = { skip: process.platform === 'darwin' };
const at = (hours: number) => T1 + hours * HOUR;

/** The laptop's company is being set up; the office has the plan. */
function linked(t: T, step = 'ai') {
  const line = new Line();
  const office = herPc(t, line, 'office', 'Office PC', { studio: true, logins: true });
  office.teamPlan('plan-1', 'fixture-1');
  const laptop = herPc(t, line, 'laptop', 'Laptop', { settings: true, logins: true });
  laptop.store!.update({ onboarding: { step } } as never);
  return { line, office, laptop };
}

test('a company that starts has the plans of its user\'s other device, signed in, for them alone', fileLogin, async (t) => {
  const { office, laptop } = linked(t);
  office.studioPlan('other', 'fixture-other', 'other', 'someone@example.com');
  assert.deepEqual(await laptop.others(), [], 'nothing is left to click');
  const [plan, ...more] = laptop.accounts.repo.list();
  assert.deepEqual([plan?.provider, plan?.email, plan?.enabled, plan?.thisPcOnly, more], ['claude', EMAIL, true, true, []]);
  assert.equal(laptop.came().text, office.login('plan-1'));
  await laptop.others();
  assert.equal(laptop.accounts.repo.list().length, 1);
});

test('a Grok plan comes along like the others', async (t) => {
  const line = new Line();
  const office = herPc(t, line, 'office', 'Office PC', { logins: true });
  const home = claimHome(office.app, office.logins, 'grok-cli', 'grok-1', false);
  const login = JSON.stringify({ 'https://auth.x.ai::fixture': { refresh_token: 'fixture-grok', create_time: new Date(T1).toISOString(), principal_id: 'fixture-team', user_id: 'fixture-lena', email: EMAIL } });
  mkdirSync(home, { recursive: true });
  writeFileSync(path.join(home, 'auth.json'), login);
  writeNote(home, { email: EMAIL, signer: 'own' });
  office.accounts.repo.save(row('grok-1', { provider: 'grok-cli', auth: 'cli', home, email: EMAIL, thisPcOnly: true }));
  const laptop = herPc(t, line, 'laptop', 'Laptop', { settings: true, logins: true });
  laptop.store!.update({ onboarding: { step: 'ai' } } as never);
  assert.deepEqual(await laptop.others(), [], 'nothing is left to click');
  assert.deepEqual(laptop.accounts.repo.list().map(({ provider, email, enabled }) => [provider, email, enabled]), [['grok-cli', EMAIL, true]]);
  const [came, ...more] = sharedLogins(laptop.logins);
  assert.deepEqual([came?.provider, came && readFileSync(path.join(came.home, 'auth.json'), 'utf8'), more], ['grok-cli', login, []]);
});

test('a company that is set up only gets the offer, and Use needs no sign-in', fileLogin, async (t) => {
  const { office, laptop } = linked(t, 'done');
  const [offer, ...more] = await laptop.others();
  assert.deepEqual([offer?.device, offer?.providerSignIn, offer?.off, more, laptop.accounts.repo.list()], ['Office PC', undefined, undefined, [], []]);
  const [plan, again] = await Promise.all([laptop.service.useFound(offer!.key), laptop.service.useFound(offer!.key)]);
  assert.equal(plan.id, again.id);
  assert.equal(laptop.came().text, office.login('plan-1'));
  assert.deepEqual(await laptop.others(), []);
});

test('a login that arrives once the company is set up waits there as an offer', fileLogin, async (t) => {
  const { line, laptop } = linked(t);
  let arrive!: () => void;
  line.slow = new Promise((resolve) => { arrive = resolve; });
  const looking = laptop.others();
  await soon(() => line.sent.some(({ kind }) => kind === 'plan.login'));
  laptop.store!.update({ onboarding: { step: 'done' } } as never);
  arrive();
  await looking;
  assert.deepEqual(laptop.accounts.repo.list(), []);
  const [offer, ...more] = (await laptop.service.detect()).found ?? [];
  assert.deepEqual([offer?.provider, offer?.providerSignIn, more], ['claude', undefined, []]);
  assert.equal((await laptop.service.useFound(offer!.key)).id, laptop.came().id);
});

test('a plan removed while its login is on its way does not come', fileLogin, async (t) => {
  const { line, office, laptop } = linked(t);
  let arrive!: () => void;
  line.slow = new Promise((resolve) => { arrive = resolve; });
  const looking = laptop.others();
  await soon(() => line.replies.some((reply) => reply.includes('"login"')));
  for (const pc of [office, laptop]) pc.later(HOUR);
  await office.service.remove('plan-1', { everywhere: true });
  await soon(() => laptop.service.removedPlans().length > 0);
  arrive();
  await looking;
  assert.deepEqual([laptop.accounts.repo.list(), await laptop.others(), sharedLogins(laptop.logins)], [[], [], []]);
});

test('all plans of a device come, also more than the line carries at once', fileLogin, async (t) => {
  const { office, laptop } = linked(t);
  const more = [2, 3, 4, 5].map((n) => { office.teamPlan(`plan-${n}`, `fixture-${n}`, { email: `plan${n}@example.com` }); return `plan${n}@example.com`; });
  assert.deepEqual(await laptop.others(), []);
  assert.deepEqual(laptop.accounts.repo.list().map(({ email }) => email).sort(), [EMAIL, ...more].sort());
});

test('a home signed in to another account goes over as another plan, and the first stays as it is', fileLogin, async (t) => {
  const { office, laptop } = linked(t);
  await laptop.others();
  const [first] = laptop.accounts.repo.list();
  office.teamPlan('plan-1', 'fixture-second', { email: 'second@example.com' });
  assert.deepEqual(await laptop.others(), []);
  const second = laptop.accounts.repo.list().find(({ email }) => email === 'second@example.com');
  assert.deepEqual([laptop.login(first!.id)?.includes('fixture-1'), second && laptop.login(second.id)?.includes('fixture-second')], [true, true]);
  office.look();
  office.came().renew(claudeLogin('fixture-third', at(10)));
  await soon(() => laptop.login(second!.id) === claudeLogin('fixture-third', at(10)));
  assert.ok(laptop.login(first!.id)?.includes('fixture-1'));
});

test('a plan that cannot be dealt with does not hold up the others', fileLogin, async (t) => {
  const { line, office, laptop } = linked(t);
  office.teamPlan('plan-2', 'fixture-2', { email: 'plan2@example.com' });
  await laptop.others();
  for (const one of ['plan-1', 'plan-2']) {
    line.failing = readNote(sharedLogins(office.logins).find(({ id }) => id === one)!.home).line!.id;
    const other = one === 'plan-1' ? 'plan-2' : 'plan-1';
    line.set('laptop', { on: false });
    office.renew(other, claudeLogin(`fresh-${other}`, at(10)));
    line.set('laptop', { on: true });
    await soon(() => laptop.accounts.repo.list().some(({ id }) => laptop.login(id)?.includes(`fresh-${other}`)));
  }
  await calm();
});

test('a device whose removal is in question gets no login until the user says it is theirs', fileLogin, async (t) => {
  const { line, office, laptop } = linked(t);
  await laptop.others();
  const { id } = readNote(office.came().home).line!;
  line.inQuestion = 'laptop';
  const ask = (kind: string, body: unknown) => line.own('laptop', 'Laptop', false).ask('office', kind, body, 1000);
  assert.deepEqual((await ask('plan.offers', {})).body, { plans: [] });
  for (const body of [{ want: 'claude:plan-1' }, { id }]) assert.deepEqual((await ask('plan.login', body)).body, {});
  const [before, old] = [line.sent.length, laptop.came().text];
  office.look();
  office.came().renew(claudeLogin('fixture-2', at(10)));
  await calm();
  assert.deepEqual([line.sent.slice(before).filter(({ body }) => body.includes('"login"')), laptop.came().text], [[], old]);
  line.inQuestion = undefined;
  office.later(AGAIN_MS);
  office.look();
  await soon(() => laptop.came().text === claudeLogin('fixture-2', at(10)));
});

test('a renewal goes to the other PC from either side, also after days apart, and an old login never comes back', fileLogin, async (t) => {
  const { line, office, laptop } = linked(t);
  await laptop.others();
  for (const pc of [office, laptop]) pc.look();
  laptop.came().renew(claudeLogin('fixture-2', at(10)));
  await soon(() => office.came().text === claudeLogin('fixture-2', at(10)));
  await calm();
  office.came().renew(claudeLogin('fixture-3', at(20)));
  await soon(() => laptop.came().text === claudeLogin('fixture-3', at(20)));

  line.set('laptop', { on: false });
  office.came().renew(claudeLogin('fixture-4', at(30)));
  await calm();
  assert.equal(laptop.came().text, claudeLogin('fixture-3', at(20)));
  line.set('laptop', { on: true });
  await soon(() => laptop.came().text === claudeLogin('fixture-4', at(30)));

  // Both renewed the same login while apart: the newer one holds on both, also where the CLI emptied its file
  line.set('laptop', { on: false });
  office.came().renew(claudeLogin('fixture-5', at(40)));
  laptop.came().renew(JSON.stringify({ claudeAiOauth: { accessToken: '', refreshToken: '', expiresAt: 0, scopes: [] } }));
  await calm();
  line.set('laptop', { on: true });
  await soon(() => laptop.came().text === claudeLogin('fixture-5', at(40)));
  assert.equal(office.came().text, claudeLogin('fixture-5', at(40)));
});

test('a device that is not the user\'s gets no login, whatever it asks', fileLogin, async (t) => {
  const { line, office, laptop } = linked(t);
  await laptop.others();
  office.studioPlan('other', 'fixture-other', 'other', 'someone@example.com');
  const ask = (body: unknown) => line.own('laptop', 'Laptop', false).ask('office', 'plan.login', body, 1000);
  assert.deepEqual((await ask({ want: 'claude:other' })).body, {}, 'another person\'s plan on that PC');
  assert.deepEqual((await ask({ id: 'made-up' })).body, {});
  const before = line.sent.length;
  line.set('laptop', { out: true });
  office.came().renew(claudeLogin('fixture-2', at(10)));
  await calm();
  assert.equal(line.sent.slice(before).some(({ to }) => to === 'laptop'), false);
  assert.equal(laptop.came().text.includes('fixture-2'), false);
});

test('Remove on one PC takes the login from the other, and it does not come back', fileLogin, async (t) => {
  const { office, laptop } = linked(t);
  await laptop.others();
  for (const pc of [office, laptop]) pc.later(HOUR);
  const [plan] = laptop.accounts.repo.list();
  await laptop.service.remove(plan!.id, { everywhere: true });
  await soon(() => !office.accounts.repo.get('plan-1'));
  await calm();
  assert.deepEqual([await laptop.others(), laptop.accounts.repo.list(), office.accounts.repo.list(), await office.others()], [[], [], [], []]);
});

test('with the other PC off, or one with an older Autark, the plan keeps the provider\'s sign-in', fileLogin, async (t) => {
  const { line, laptop } = linked(t, 'done');
  await laptop.others();
  line.set('office', { on: false });
  assert.deepEqual((await laptop.others()).map((offer) => [offer.providerSignIn, offer.off]), [[true, undefined]]);
  const old = pair(t);
  old.office.teamPlan('plan-1', 'fixture-1');
  assert.equal((await old.laptop.others())[0]?.providerSignIn, true);
  old.line.checkMetadata();
});
