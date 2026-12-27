// 5.1.25: two CEOs and a member with their own PCs. Sign-in, removal and the sign-out to-do.
// Owns: these assertions. Never: real accounts, sign-ins, devices or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { LOCAL_PROFILE_FILE } from '../../../src/shared/model/companies.ts';
import { defaultKey, homeKey, homesIn } from '../../../src/runtime/accounts/company-homes.ts';
import { writeNote } from '../../../src/runtime/accounts/cli-homes.ts';
import { claimDefault, claimHome } from '../../../src/runtime/accounts/home-access.ts';
import { whoseKey } from '../../../src/runtime/accounts/dismissed.ts';
import { Db } from '../../../src/runtime/db/database.ts';
import { DB_FILE } from '../../../src/runtime/portability/backup.ts';
import { CEO_SCOPES } from '../../../src/shared/model/people.ts';
import { Relogin } from '../../../src/runtime/accounts/relogin.ts';
import { anothersPlan } from '../../../src/runtime/accounts/switches.ts';
import type { Numbers, UserEntry } from '../../../src/runtime/numbers/types.ts';
import { PeopleRepo } from '../../../src/runtime/people/repo.ts';
import { profileLogins } from '../../../src/runtime/root/profiles.ts';
import { personOffers } from '../../../src/runtime/remote/own-plans.ts';
import { harness as work } from '../chat/harness.ts';
import { ACCOUNTS, harness, row } from './harness.ts';
import { claudeLogin, T1 } from './plans-rig.ts';

const LENA = 'per_lena000001';
const MEMBER = 'per_anna000001';

function pc(user: number): Numbers {
  const users: UserEntry[] = ['human', LENA, MEMBER].map((ref, i) => ({
    n: i + 1, kind: 'human', ref, name: ref, role: i === 2 ? 'member' : 'ceo', status: 'active',
  }));
  return {
    self: () => ({ user, device: user }),
    users: () => users,
    user: (n: number) => users.find((item) => item.n === n),
    userOf: (ref: string) => users.find((item) => item.ref === ref),
    device: (n: number) => ({ kind: 'pc', n, user: n, key: `pc-${n}` }),
    devices: () => users.map(({ n }) => ({ kind: 'pc', n, user: n })),
  } as unknown as Numbers;
}

test('removal: two CEOs remain, but the former CEO who shared the plan is now a member with a PC', () => {
  assert.equal(anothersPlan({ onlyFor: { was: MEMBER, at: 5 } }, pc(1)), false);
  assert.equal(anothersPlan({ onlyFor: { was: LENA, at: 5 } }, pc(1)), true);
});

test('removal: on a member’s PC the rule reserving removal to another CEO does not apply', () => {
  assert.equal(anothersPlan({ onlyFor: { was: LENA, at: 5 } }, pc(3)), false);
});

for (const provider of ['claude', 'codex'] as const) test(`a new ${provider} sign-in never inherits Everyone from an unfinished entry`, async (t) => {
  const h = harness();
  t.after(() => h.service.dispose());
  const pending = row('acc_shared', {
    provider, auth: 'cli', state: 'needs_login', home: path.join(ACCOUNTS, provider, 'acc_shared'),
  });
  h.repo.save(pending);
  const added = await h.service.add({ provider });
  assert.notEqual(added.id, pending.id);
  assert.notEqual(added.home, pending.home);
  assert.equal(added.thisPcOnly, true);
  assert.equal(!!h.repo.get(pending.id)?.thisPcOnly, false);
  assert.equal((await h.service.add({ provider })).id, added.id);
});

function disk(t: { after(fn: () => Promise<void>): void }) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'plan-readd-'));
  const first = path.join(dir, 'first');
  mkdirSync(first);
  writeFileSync(path.join(first, LOCAL_PROFILE_FILE), '{"id":"legacy"}');
  const app = { dataDir: first, companies: { dir, first } };
  const homeDir = path.join(dir, 'user');
  writeFileSync(path.join(first, 'settings.json'), JSON.stringify({ profile: { name: 'Lena', company: 'Team' } }));
  const accounts = profileLogins(app)!; // create the PC's ownership record before the full profile binding
  const h = harness({ app, accounts, db: new Db(path.join(first, DB_FILE)), homeDir, realMkdir: true });
  t.after(async () => { await h.service.dispose(); h.db.close(); rmSync(dir, { recursive: true, force: true }); });
  return { h, app, first, accounts, homeDir };
}

