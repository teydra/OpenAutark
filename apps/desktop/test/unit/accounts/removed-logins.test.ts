// 23.12.2026 (CEO): a person's Remove takes their plan from every company of theirs on this PC and ends its sign-in here
// (accounts/removed-logins.ts), also in a company that did not run then; a plan added again later stays, an employer's plan
// and a plan another person ran too are left alone. While a company here cannot be read the sign-in stays and is tried again. What another PC may say of removed plans, and the PC's record of them.
// Two PCs: plan-offers.test.ts.
// Owns: these assertions only. Never: a real CLI, account or login; every login here is invented.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { claimHome } from '../../../src/runtime/accounts/home-access.ts';
import { removedFrom } from '../../../src/runtime/accounts/removed-logins.ts';
import { AccountRepo } from '../../../src/runtime/accounts/repo.ts';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate } from '../../../src/runtime/db/migrate.ts';
import { joinUsers, keepRemoved, removedIn, withOwners } from '../../../src/runtime/root/home-owners.ts';
import { profileLogins } from '../../../src/runtime/root/profiles.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { LOCAL_PROFILE_FILE } from '../../../src/shared/model/companies.ts';
import { harness, row } from './harness.ts';

const EMAIL = 'lena@example.com';

/** One PC with company folders; `open` runs one of them, and every company that is open answers the others. */
function onePc(t: TestContext) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'removed-logins-'));
  const companies = { dir: root, first: path.join(root, 'first') };
  const running = new Map<string, ReturnType<typeof harness>>();
  const dbs: Db[] = [];
  t.after(() => { for (const db of dbs) db.close(); rmSync(root, { recursive: true, force: true, maxRetries: 3 }); });
  const folder = (name: string) => path.join(root, name);
  const make = (name: string, person = 'Lena') => {
    mkdirSync(folder(name));
    writeFileSync(path.join(folder(name), 'settings.json'), JSON.stringify({ profile: { name: person, company: name } }));
    writeFileSync(path.join(folder(name), LOCAL_PROFILE_FILE), '{"id":"legacy"}');
    const db = new Db(path.join(folder(name), 'workforce.db'));
    try { migrate(db); } finally { db.close(); }
  };
  const open = (name: string, numbers?: NonNullable<Parameters<typeof harness>[0]>['numbers']) => {
    const app = { dataDir: folder(name), companies };
    const accounts = profileLogins(app)!;
    const db = new Db(path.join(folder(name), 'workforce.db'));
    dbs.push(db);
    const h = harness({
      app, db, accounts, homeDir: path.join(root, 'user'), realMkdir: true, numbers,
      callCompany: async (dir, method) => {
        const other = running.get(path.resolve(dir));
        if (!other || method !== 'accounts.detect') throw new Error('that company does not run');
        return other.service.detect();
      },
    });
    h.login.codex = false;
    running.set(path.resolve(folder(name)), h);
    return Object.assign(h, { app, accounts, close: () => { running.delete(path.resolve(folder(name))); } });
  };
  /** A Claude Code sign-in made by the person of `name` in that company, with its row. */
  const signIn = (name: string, id: string, { email = EMAIL, org = 'org-one', createdAt = 1 } = {}): string => {
    const app = { dataDir: folder(name), companies };
    const home = claimHome(app, profileLogins(app)!, 'claude', id);
    loginIn(home, email, org);
    addRow(name, id, home, createdAt, email);
    return home;
  };
  const addRow = (name: string, id: string, home: string, createdAt = 1, email = EMAIL) => {
    const db = new Db(path.join(folder(name), 'workforce.db'));
    try { new AccountRepo(db).save(row(id, { provider: 'claude', auth: 'cli', home, email, createdAt })); } finally { db.close(); }
  };
  return { root, folder, make, open, signIn, addRow };
}

function loginIn(home: string, email = EMAIL, org = 'org-one'): void {
  mkdirSync(home, { recursive: true });
  writeFileSync(path.join(home, '.autark-login.json'), JSON.stringify({ email, signer: 'own' }));
  writeFileSync(path.join(home, '.claude.json'), JSON.stringify({ oauthAccount: { emailAddress: email, organizationUuid: org } }));
  writeFileSync(path.join(home, '.credentials.json'), JSON.stringify({ claudeAiOauth: { accessToken: 'a', refreshToken: `r-${path.basename(home)}`, expiresAt: 1_900_000_000_000 } }));
}
const signedIn = (home: string) => existsSync(path.join(home, '.credentials.json'));
const plans = (h: ReturnType<typeof harness>) => h.repo.list().map((account) => account.id).sort();
const eventually = async (check: () => boolean) => { for (let i = 0; i < 200 && !check(); i++) await new Promise((done) => setTimeout(done, 10)); };

