// A person's plans between their devices (remote/own-plans.ts) in whole apps: a PC with one company, and one with two that share
// nothing with it. The line, the calls between companies, the accounts, databases and login files are real; no CLI, no real login.

import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import type { MyId } from '../../../src/shared/model/my-id.ts';
import { writeNote } from '../../../src/runtime/accounts/cli-homes.ts';
import { claimHome } from '../../../src/runtime/accounts/home-access.ts';
import { Bus } from '../../../src/runtime/bus.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { Db } from '../../../src/runtime/db/database.ts';
import { createNumbers } from '../../../src/runtime/numbers/index.ts';
import { joinOtherPcs } from '../../../src/runtime/remote/other-pcs.ts';
import { profileLogins } from '../../../src/runtime/root/profiles.ts';
import { harness, row } from '../accounts/harness.ts';
import { claudeLogin, EMAIL, HOUR } from '../accounts/plans-rig.ts';
import { company as database, type Seed } from '../numbers/rig.ts';
import { folder, ONE, open, root, TWO, type Company, type Open, type Root } from './app.ts';
import { between } from './between.ts';
import { until } from './homes.ts';
import { LIMITS, quick } from './joining-homes.ts';
import { meetingServer, type Server } from './meeting-server.ts';

/** Claude Code keeps its login in the Keychain there, and a test signs in to nothing. */
const skip = process.platform === 'darwin';

// Speed up joining, not the first plan lookup: it crosses two companies and a socket.
// quick would cut the real four-second answer deadline in own-plans.ts to 60 ms.
const timers: typeof quick = {
  ...quick,
  set: (run, ms) => ms === 4_000 ? setTimeout(run, ms) : quick.set(run, ms),
};

/** A company that runs, with its accounts joined to the person's other PCs as the app does it (devices/connect.ts). */
function company(t: TestContext, at: Root, pc: ReturnType<typeof between>, { id = null, seed = ONE, server, start = {} }: Pick<Open, 'id' | 'start'> & { seed?: Seed; server: Server }) {
  // In a file, as the PC's other companies read it there
  const file = path.join(folder(at, id), 'workforce.db');
  const seeded = database(seed);
  try { seeded.run('VACUUM INTO ?', [file]); } finally { seeded.close(); }
  const db = new Db(file);
  const bus = new Bus((error) => { throw error; });
  const numbers = createNumbers({ db, bus, clock: { now: Date.now } as RuntimeServices['clock'] });
  const app = pc.runs(open(t, at, { id, server, on: { db, bus, numbers }, start: { timers, call: pc.call, ...start } }));

  const where = app.s.host.app;
  const logins = profileLogins(where)!;
  const homeDir = path.join(path.dirname(at.first), 'user');
  mkdirSync(homeDir, { recursive: true });
  const accounts = harness({ app: where, db, bus, numbers, accounts: logins, homeDir, realMkdir: true, callCompany: pc.call });
  accounts.login.codex = false;
  accounts.clock.now = Date.now;
  Object.assign(app.s, { accounts: accounts.service, paths: { accounts: logins, data: app.dir } });
  const ways = joinOtherPcs(app.s, {
    here: () => ({ app: where, db, numbers, env: accounts.env, homeDir }), device: () => undefined, // it shares no company with another PC
    mesh: { list: () => [], online: () => false, call: () => Promise.reject(new Error('no PC in this company')), register: () => undefined },
  })!;
  at.close.push(() => { ways.own.close(); db.close(); });

  const home = (plan: string) => accounts.repo.get(plan)?.home ?? path.join(logins, 'claude', plan);
  const login = (plan: string) => path.join(home(plan), '.credentials.json');
  return {
    app, accounts, service: accounts.service, login,
    /** The person signs in to a plan here. */
    signsIn: (plan: string, refresh: string) => {
      const made = claimHome(where, logins, 'claude', plan, false);
      mkdirSync(made, { recursive: true });
      writeFileSync(path.join(made, '.credentials.json'), claudeLogin(refresh, Date.now() + 5 * HOUR));
      writeNote(made, { email: EMAIL, signer: 'own' });
      accounts.repo.save(row(plan, { provider: 'claude', auth: 'cli', home: made, email: EMAIL, thisPcOnly: true, createdAt: Date.now() }));
      bus.emit('account.upserted', accounts.repo.get(plan)!);
    },
    offers: async () => ((await accounts.service.detect()).found ?? []).filter((found) => found.where === 'other-device'),
  };
}