test('Add again offers the default CLI after Remove on a faster PC', { skip: process.platform === 'darwin' }, async (t) => {
  const { h, app, first, accounts, homeDir } = disk(t);
  const email = 'plan@example.com';
  mkdirSync(path.join(homeDir, '.claude'), { recursive: true });
  writeFileSync(path.join(homeDir, '.claude', '.credentials.json'), claudeLogin('fixture-session', T1));
  writeFileSync(path.join(homeDir, '.claude.json'), JSON.stringify({ oauthAccount: { emailAddress: email } }));
  h.login.claude = true;
  h.login.codex = false;
  const offers = () => personOffers({ app, db: h.db, env: {}, homeDir }, accounts, h.service.removedPlans(), (p) => h.service.defaultRemoved(p));
  assert.deepEqual(offers().map((p) => p.email), [email]);
  const at = h.clock.now() + 45_000;
  await h.service.takeRemoved([{ key: whoseKey('claude', email), at }]);
  assert.deepEqual(offers(), []);
  h.clock.advance(1_000);
  const added = await h.service.add({ provider: 'claude', detected: true });
  assert.equal(added.createdAt, at + 1);
  assert.ok(homesIn(first, at).has(defaultKey('claude')));
  assert.deepEqual(offers().map((p) => [p.email, p.resumedAfter]), [[email, at]]);
});

test('Codex Add again uses the default login, not a newer copy waiting for cleanup after Remove', async (t) => {
  const { h, app, accounts, homeDir } = disk(t);
  const email = 'plan@example.com';
  const id = 'acc_retired';
  const old = claimHome(app, accounts, 'codex', id);
  const cli = path.join(homeDir, '.codex');
  const note = path.join(app.companies.dir, '.profiles', 'defaults', 'codex');
  assert.equal(claimDefault(app, 'codex'), true);
  for (const dir of [old, cli, note]) mkdirSync(dir, { recursive: true });
  writeNote(note, { signer: 'own' });
  writeNote(old, { email, signer: 'own' });
  const auth = (home: string) => path.join(home, 'auth.json');
  const login = (at: number) => JSON.stringify({
    tokens: { id_token: `e30.${Buffer.from(JSON.stringify({ email, sub: 'person' })).toString('base64url')}.x`,
      account_id: 'workspace', access_token: `fixture-${at}`, refresh_token: `test-${at}` },
    last_refresh: new Date(at).toISOString(),
  });
  writeFileSync(auth(cli), login(T1));
  writeFileSync(auth(old), login(T1 + 1_000));
  h.repo.save(row(id, { provider: 'codex', auth: 'cli', email, home: old, createdAt: h.clock.now() }));
  const sibling = path.join(app.companies.dir, 'company-2');
  mkdirSync(sibling);
  writeFileSync(path.join(sibling, DB_FILE), 'not a database');
  const at = h.clock.now() + 45_000;
  await h.service.takeRemoved([{ key: whoseKey('codex', email, 'workspace'), at }]);
  assert.equal(h.repo.get(id), undefined);
  assert.ok(existsSync(auth(old)), 'cleanup waits for the other company');
  const added = await h.service.add({ provider: 'codex', detected: true });
  assert.equal(added.createdAt, at + 1);
  assert.notEqual(added.home, old);
  assert.equal(readFileSync(auth(added.home!), 'utf8'), login(T1));
  rmSync(sibling, { recursive: true });
  await h.service.detect(true);
  await h.settle();
  assert.ok(!existsSync(auth(old)));
  assert.equal(readFileSync(auth(added.home!), 'utf8'), login(T1));
});

test('Add follows a known Remove even with an unfinished entry or a faster peer clock', async (t) => {
  const { h, accounts, first } = disk(t);
  const pending = row('acc_pending', {
    provider: 'codex', auth: 'cli', state: 'needs_login', home: path.join(accounts, 'codex', 'acc_pending'), thisPcOnly: true,
  });
  h.repo.save(pending);
  const now = h.clock.now();
  for (const [provider, at] of [['codex', now - 1], ['claude', now + 45_000]] as const) {
    await h.service.takeRemoved([{ key: whoseKey(provider, 'plan@example.com'), at }]);
    h.service.update(pending.id, { label: 'Still unfinished' });
    const added = await h.service.add({ provider });
    assert.notEqual(added.id, pending.id);
    assert.equal(added.createdAt, Math.max(now, at + 1));
    const later = homesIn(first, at); // what both offer routes can actually see on disk
    assert.ok(later.has(homeKey(added.home!)));
    assert.ok(!later.has(homeKey(pending.home!)));
    assert.equal((await h.service.add({ provider })).id, added.id);
  }
});