test('Remove takes the plan from both companies of the person and signs it out here; their other plans stay', async (t) => {
  const pc = onePc(t);
  for (const name of ['first', 'company-2']) pc.make(name);
  const home = pc.signIn('first', 'acc_one');
  const other = pc.signIn('first', 'acc_other', { email: 'second@example.com' });
  const business = pc.signIn('first', 'acc_business', { org: 'org-two' });
  for (const [id, at] of [['acc_one', home], ['acc_other', other], ['acc_business', business]] as const) pc.addRow('company-2', id, at, 1, id === 'acc_other' ? 'second@example.com' : EMAIL);
  const team = pc.open('first');
  const studio = pc.open('company-2');

  await team.service.remove('acc_one', { everywhere: true });
  assert.deepEqual(plans(team), ['acc_business', 'acc_other'], 'the same address in another workspace is another plan');
  await eventually(() => plans(studio).length === 2);
  assert.deepEqual(plans(studio), ['acc_business', 'acc_other']);
  assert.deepEqual([home, other, business].map(signedIn), [false, true, true]);
  assert.ok(existsSync(home), 'the home stays: it holds the chats\' history');
  for (const company of [team, studio]) assert.deepEqual((await company.service.detect(true)).found ?? [], [], 'nothing of it is offered again');
});

test('Sign out leaves a row that still says whose plan it is, so Remove after it takes it away everywhere (28.12.2026)', async (t) => {
  const pc = onePc(t);
  for (const name of ['first', 'company-2']) pc.make(name);
  const home = pc.signIn('first', 'acc_one');
  pc.addRow('company-2', 'acc_one', home);
  const team = pc.open('first');
  const studio = pc.open('company-2');

  await team.service.logout('acc_one');
  const left = team.repo.list()[0]!;
  assert.deepEqual([left.state, left.email], ['needs_login', EMAIL], 'no nameless "Sign-in needed" entry');
  await team.service.remove('acc_one', { everywhere: true });
  assert.deepEqual(plans(team), []);
  assert.equal(team.service.removedPlans().length > 0, true, 'it is known which plan went');
  await studio.service.detect(true);
  assert.deepEqual(plans(studio), []);
});

test('a plain Remove – an agent\'s, or one that came from another PC – stays in this company', async (t) => {
  const pc = onePc(t);
  for (const name of ['first', 'company-2']) pc.make(name);
  const home = pc.signIn('first', 'acc_one');
  pc.addRow('company-2', 'acc_one', home);
  const team = pc.open('first');
  const studio = pc.open('company-2');
  await team.service.remove('acc_one');
  await studio.service.detect(true);
  assert.deepEqual([plans(team), plans(studio), signedIn(home)], [[], ['acc_one'], true]);
  assert.deepEqual(team.service.removedPlans(), []);
});

test('a company that did not run drops the plan at its next start; one added there again since stays signed in', async (t) => {
  const pc = onePc(t);
  for (const name of ['first', 'company-2', 'company-3']) pc.make(name);
  const home = pc.signIn('first', 'acc_one');
  pc.addRow('company-2', 'acc_one', home);
  const team = pc.open('first');
  await team.service.remove('acc_one', { everywhere: true });
  assert.equal(signedIn(home), false, 'the sign-in ends at once, whoever runs');

  const studio = pc.open('company-2');
  await studio.service.detect();
  assert.deepEqual(plans(studio), []);
  studio.close();

  // signed in to again in the third company, after the removal
  const again = pc.signIn('company-3', 'acc_new', { createdAt: team.clock.now() + 1000 });
  const third = pc.open('company-3');
  await third.service.detect();
  assert.deepEqual([plans(third), signedIn(again)], [['acc_new'], true], 'a plan added after the removal is a new one');
  assert.deepEqual((await team.service.detect(true)).found?.map((found) => found.declined === true), [true], 'and stays away where it was removed, under "Not used here"');
});