/** The new device types the number, the old one the digits. */
async function join(old: Company, fresh: Company): Promise<void> {
  const number = await until('its number', async () => (await old.get()).number);
  await until('it is asked', async () => (await fresh.get()).is === 'ask');
  await fresh.call('myId.connect', { number });
  const digits = await until('its digits', async () => (await fresh.call<MyId>('myId.get')).joining?.digits);
  await until('the old one is asked', async () => (await old.get()).asking);
  assert.deepEqual(await old.call('myId.enter', { digits }), { ok: true, device: 'Notebook' });
  for (const one of [old, fresh]) await until('the line stands', () => one.s.ownDevices!.devices().some((device) => device.online), 40_000);
}

test('a plan is offered on another PC without a common company; Use brings its login, and Remove takes it from both', { skip, timeout: 180_000 }, async (t) => {
  const server = await meetingServer(t, { limits: LIMITS });
  const [desk, bag] = [between(), between()];
  const office = company(t, root(t), desk, { server });
  office.signsIn('plan-1', 'r1');
  const laptop = root(t);
  const first = company(t, laptop, bag, { server, seed: TWO });
  await join(office.app, first.app);
  const second = company(t, laptop, bag, { server, id: 'company-2' });
  await until('it knows the office', () => second.app.s.ownDevices!.devices().length);

  // Its second company, which does not hold the line, asks the usual question.
  const [offer, ...more] = await second.offers();
  assert.deepEqual([offer?.provider, offer?.device, offer?.email, offer?.providerSignIn, more], ['claude', 'Tower', EMAIL, undefined, []]);
  assert.deepEqual([first.accounts.repo.list(), second.accounts.repo.list()], [[], []], 'offered, not taken');
  assert.deepEqual(office.accounts.repo.list().map(({ id }) => id), ['plan-1']);

  // Use brings the login itself, for this company and this person only.
  await second.service.useFound(offer!.key);
  assert.deepEqual(first.accounts.repo.list(), []);
  const [taken, ...others] = second.accounts.repo.list();
  assert.deepEqual([taken?.email, taken?.thisPcOnly, others], [EMAIL, true, []]);
  assert.equal(readFileSync(second.login(taken!.id), 'utf8'), readFileSync(office.login('plan-1'), 'utf8'));

  // Removed in the company without the line: the one with it tells the office.
  const [there, here] = [office.login('plan-1'), second.login(taken!.id)];
  assert.ok(existsSync(there) && existsSync(here));
  await second.service.remove(taken!.id, { everywhere: true });
  await until('the office has it no more', () => !office.accounts.repo.get('plan-1') && !existsSync(there), 40_000);
  assert.equal(existsSync(here), false);
  assert.deepEqual([second.accounts.repo.list(), await second.offers(), await office.offers()], [[], [], []], 'and it is not offered again');
  for (const one of [office, first, second]) await one.accounts.settle();
});

test('while My ID is off, no plan is offered between PCs and nothing is asked', { skip }, async (t) => {
  const server = await meetingServer(t, { limits: LIMITS });
  const pc = between();
  const at = root(t);
  const [one, two] = [null, 'company-2'].map((id) => company(t, at, pc, { id, server, start: { on: false } }));
  one!.signsIn('plan-1', 'r1');
  assert.deepEqual([await one!.offers(), await two!.offers()], [[], []]);
  assert.deepEqual(two!.app.s.ownDevices!.devices(), []);
  assert.deepEqual(pc.calls.filter((method) => method.startsWith('profiles.')), []);
  assert.equal(one!.app.seen.timers + two!.app.seen.timers, 0);
  for (const each of [one!, two!]) await each.accounts.settle();
});
