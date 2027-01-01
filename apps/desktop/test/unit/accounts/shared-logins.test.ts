// One plan login per PC (16.11.2026, accounts/cli-homes.ts + adoption.ts + service.ts): two companies on one PC share its
// logins folder. A login one company made is OFFERED to the other at its next detect (17.11.2026: no account, no check, nothing
// synced until the person says "Use"); then it is a plan there – switched on, checked, its row
// pointing at that same home (no copy) – unless that company has the home or the person's login already, or the login is
// signed out; removing it in one company drops only that row (the home and the other company's row stay, and it is only
// offered as declined there); signing out in one company signs the login out for both: the other takes no linked PC's login into
// it and does not report the sign-out as unexpected. A Codex login found in the default home joins another company's home
// of that e-mail only for the same workspace. Fake homes in a temp folder, the account harness's scripted CLIs.
// Owns: these assertions only. Never: a real CLI, account or login.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import type { Account } from '../../../src/shared/model/providers.ts';
import { attachRelogin } from '../../../src/runtime/accounts/failure.ts';
import { CliHomes, readNote, sharedHome, signedOut } from '../../../src/runtime/accounts/cli-homes.ts';
import { AccountRepo } from '../../../src/runtime/accounts/repo.ts';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate } from '../../../src/runtime/db/migrate.ts';
import { profileLogins } from '../../../src/runtime/root/profiles.ts';
import { LOCAL_PROFILE_FILE, REMOVED_FILE } from '../../../src/shared/model/companies.ts';
import { harness, row } from './harness.ts';

const credentials = (refresh: string, expiresAt = 1_793_900_000_000) => JSON.stringify({ claudeAiOauth: { accessToken: `a-${refresh}`, refreshToken: refresh, expiresAt, scopes: [], subscriptionType: 'max' } });

/** One PC with two companies: both account services on one logins folder; Codex is signed in nowhere. */
function pc(t: { after(fn: () => void): void }) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'shared-logins-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const logins = path.join(root, 'logins');
  const company = () => {
    const h = harness({ accounts: logins, homeDir: path.join(root, 'user') });
    h.login.codex = false;
    const reported: Account[] = [];
    attachRelogin(h.service, { signedOut: (account: Account) => { reported.push(account); } } as never);
    return { ...h, reported };
  };
  /** A Claude Code home in the logins folder with a login file (none: signed out) and its note. */
  const home = (id: string, login: string | undefined, email?: string) => {
    const dir = path.join(logins, 'claude', id);
    mkdirSync(dir, { recursive: true });
    if (login) writeFileSync(path.join(dir, '.credentials.json'), login);
    if (email) writeFileSync(path.join(dir, '.autark-login.json'), JSON.stringify({ email }));
    return dir;
  };
  return { root, logins, first: company(), second: company(), home };
}

test('a login made in one company is offered to the other at its next detect, and after "Use" it is a plan there: switched on, checked, the same home', async (t) => {
  const { logins, first, second, home } = pc(t);
  const dir = home('acc_lena', credentials('r1'), 'lena@example.com');
  first.repo.save(row('acc_lena', { provider: 'claude', auth: 'cli', home: dir, email: 'lena@example.com' }));
  home('acc_out', undefined, 'out@example.com'); // signed out: nothing to adopt
  home('acc_max', credentials('r2'), 'max@example.com'); // the second company has Max's login in a home of before
  second.repo.save(row('acc_old', { provider: 'claude', auth: 'cli', home: path.join(logins, '..', 'company-2', 'accounts', 'claude', 'acc_old'), email: 'max@example.com' }));

  const report = await second.service.detect();
  await second.settle();
  assert.equal(second.service.get('acc_lena'), undefined, 'offered, not adopted: no row, so nothing uses it and no linked PC gets it');
  assert.deepEqual(report.found?.map((login) => [login.key, login.provider, login.where, login.email, login.declined]), [['claude:acc_lena', 'claude', 'other-company', 'lena@example.com', undefined]], 'a signed-out login and one the company has already are not offered');
  assert.equal(second.checks.length, 0, 'no check before the person said "Use"');
  await second.service.useFound('claude:acc_lena');
  await second.settle();
  const adopted = second.service.get('acc_lena');
  assert.ok(adopted, 'Lena\'s login is a plan of the second company too');
  assert.deepEqual([adopted.home, adopted.enabled, adopted.state, adopted.label, adopted.email], [dir, true, 'ok', 'Claude Code 2', 'lena@example.com']);
  assert.ok(second.checks.includes('acc_lena'), 'and checked at once');
  assert.deepEqual(second.service.list().map((account) => account.id).sort(), ['acc_lena', 'acc_old'], 'no row for a signed-out login or a person it has already');
  assert.deepEqual(readdirSync(path.join(logins, 'claude')).sort(), ['acc_lena', 'acc_max', 'acc_out'], 'no copy, no new home');

  await second.service.detect(true);
  await second.settle();
  assert.equal(second.service.list().length, 2, 'detecting again doubles nothing');
  await first.service.detect();
  await first.settle();
  assert.deepEqual(first.service.list().map((account) => account.id), ['acc_lena'], 'the first company keeps its row; Max\'s login is only offered');
  await first.service.useFound('claude:acc_max');
  assert.deepEqual(first.service.list().map((account) => account.id).sort(), ['acc_lena', 'acc_max'], 'and is its plan after "Use"');
});