test('an employer\'s plan is not the person\'s to remove everywhere, and a row nobody signed in has nothing to remove', async (t) => {
  const pc = onePc(t);
  for (const name of ['first', 'company-2']) pc.make(name);
  const home = pc.signIn('first', 'acc_one');
  pc.addRow('company-2', 'acc_one', home);
  const team = pc.open('first');
  const studio = pc.open('company-2');
  new KvRepo(team.db).set('sync.origin', 'accounts/acc_one', 'office-pc', 1); // it came from the company (devices/sync/employee.ts)
  await team.service.remove('acc_one', { everywhere: true });
  team.repo.save(row('acc_out', { provider: 'claude', auth: 'cli', home: path.join(team.accounts, 'claude', 'acc_out'), state: 'needs_login' }));
  await team.service.remove('acc_out', { everywhere: true });
  await studio.service.detect(true);
  assert.deepEqual([plans(team), plans(studio), signedIn(home)], [[], ['acc_one'], true]);
  assert.deepEqual(team.service.removedPlans(), []);

  // the other way round: the person's own removal leaves the employer's copy of the same plan
  new KvRepo(team.db).delete('sync.origin', 'accounts/acc_one');
  team.repo.save(row('acc_job', { provider: 'claude', auth: 'cli', home: path.join(team.accounts, 'claude', 'acc_job'), email: EMAIL }));
  new KvRepo(team.db).set('sync.origin', 'accounts/acc_job', 'office-pc', 1);
  await studio.service.remove('acc_one', { everywhere: true });
  await team.service.detect(true);
  assert.deepEqual([plans(team), plans(studio)], [['acc_job'], []]);
});

/** The company's list with two CEOs, as far as it is asked here. */
const ceo = (n: number) => ({ n, ref: `ceo-${n}`, kind: 'human', role: 'ceo', status: 'active' });
const twoCeos = { self: () => ({ user: 1 }), users: () => [1, 2].map(ceo), user: ceo, devices: () => [], deviceByKey: () => undefined } as never;

for (const why of ['the employer\'s', 'maybe the other CEO\'s'] as const) test(`a sign-in stays while a plan in another company that is ${why} runs on it`, async (t) => {
  const pc = onePc(t);
  for (const name of ['first', 'company-2']) pc.make(name);
  const home = pc.signIn('first', 'acc_job');
  writeFileSync(path.join(home, '.autark-login.json'), JSON.stringify({ email: EMAIL, signer: 'unclear' })); // nobody says who signed in
  pc.addRow('company-2', 'acc_own', home);
  const team = pc.open('first', why === 'the employer\'s' ? undefined : twoCeos);
  if (why === 'the employer\'s') new KvRepo(team.db).set('sync.origin', 'accounts/acc_job', 'office-pc', 1);
  const studio = pc.open('company-2');
  await studio.service.remove('acc_own', { everywhere: true });
  await team.service.detect(true);
  assert.deepEqual([plans(team), plans(studio), signedIn(home)], [['acc_job'], [], true]);
  assert.equal(studio.service.removedPlans().length > 0, true);
});

test('a plan in a home another person ran too goes from the one who removes it, and the other keeps the sign-in', async (t) => {
  const pc = onePc(t);
  pc.make('first', 'Lena');
  pc.make('company-2', 'Max');
  const home = path.join(pc.root, 'logins', 'claude', 'acc_both'); // from the time when one folder held everybody's
  loginIn(home);
  for (const name of ['first', 'company-2']) pc.addRow(name, 'acc_both', home);
  const lena = pc.open('first');
  const max = pc.open('company-2');
  await lena.service.remove('acc_both', { everywhere: true });
  await max.service.detect(true);
  assert.deepEqual([plans(lena), plans(max), signedIn(home)], [[], ['acc_both'], true]);
  assert.deepEqual((await lena.service.detect(true)).found ?? [], []);
});

test('while a company here cannot be read the sign-in stays, and goes at the first look once it can; a folder that is no company has no say', async (t) => {
  const pc = onePc(t);
  for (const name of ['first', 'company-2']) pc.make(name);
  mkdirSync(pc.folder('user')); // beside the companies, never one of them
  const home = pc.signIn('first', 'acc_one');
  const team = pc.open('first');
  const books = path.join(pc.folder('company-2'), 'workforce.db');
  const whole = readFileSync(books);
  writeFileSync(books, 'not a database');
  await team.service.remove('acc_one', { everywhere: true });
  assert.deepEqual([plans(team), signedIn(home)], [[], true], 'somebody may use it there');
  await team.service.detect(true);
  assert.equal(signedIn(home), true);
  writeFileSync(books, whole);
  await team.service.detect(true);
  assert.equal(signedIn(home), false);
});