test('adding a plan leaves the other CEO’s unfinished entry alone and retries my own', async (t) => {
  const h = harness({ numbers: pc(1) });
  t.after(() => h.service.dispose());
  const pending = row('acc_pending', {
    provider: 'codex', auth: 'cli', state: 'needs_login', home: path.join(ACCOUNTS, 'codex', 'acc_pending'),
    thisPcOnly: true, onlyFor: { was: LENA, at: 5 },
  });
  h.repo.save(pending);
  const added = await h.service.add({ provider: 'codex', label: 'Mine' });
  assert.notEqual(added.id, pending.id);
  assert.notEqual(added.home, pending.home);
  assert.equal(added.onlyFor?.ref, 'human');
  assert.equal(h.signIns[0].options.env?.CODEX_HOME, added.home);
  assert.equal(h.repo.get(pending.id)?.label, pending.label);
  assert.equal((await h.service.add({ provider: 'codex' })).id, added.id);
  assert.equal(h.signIns.length, 1);
});

test('a member retries only their private unfinished entry, not one for the CEOs or another person', async (t) => {
  const h = harness({ numbers: pc(3) });
  t.after(() => h.service.dispose());
  for (const [id, onlyFor] of [['acc_ceos', { was: MEMBER, at: 5 }], ['acc_other', { ref: LENA, at: 5 }]] as const) {
    h.repo.save(row(id, {
      provider: 'claude', auth: 'cli', state: 'needs_login', home: path.join(ACCOUNTS, 'claude', id), thisPcOnly: true, onlyFor,
    }));
  }
  const added = await h.service.add({ provider: 'claude' });
  assert.equal(added.onlyFor?.ref, MEMBER);
  assert.equal(h.service.list().length, 3);
  assert.equal((await h.service.add({ provider: 'claude' })).id, added.id);
});

test('completing a private sign-in as the second CEO keeps the new login private even at an Everyone address', async (t) => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'private-signin-'));
  const accounts = path.join(root, 'accounts');
  const h = harness({ numbers: pc(2), accounts, homeDir: path.join(root, 'user'), realMkdir: true });
  t.after(async () => { await h.service.dispose(); h.db.close(); rmSync(root, { recursive: true, force: true }); });
  const shared = row('acc_shared', {
    provider: 'codex', auth: 'cli', email: 'plan@example.com', home: path.join(accounts, 'codex', 'acc_shared'), onlyFor: { was: LENA, at: 5 },
  });
  mkdirSync(shared.home!, { recursive: true });
  h.repo.save(shared);
  const removed: unknown[] = [];
  h.bus.on('account.removed', (event) => removed.push(event));

  const added = await h.service.add({ provider: 'codex' });
  assert.notEqual(added.home, shared.home);
  assert.equal(h.signIns[0].options.env?.CODEX_HOME, added.home);
  writeFileSync(path.join(added.home!, 'auth.json'), JSON.stringify({ tokens: { refresh_token: 'invented', account_id: 'workspace' } }));
  h.answers.set(added.id, { state: 'ok', plan: 'pro', email: shared.email });
  h.signIns[0].child.exit(0);
  await h.settle();

  const mine = h.service.get(added.id);
  assert.equal(mine?.state, 'ok');
  assert.equal(mine?.email, shared.email);
  assert.equal(mine?.home, added.home);
  assert.equal(mine?.thisPcOnly, true);
  assert.equal(mine?.onlyFor?.ref, LENA);
  assert.equal(h.service.get(shared.id)?.home, shared.home);
  assert.deepEqual(removed, []);

  h.service.update(added.id, { thisPcOnly: false }); // only now did she choose Everyone
  assert.equal(h.service.get(shared.id)?.home, added.home);
  assert.deepEqual(removed, [{ id: added.id, twinOf: shared.id }]);
});

test('the second CEO’s private plan signs out: the to-do goes to her and names only its provider', (t) => {
  const h = work();
  t.after(() => h.db.close());
  new PeopleRepo(h.db).save({
    id: LENA, name: 'Lena', title: 'CEO', avatar: { kind: 'initials', value: 'L' }, owner: false,
    role: 'ceo', scopes: CEO_SCOPES, status: 'active', createdAt: 1, updatedAt: 1, joinedAt: 1,
  });
  const plan = row('acc_private', {
    provider: 'codex', auth: 'cli', state: 'needs_login', label: 'Orchard', email: 'lena@example.com',
    thisPcOnly: true, onlyFor: { ref: LENA, at: 5 },
  });
  Object.assign(h.services, { numbers: pc(2), accounts: { list: () => [plan], get: (id: string) => id === plan.id ? plan : undefined } });
  const relogin = new Relogin({ services: () => h.services });
  relogin.signedOut(plan);
  const todo = relogin.openWork(plan.id);
  assert.ok(todo);
  assert.equal(todo.assigneeKind, 'human');
  assert.equal(todo.assigneeId, LENA);
  assert.equal(todo.title, 'Sign in to Codex again');
  assert.match(todo.notes, /Codex/);
  assert.doesNotMatch(todo.notes, /Orchard|lena@example\.com/);
});
