// Two plans at one e-mail address on a person's PCs: their own and their seat in a team. A plan's row names no workspace, so
// the home it gets on another PC is found by the address alone (accounts/address-home.ts); only its login says which plan it
// is. Here: each plan keeps its login on every PC, in the order a real sign-in happens and with the other plan in another
// company of that PC; one plan in two companies still shares one home; Remove of one leaves the other.
// Owns: these assertions only. Never: a real CLI, account, login or network; every login here is invented.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { byAddress } from '../../../src/runtime/accounts/address-home.ts';
import { readNote, writeNote } from '../../../src/runtime/accounts/cli-homes.ts';
import { whoseKey } from '../../../src/runtime/accounts/dismissed.ts';
import { claimHome } from '../../../src/runtime/accounts/home-access.ts';
import { link, Net } from '../devices/sync-net.ts';
import { calm, claudeLogin, EMAIL, HOUR, plansPc, soon, T1 } from './plans-rig.ts';
import { row } from './harness.ts';

type PlansPc = ReturnType<typeof plansPc>;
type Test = { after(fn: () => void): void };

/** A change in a home gathers half a second before it travels. */
const travelled = async () => { await new Promise((done) => setTimeout(done, 1200)); await calm(); };
const tokenIn = (home: string): string | undefined => { try { return JSON.parse(readFileSync(path.join(home, '.credentials.json'), 'utf8')).claudeAiOauth.refreshToken; } catch { return undefined; } };
const homeOf = (pc: PlansPc, plan: string) => path.dirname(pc.file(plan));
const cliNames = (home: string, org: string) => writeFileSync(path.join(home, '.claude.json'), JSON.stringify({ oauthAccount: { emailAddress: EMAIL, organizationUuid: org } }));
const marked = (pc: PlansPc) => byAddress.has(pc.h.db, pc.accounts.repo.get('plan-team')!);
const ids = (pc: PlansPc) => pc.accounts.repo.list().map(({ id }) => id);

function pair(t: Test, options: { studio?: boolean } = {}) {
  const net = new Net();
  return { laptop: plansPc(t, net, 'laptop'), desk: plansPc(t, net, 'desk', options) };
}

for (const [how, until, ran] of [['newer', 6, false], ['older', 4, false], ['newer and the desk ran its own plan before', 6, true]] as const) test(`a seat signed in to on the laptop – its row first, then its login, then its address – leaves the own plan on the desk its login (the seat's is ${how})`, async (t) => {
  const { laptop, desk } = pair(t);
  link(laptop, desk);
  laptop.teamPlan('plan-max', 'r1', { org: 'org-own' });
  await soon(() => desk.login('plan-max') !== undefined);
  await calm();
  if (ran) cliNames(homeOf(desk, 'plan-max'), 'org-own');
  for (const pc of [laptop, desk]) pc.later(10_000);

  desk.accounts.answers.set('plan-team', { state: 'needs_login' });
  const home = claimHome(laptop.app, laptop.logins, 'claude', 'plan-team', false);
  mkdirSync(home, { recursive: true });
  const seat = row('plan-team', { provider: 'claude', auth: 'cli', home, state: 'needs_login', thisPcOnly: true, createdAt: laptop.accounts.clock.now() });
  const save = (patch: object) => {
    laptop.accounts.repo.save({ ...laptop.accounts.repo.get(seat.id) ?? seat, ...patch });
    laptop.h.bus.emit('account.upserted', laptop.accounts.repo.get(seat.id)!);
  };
  save({});
  await calm();
  desk.accounts.answers.set('plan-team', { state: 'ok', plan: 'max' });
  cliNames(home, 'org-team');
  writeNote(home, { signer: 'own' });
  laptop.renew('plan-team', claudeLogin('r2', T1 + until * HOUR));
  await travelled();
  writeNote(home, { email: EMAIL });
  save({ email: EMAIL, state: 'ok' });
  await travelled();
  assert.equal(tokenIn(homeOf(desk, 'plan-max')), 'r1', 'the desk\'s own plan runs on its own login');

  desk.renew('plan-max', claudeLogin('r3', T1 + 9 * HOUR));
  await travelled();
  assert.deepEqual([laptop, desk].map((pc) => tokenIn(homeOf(pc, 'plan-max'))), ['r3', 'r3'], 'its renewal reaches the laptop');
  assert.equal(tokenIn(home), 'r2', 'and not the seat there');

  await laptop.service.remove('plan-team', { everywhere: true });
  await calm();
  for (const pc of [laptop, desk]) { await pc.service.detect(true); await calm(); }
  assert.deepEqual([laptop, desk].map(ids), [['plan-max'], ['plan-max']]);
  assert.deepEqual([laptop, desk].map((pc) => tokenIn(homeOf(pc, 'plan-max'))), ['r3', 'r3'], 'Remove of the seat leaves it on both');
});