test('when the record of this PC cannot be written, nothing is removed and the person is told', async (t) => {
  const pc = onePc(t);
  pc.make('first');
  const home = pc.signIn('first', 'acc_one');
  const team = pc.open('first');
  for (const suffix of ['', '-wal', '-shm']) rmSync(path.join(pc.root, '.profiles', `owners.db${suffix}`), { force: true });
  writeFileSync(path.join(pc.root, '.profiles', 'owners.db'), 'not a database');
  await assert.rejects(team.service.remove('acc_one', { everywhere: true }), /nothing was removed/);
  assert.deepEqual([plans(team), signedIn(home)], [['acc_one'], true]);
});

test('a plan can still be added while the record of this PC cannot be read', async (t) => {
  const pc = onePc(t);
  pc.make('first');
  const team = pc.open('first');
  for (const suffix of ['', '-wal', '-shm']) rmSync(path.join(pc.root, '.profiles', `owners.db${suffix}`), { force: true });
  writeFileSync(path.join(pc.root, '.profiles', 'owners.db'), 'not a database');
  for (const provider of ['claude', 'codex'] as const) {
    const added = await team.service.add({ provider });
    assert.equal(added.provider, provider);
    assert.ok(added.home && existsSync(added.home), 'it has a home of its own to sign in to');
    assert.ok(plans(team).includes(added.id));
  }
});

test('what another PC says of removed plans is taken only in its plain form, and never for a CLI\'s own default home', () => {
  const now = 1_800_000_000_000;
  const good = { key: 'claude:0123456789abcdef', at: now - 5 };
  assert.deepEqual(removedFrom([
    good, null, 'claude:x', { key: 'claude:default', at: 1 }, { key: 'nobody:abc', at: 1 }, { key: '__proto__:abc', at: 1 }, { key: 'claude:a b', at: 1 },
    { key: `claude:${'x'.repeat(200)}`, at: 1 }, { key: 'claude:abc', at: '1' }, { key: 'claude:abc', at: -1 }, { key: 'claude:abc', at: 1.5 }, { key: 7, at: 1 },
  ], now), [good]);
  assert.deepEqual(removedFrom([{ key: 'codex:abc', at: now + 10 * 86_400_000 }], now), [{ key: 'codex:abc', at: now }], 'a clock far ahead does not remove what is added later');
  for (const value of [undefined, null, {}, 'x', 5]) assert.deepEqual(removedFrom(value, now), []);
  assert.equal(removedFrom(Array.from({ length: 500 }, (_, i) => ({ key: `claude:k${i}`, at: 1 })), now).length, 200);
});

test('the PC\'s record: the later removal counts, the newest 200 are kept, and two entries of one person become one', (t) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'removed-record-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const at = <T,>(work: Parameters<typeof withOwners<T>>[2]) => withOwners(dir, () => {}, work);
  assert.equal(at((db) => removedIn(db, 'a').size), 0, 'a record from before has none');
  at((db) => { keepRemoved(db, 'a', [['claude:x', 5], ['claude:y', 6]]); keepRemoved(db, 'a', [['claude:x', 3]]); keepRemoved(db, 'b', [['claude:x', 9]]); });
  assert.deepEqual(at((db) => [...removedIn(db, 'a')]), [['claude:x', 5], ['claude:y', 6]]);
  at((db) => joinUsers(db, 'a', 'b'));
  assert.deepEqual(at((db) => [[...removedIn(db, 'a')], [...removedIn(db, 'b')]]), [[], [['claude:y', 6], ['claude:x', 9]]]);
  at((db) => keepRemoved(db, 'b', Array.from({ length: 250 }, (_, i) => [`codex:k${i}`, 100 + i] as const)));
  const kept = at((db) => [...removedIn(db, 'b').keys()]);
  assert.deepEqual([kept.length, kept[0], kept.at(-1)], [200, 'codex:k50', 'codex:k249']);
});