test('a Codex login found in the default home runs in another company\'s home of that e-mail only when it is the same workspace', (t) => {
  const { root, logins } = pc(t);
  const user = path.join(root, 'user');
  const idToken = `h.${Buffer.from(JSON.stringify({ email: 'lena@example.com' })).toString('base64url')}.s`;
  const auth = (workspace: string, refresh: string, at: string) => JSON.stringify({ tokens: { id_token: idToken, access_token: `a-${refresh}`, refresh_token: refresh, account_id: workspace }, last_refresh: at });
  mkdirSync(path.join(user, '.codex'), { recursive: true });
  writeFileSync(path.join(user, '.codex', 'auth.json'), auth('ws-business', 'b1', '2026-11-16T10:00:00Z'));
  const personal = path.join(logins, 'codex', 'acc_personal'); // another company's home: the same e-mail, the personal workspace
  mkdirSync(personal, { recursive: true });
  writeFileSync(path.join(personal, 'auth.json'), auth('ws-personal', 'p1', '2026-11-15T10:00:00Z'));
  writeFileSync(path.join(personal, '.autark-login.json'), JSON.stringify({ email: 'lena@example.com' }));
  const homes = new CliHomes({
    accounts: logins, active: (logins) => logins, db: {} as never, env: {}, homeDir: user, repo: { list: () => [] } as never, save: (account) => account, blank: () => { throw new Error('unused'); },
    login: async () => ({ started: false }), require: () => { throw new Error('unused'); }, mkdir: async () => {},
  });
  const business = homes.found(row('acc_new', { provider: 'codex', auth: 'cli' }));
  assert.equal(business.home, path.join(logins, 'codex', 'acc_new'), 'the business workspace gets a home of its own');
  assert.equal(JSON.parse(readFileSync(path.join(business.home!, 'auth.json'), 'utf8')).tokens.account_id, 'ws-business');
  assert.equal(JSON.parse(readFileSync(path.join(personal, 'auth.json'), 'utf8')).tokens.account_id, 'ws-personal', 'the personal one stays as it was');

  writeFileSync(path.join(personal, 'auth.json'), auth('ws-business', 'b0', '2026-11-15T10:00:00Z')); // the same workspace there
  assert.equal(homes.found(row('acc_two', { provider: 'codex', auth: 'cli' })).home, personal, 'the same login: its one home');
  writeFileSync(path.join(personal, '.autark-login.json'), JSON.stringify({ email: 'lena@example.com', signer: 'other' }));
  assert.notEqual(homes.found(row('acc_three', { provider: 'codex', auth: 'cli' })).home, personal, 'not a copy signed in by somebody else');
});

test('the home\'s note names the login\'s e-mail once a check knows it – the other company adopts by it', async (t) => {
  const { logins, first, home } = pc(t);
  const dir = home('acc_new', credentials('r1'));
  first.repo.save(row('acc_new', { provider: 'claude', auth: 'cli', home: dir, state: 'unknown' }));
  first.answers.set('acc_new', { state: 'ok', plan: 'max', email: 'lena@example.com' });
  await first.service.check('acc_new');
  assert.equal(readNote(dir).email, 'lena@example.com');
  assert.equal(readNote(path.join(logins, 'claude', 'acc_none')).email, undefined);
});