/** Lena's own plan in the desk's other company Studio (login r1), its workspace told when `known`; the plan `plan-team` of her laptop, at the same address, comes to the desk's Team. */
async function ownInStudio(t: Test, { known = true, org = 'org-team', refresh = 'r2', hours = 6, first }: { known?: boolean; org?: string | null; refresh?: string; hours?: number; first?: (desk: PlansPc) => void } = {}) {
  const { laptop, desk } = pair(t, { studio: true });
  desk.studioPlan('plan-max', 'r1');
  const studio = path.join(desk.logins, 'claude', 'plan-max');
  if (known) { cliNames(studio, 'org-own'); writeNote(studio, { who: 'org-own' }); }
  first?.(desk);
  laptop.teamPlan('plan-team', refresh, { org: org ?? undefined, expires: T1 + hours * HOUR });
  link(laptop, desk);
  await calm();
  await travelled();
  return { laptop, desk, studio };
}

for (const known of [true, false]) test(`a seat that comes to a PC whose other company holds the person's own plan gets a home of its own (that plan's workspace ${known ? 'known' : 'not known'})`, async (t) => {
  const { desk, studio } = await ownInStudio(t, { known });
  assert.equal(tokenIn(studio), 'r1', 'the plan in Studio keeps its login');
  assert.notEqual(homeOf(desk, 'plan-team'), studio);
  assert.equal(tokenIn(homeOf(desk, 'plan-team')), 'r2', 'the seat works beside it');
  assert.equal(readNote(homeOf(desk, 'plan-team')).who, 'org-team');
  assert.equal(readNote(studio).who, known ? 'org-own' : undefined);
  assert.equal(marked(desk), false, 'decided');
});

for (const [how, refresh, hours] of [['the same login', 'r1', 0], ['a newer login of its workspace', 'r2', 6]] as const) test(`one plan in two companies of a PC shares one home: ${how} arrives`, async (t) => {
  const { desk, studio } = await ownInStudio(t, { org: 'org-own', refresh, hours });
  assert.equal(homeOf(desk, 'plan-team'), studio);
  assert.equal(tokenIn(studio), refresh);
  assert.equal(marked(desk), false, 'decided');
});

test('a seat another company of this PC already holds runs in the home it has there, beside the person\'s own plan', async (t) => {
  const { desk, studio } = await ownInStudio(t, { first: (pc) => {
    pc.studioPlan('plan-seat', 'r2');
    const home = path.join(pc.logins, 'claude', 'plan-seat');
    cliNames(home, 'org-team');
    writeNote(home, { who: 'org-team' });
  } });
  assert.equal(homeOf(desk, 'plan-team'), path.join(desk.logins, 'claude', 'plan-seat'), 'one login, one home');
  assert.deepEqual([tokenIn(studio), tokenIn(homeOf(desk, 'plan-team'))], ['r1', 'r2']);
});

test('one plan in two companies of a PC whose workspace nobody names: an older login leaves the renewed one there alone', async (t) => {
  const { laptop, desk, studio } = await ownInStudio(t, { known: false, org: null, refresh: 'r0', hours: -2 });
  assert.deepEqual([homeOf(desk, 'plan-team'), tokenIn(studio), marked(desk)], [studio, 'r1', true], 'it may be that login before its renewal');
  for (const pc of [desk, laptop]) pc.renew('plan-team', claudeLogin('r3', T1 + 9 * HOUR));
  await travelled();
  assert.deepEqual([homeOf(desk, 'plan-team'), tokenIn(studio), marked(desk)], [studio, 'r3', false], 'the renewal both have tells');
});

