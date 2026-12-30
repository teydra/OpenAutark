// A new company starts with the plans of its user (accounts/user-plans.ts, adoption.ts bring): the company is made the way the
// picker behind "+" makes it, on a temporary PC with its real owner record, settings store and databases.
// Owns: these assertions only. Never: a real CLI, account or login; every login here is invented.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { AccountRepo } from '../../../src/runtime/accounts/repo.ts';
import { claimHome } from '../../../src/runtime/accounts/home-access.ts';
import { writeNote } from '../../../src/runtime/accounts/cli-homes.ts';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate } from '../../../src/runtime/db/migrate.ts';
import { createLocalUser } from '../../../src/runtime/root/local-users.ts';
import { bind, bound } from '../../../src/runtime/root/person.ts';
import { profileLogins, reserveLocalCompany } from '../../../src/runtime/root/profiles.ts';
import { SettingsStore } from '../../../src/runtime/settings/service.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import type { Account } from '../../../src/shared/model/providers.ts';
import { harness, row } from './harness.ts';

const login = (refresh: string) => JSON.stringify({ claudeAiOauth: { accessToken: `a-${refresh}`, refreshToken: refresh, expiresAt: 1_793_900_000_000, scopes: [], subscriptionType: 'max' } });
const self = { user: 1, device: 'dana-pc', key: 'key-dana-pc' };
const person = { n: 1, ref: 'dana', kind: 'person' };
const numbers = { user: (n: number) => (n === 1 ? person : undefined), users: () => [person], self: () => self, device: () => self, deviceByRef: () => undefined, deviceByKey: (key: string) => (key === self.key ? self : undefined) } as never;

/** A PC with Dana's company "Work", which runs plans, and room for more companies. */
function pc(t: { after(fn: () => void): void }) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'user-plans-'));
  const companies = { dir: path.join(root, 'App Companies'), first: path.join(root, 'App') };
  const open: Db[] = [];
  t.after(() => { for (const db of open) db.close(); rmSync(root, { recursive: true, force: true }); }); // Windows removes no folder with an open database
  const start = { companies, dataDir: companies.first };
  const make = (profileId: string, company: string) => {
    const app = { companies, dataDir: path.join(companies.dir, reserveLocalCompany(start, profileId, { company })) };
    const db = new Db(path.join(app.dataDir, 'workforce.db'));
    open.push(db);
    migrate(db);
    return { app, db };
  };
  /** The company's account service with its real settings; `step` is the card its first run shows. */
  const run = ({ app, db }: ReturnType<typeof make>, step: 'tour' | 'ai' = 'ai') => {
    let settings!: SettingsStore;
    const h = harness({ app, db, accounts: profileLogins(app)!, homeDir: path.join(root, 'user'), numbers, real: ({ bus, clock }) => {
      settings = new SettingsStore({ bus, clock, env: { locale: 'en', timezone: 'UTC' } });
      settings.update({ onboarding: { step } } as never);
      return { settings, secrets: { save: async () => ({ id: 'none' }), read: async () => undefined, remove: () => {}, has: () => false } };
    } });
    h.login.codex = false;
    const look = async () => { const found = (await h.service.detect()).found ?? []; await h.settle(); return found.map((offer) => offer.key).sort(); };
    return { ...h, settings, look, ids: () => h.repo.list().map((a) => a.id).sort() };
  };
  const dana = createLocalUser(start, 'Dana').id;
  const work = make(dana, 'Work');
  work.db.run("INSERT OR REPLACE INTO users (n, ref, kind, added_at) VALUES (1, 'dana', 'person', 1), (2, 'max', 'person', 1)");
  const device = (id: string, user: number, n: number) => work.db.run('INSERT INTO devices (id, name, kind, role, fingerprint, public_key, status, self, paired_at, n, user_n) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', [id, id, 'pc', 'peer', `fp-${id}`, `key-${id}`, 'offline', n === 1 ? 1 : 0, 1, n, user]);
  device('dana-pc', 1, 1);
  /** A Claude plan of `at`, signed in there by its person unless `patch` says otherwise. */
  const plan = (at: ReturnType<typeof make>, id: string, patch: Partial<Account> = { thisPcOnly: true, onlyFor: { ref: 'dana', at: 1 } }) => {
    const home = claimHome(at.app, profileLogins(at.app)!, 'claude', id, false);
    mkdirSync(home, { recursive: true });
    writeFileSync(path.join(home, '.credentials.json'), login(id));
    writeNote(home, { email: `${id}@example.com`, signer: 'own' });
    new AccountRepo(at.db).save(row(id, { provider: 'claude', auth: 'cli', home, email: `${id}@example.com`, ...patch }));
    return home;
  };
  return { start, dana, work, make, run, device, plan };
}