test('removing it in one company drops only that row: the home and the other company\'s row stay, and it is not adopted back', async (t) => {
  const { logins, first, second, home } = pc(t);
  const dir = home('acc_lena', credentials('r1'), 'lena@example.com');
  first.repo.save(row('acc_lena', { provider: 'claude', auth: 'cli', home: dir, email: 'lena@example.com' }));
  await second.service.detect();
  await second.service.useFound('claude:acc_lena');
  await second.settle();
  assert.ok(second.service.get('acc_lena'));

  await second.service.remove('acc_lena');
  assert.equal(second.service.get('acc_lena'), undefined);
  assert.deepEqual(readdirSync(path.join(logins, 'claude')), ['acc_lena'], 'the login\'s home stays');
  assert.equal(first.service.get('acc_lena')?.home, dir, 'the first company keeps using it');
  const report = await second.service.detect(true);
  await second.settle();
  assert.equal(second.service.get('acc_lena'), undefined, 'removed here: the next detect does not adopt it again');
  assert.deepEqual(report.found?.map((login) => [login.key, login.declined]), [['claude:acc_lena', true]], 'it stays on offer as declined: "Use" can bring it back');
});

test('signing out in one company signs the one login out for both: no linked PC\'s login comes back, no unexpected sign-out is reported', async (t) => {
  const { first, second, home } = pc(t);
  const dir = home('acc_lena', credentials('r1'), 'lena@example.com');
  first.repo.save(row('acc_lena', { provider: 'claude', auth: 'cli', home: dir, email: 'lena@example.com' }));
  await second.service.detect();
  await second.service.useFound('claude:acc_lena');
  await second.settle();
  const theirs = second.service.get('acc_lena')!;
  assert.equal(theirs.state, 'ok');

  await first.service.logout('acc_lena');
  const logout = first.calls.find((call) => call.args.join(' ') === 'auth logout');
  assert.equal(logout?.options.env?.CLAUDE_CONFIG_DIR, dir, 'the CLI signs out in the one home');
  assert.equal(signedOut.has(second.db, theirs), true, 'the mark is the home\'s: the second company sees it too');
  second.answers.set('acc_lena', { state: 'needs_login', message: 'Not logged in' });
  assert.equal((await second.service.check('acc_lena', true)).state, 'needs_login');
  assert.deepEqual([first.reported, second.reported], [[], []], 'the person\'s own sign-out is no sign-in work in either company');

  second.answers.set('acc_lena', { state: 'ok', plan: 'max' }); // the person signs in again (in either company)
  await second.service.check('acc_lena');
  assert.equal(signedOut.has(first.db, first.service.get('acc_lena')!), false, 'a working login ends the mark for both');
});

/** A company folder's own database, with a plan in each of these homes. */
function book(dir: string, homes: string[]): void {
  const db = new Db(path.join(dir, 'workforce.db'));
  migrate(db);
  for (const at of homes) new AccountRepo(db).save(row(path.basename(at), { provider: 'claude', auth: 'cli', home: at }));
  db.close();
}

test('persons told apart on one PC: a sign-in in the old shared folder is offered to the person whose company uses it, not to the other one', async (t) => {
  const { root, logins, home } = pc(t);
  const first = path.join(root, 'first');
  const companies = { dir: root, first };
  const folder = { isa: first, stan: path.join(root, 'company-2'), stan2: path.join(root, 'company-3') };
  const names = { isa: 'Isa', stan: 'Stan Haas', stan2: 'Stan Haas' };
  for (const key of ['isa', 'stan', 'stan2'] as const) {
    mkdirSync(folder[key]);
    writeFileSync(path.join(folder[key], 'settings.json'), JSON.stringify({ profile: { name: names[key], company: key } }));
    writeFileSync(path.join(folder[key], LOCAL_PROFILE_FILE), '{"id":"legacy"}');
  }
  const theirs = home('acc_stan', credentials('r1'), 'stan@example.com');
  const both = home('acc_both', credentials('r2'), 'both@example.com');
  home('acc_loose', credentials('r3'), 'loose@example.com'); // no company's account names it
  book(folder.stan, [theirs, both]);
  book(folder.stan2, []);
  book(folder.isa, [both]);
  const found = async (dataDir: string) => {
    const app = { dataDir, companies };
    const accounts = profileLogins(app)!;
    const h = harness({ app, accounts, homeDir: path.join(root, 'user') });
    h.login.codex = false;
    return { h, accounts, app, keys: (await h.service.detect()).found?.map((login) => login.key).sort() };
  };
  const isa = await found(folder.isa);
  const stan = await found(folder.stan2);
  assert.notEqual(stan.accounts, logins, 'two persons, two plan stores');
  assert.deepEqual(stan.keys, ['claude:acc_stan'], 'what only his other company runs: not the one Isa runs too, nor one nobody can place');
  assert.deepEqual(isa.keys, [], 'nothing another person runs, and not the one nobody can place');
  assert.equal((await stan.h.service.useFound('claude:acc_stan')).home, theirs, 'the same home, no second sign-in');
  // A plan that arrives from a linked PC takes the home its person has here already, never another person's.
  assert.equal(sharedHome(stan.accounts, 'claude', 'stan@example.com', stan.app), theirs);
  assert.equal(sharedHome(isa.accounts, 'claude', 'stan@example.com', isa.app), undefined);

  writeFileSync(path.join(folder.stan, 'workforce.db'), 'not a database');
  assert.deepEqual((await found(folder.isa)).keys, [], 'also while another company cannot be read');
});