test('a plan in a home of its own moves into the one its login has here in the person\'s other company', async (t) => {
  const { laptop, desk, studio } = await ownInStudio(t, { known: false, org: null });
  assert.notEqual(homeOf(desk, 'plan-team'), studio, 'nobody says it is that plan');
  writeFileSync(path.join(studio, '.credentials.json'), claudeLogin('r3', T1 + 9 * HOUR)); // Studio's PCs told it first
  laptop.renew('plan-team', claudeLogin('r3', T1 + 9 * HOUR));
  await travelled();
  assert.deepEqual([homeOf(desk, 'plan-team'), tokenIn(studio)], [studio, 'r3'], 'one login, one home');
  laptop.renew('plan-team', claudeLogin('r4', T1 + 12 * HOUR));
  await travelled();
  assert.deepEqual([homeOf(desk, 'plan-team'), tokenIn(studio)], [studio, 'r4'], 'and its renewals arrive there');
});

/** The seat of the laptop's Team came to the desk, its login did not (signed out there, or a Mac's Keychain): it has the home of Lena's own plan in Studio. */
async function seatWithoutLogin(t: Test) {
  const { laptop, desk } = pair(t, { studio: true });
  desk.studioPlan('plan-max', 'r1');
  const studio = path.join(desk.logins, 'claude', 'plan-max');
  cliNames(studio, 'org-own');
  for (const pc of [laptop, desk]) pc.later(60_000);
  laptop.teamPlan('plan-team', 'r2', { org: 'org-team' });
  writeFileSync(laptop.file('plan-team'), '{}'); // only the row travels
  link(laptop, desk);
  await calm();
  assert.equal(homeOf(desk, 'plan-team'), studio, 'found by its address');
  assert.equal(marked(desk), true);
  assert.equal(laptop.login('plan-team'), '{}', 'the login lying there does not go out as this plan\'s');
  return { laptop, desk, studio };
}

test('Remove of a seat whose login has not come takes the seat out on every PC, and not the own plan whose home it has', async (t) => {
  const { laptop, desk, studio } = await seatWithoutLogin(t);
  const seat = laptop.file('plan-team');
  await desk.service.remove('plan-team', { everywhere: true });
  for (const pc of [laptop, desk]) { await calm(); await pc.service.detect(true); }
  await calm();
  assert.deepEqual([laptop, desk].map(ids), [[], []]);
  assert.equal(existsSync(seat), false, 'signed out where it was signed in');
  assert.equal(tokenIn(studio), 'r1', 'the own plan stays signed in');
  assert.equal(readNote(studio).signedOut, undefined);
});

test('Remove of the own plan leaves a seat that has its home until its login comes', async (t) => {
  const { laptop, desk, studio } = await seatWithoutLogin(t);
  await desk.service.takeRemoved([{ key: whoseKey('claude', EMAIL, 'org-own'), at: desk.accounts.clock.now() + 1000 }]);
  for (const pc of [laptop, desk]) { await calm(); await pc.service.detect(true); }
  await calm();
  assert.deepEqual([laptop, desk].map(ids), [['plan-team'], ['plan-team']]);
  assert.notEqual(homeOf(desk, 'plan-team'), studio, 'it does not keep the removed sign-in in use');
  laptop.renew('plan-team', claudeLogin('r2', T1 + 6 * HOUR));
  await travelled();
  assert.equal(tokenIn(homeOf(desk, 'plan-team')), 'r2');
});

test('the own plan taken into the same company does not swallow a seat whose login has not come', async (t) => {
  const { desk, studio } = await seatWithoutLogin(t);
  desk.accounts.repo.save(row('plan-max', { provider: 'claude', auth: 'cli', home: studio, email: EMAIL, thisPcOnly: true, createdAt: desk.accounts.clock.now() }));
  desk.h.bus.emit('account.upserted', desk.accounts.repo.get('plan-max')!);
  await calm();
  assert.deepEqual(ids(desk).sort(), ['plan-max', 'plan-team']);
});

for (const act of ['sign-in', 'sign-out'] as const) test(`a ${act} of a plan whose login has not come yet leaves the home its address led to as it is`, async (t) => {
  const { desk, studio } = await seatWithoutLogin(t);
  if (act === 'sign-in') await desk.service.login('plan-team').catch(() => undefined); // no CLI here: what counts is the home it was to run in
  else await desk.service.logout('plan-team');
  assert.notEqual(homeOf(desk, 'plan-team'), studio);
  assert.equal(tokenIn(studio), 'r1', 'Studio stays signed in');
  assert.equal(marked(desk), false);
});