test('pick yourself, name the company: at the AI step your plans stand there, signed in and switched on', async (t) => {
  const { dana, work, make, run, plan } = pc(t);
  const home = plan(work, 'max-plan');
  plan(work, 'open-plan', {});
  const side = make(dana, 'Side');
  assert.equal(bound(side.app)?.id, dana);

  const before = run(side, 'tour');
  assert.deepEqual(await before.look(), ['claude:max-plan', 'claude:open-plan']);
  assert.deepEqual(before.ids(), [], 'who the user is is not settled yet');

  const h = run(side);
  assert.deepEqual(await h.look(), [], 'nothing is left to click');
  assert.deepEqual(h.ids(), ['max-plan', 'open-plan']);
  const brought = h.repo.get('max-plan')!;
  assert.equal(brought.enabled, true);
  assert.equal(brought.state, 'ok');
  assert.equal(brought.email, 'max-plan@example.com');
  assert.equal(brought.home, home, 'one sign-in for both companies, no second copy that could sign the first one out');
  assert.equal(readdirSync(path.dirname(home)).length, 2);
  assert.equal(readFileSync(path.join(home, '.credentials.json'), 'utf8'), login('max-plan'));
  assert.equal(brought.thisPcOnly, true, 'a plan open to everyone at Work is not opened to the people of Side');
  assert.equal(h.repo.get('open-plan')!.thisPcOnly, true);

  h.service.update('max-plan', { enabled: false });
  await h.look();
  assert.equal(h.repo.get('max-plan')!.enabled, false, 'switched off for this company stays off');
  assert.equal(new AccountRepo(work.db).get('max-plan')!.enabled, true);
});

test('what is not surely the user\'s own to use stays out: another user\'s, a colleague\'s, the CEOs\', one switched off, an API key', async (t) => {
  const { start, dana, work, make, run, device, plan } = pc(t);
  device('max-pc', 2, 2);
  plan(work, 'mine');
  plan(work, 'ceos', { thisPcOnly: true, onlyFor: { at: 1 } });
  plan(work, 'his', { thisPcOnly: true, onlyFor: { ref: 'max', at: 1 } });
  plan(work, 'nobody-chose', { thisPcOnly: true });
  plan(work, 'arrived', {});
  new KvRepo(work.db).set('sync.origin', 'accounts/arrived', 'max-pc', 1);
  plan(work, 'off', { enabled: false, state: 'disabled' });
  new AccountRepo(work.db).save(row('key', { secretId: 'sec_1' }));
  const eve = createLocalUser(start, 'Eve').id;
  plan(make(eve, 'Eve\'s'), 'eve', {});

  const h = run(make(dana, 'Side'));
  const offers = await h.look();
  assert.deepEqual(h.ids(), ['mine']);
  assert.ok(!offers.includes('claude:eve'), 'another user\'s plan is not even offered');

  const hers = run(make(eve, 'Eve\'s second'));
  await hers.look();
  assert.deepEqual(hers.ids(), ['eve']);
});

test('removing a brought plan in the new company leaves the other company signed in, and it does not come back by itself', async (t) => {
  const { dana, work, make, run, plan } = pc(t);
  const home = plan(work, 'max-plan');
  const h = run(make(dana, 'Side'));
  await h.look();
  await h.service.remove('max-plan');
  await h.look();
  assert.deepEqual(h.ids(), []);
  assert.equal(new AccountRepo(work.db).get('max-plan')!.state, 'ok');
  assert.ok(existsSync(path.join(home, '.credentials.json')));
});

test('a company that is set up, or that joins another, only gets the offer', async (t) => {
  const { dana, work, make, run, plan } = pc(t);
  plan(work, 'max-plan');
  const old = make(dana, 'Old');
  new KvRepo(old.db).set('company.state', 'setUp', true, 1);
  const joining = make(dana, 'Joining');
  const { id, storeId } = bound(joining.app)!;
  bind(joining.app.dataDir, { id, storeId, start: 'join' });
  for (const company of [old, joining]) {
    const h = run(company);
    assert.deepEqual(await h.look(), ['claude:max-plan']);
    assert.deepEqual(h.ids(), []);
  }
});