test('older company homes: only other companies of this local profile, read-only until Use', async (t) => {
  const { root, logins } = pc(t);
  const first = path.join(root, 'first');
  const dataDir = path.join(root, 'company-2');
  const app = { dataDir, companies: { dir: root, first } };
  const make = (data: string, id: string) => {
    const home = path.join(data, 'accounts', 'claude', id);
    mkdirSync(home, { recursive: true });
    writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ profile: { name: 'Lena', company: 'Studio' } }));
    writeFileSync(path.join(home, '.autark-login.json'), JSON.stringify({ email: id + '@example.com' }));
    writeFileSync(path.join(home, '.credentials.json'), credentials('test-' + id));
    return home;
  };
  const dir = make(first, 'acc_first');
  // A pre-profile home can predate Autark's own sign-in note.
  const unnoted = path.join(first, 'accounts', 'claude', 'acc_older');
  mkdirSync(unnoted);
  writeFileSync(path.join(unnoted, '.credentials.json'), credentials('old'));
  writeFileSync(path.join(unnoted, '.claude.json'), JSON.stringify({ oauthAccount: { emailAddress: 'older@example.com' } }));
  // A home no company's plan names: nobody can say who signed in there.
  make(first, 'acc_loose');
  book(first, [dir, unnoted]);
  book(dataDir, [make(dataDir, 'acc_here')]);
  const separate = path.join(root, 'company-3');
  make(separate, 'acc_separate');
  writeFileSync(path.join(separate, LOCAL_PROFILE_FILE), JSON.stringify({ id: '00000000-0000-0000-0000-000000000003' }));
  const gone = path.join(root, 'company-4');
  book(gone, [make(gone, 'acc_gone')]);
  writeFileSync(path.join(gone, REMOVED_FILE), '');
  const other = path.join(root, 'company-5');
  book(other, [make(other, 'acc_other')]);
  make(other, 'default'); // reserved for the CLI's actual default home
  const linked = path.join(root, 'company-6');
  mkdirSync(linked);
  writeFileSync(path.join(linked, 'settings.json'), JSON.stringify({ profile: { name: 'Lena' } }));
  symlinkSync(path.join(separate, 'accounts'), path.join(linked, 'accounts'), 'junction');
  book(linked, []);
  assert.equal(profileLogins(app), logins);
  const h = harness({ app, accounts: logins, homeDir: path.join(root, 'user') });
  h.login.codex = false;
  const before = readdirSync(first);
  const report = await h.service.detect();
  assert.deepEqual(report.found?.map((row) => [row.key, row.company, row.email]).sort(), [
    ['claude:acc_first', 'Studio', 'acc_first@example.com'], ['claude:acc_older', 'Studio', 'older@example.com'], ['claude:acc_other', 'Studio', 'acc_other@example.com'],
  ]);
  assert.ok(!JSON.stringify(report).includes(root), 'no home path');
  assert.deepEqual(h.repo.list(), []);
  assert.deepEqual(h.checks, []);
  assert.deepEqual(readdirSync(first), before, 'no binding or writes in the other company');
  await h.service.declineFound('claude:acc_first');
  assert.equal(h.service.lastDetection()?.found?.find((row) => row.key === 'claude:acc_first')?.declined, true);
  assert.deepEqual(h.repo.list(), []);
  assert.equal((await h.service.useFound('claude:acc_first')).home, dir);
  await h.settle();
  assert.deepEqual(h.checks, ['acc_first']);
});
