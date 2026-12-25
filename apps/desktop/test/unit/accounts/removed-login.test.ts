// 07.12.2026: a person removes a plan from a company and it stays removed – also where this PC holds the same login in a
// second home, and after a restart – while another company on the PC keeps its account and its sign-in untouched. The offer
// for a login names its whole address, also the one for a CLI's default home.
// Owns: these assertions only. Never: a real CLI, account or login (temporary folders with made-up login files).

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SettingsStore } from '../../../src/runtime/settings/service.ts';
import { harness } from './harness.ts';

const EMAIL = 'lena@example.com';

function temp(t: TestContext): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'wf-removed-'));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  return dir;
}

/** A Claude Code home in the PC's logins folder, as any company on the PC leaves it. */
function claudeHome(accounts: string, id: string, org = 'org-one', email = EMAIL): string {
  const home = path.join(accounts, 'claude', id);
  mkdirSync(home, { recursive: true });
  writeFileSync(path.join(home, '.autark-login.json'), JSON.stringify({ email }));
  writeFileSync(path.join(home, '.claude.json'), JSON.stringify({ oauthAccount: { emailAddress: email, organizationUuid: org } }));
  writeFileSync(path.join(home, '.credentials.json'), JSON.stringify({ claudeAiOauth: { accessToken: 'a', refreshToken: `r-${id}`, expiresAt: 1_900_000_000_000 } }));
  return home;
}

function company(accounts: string, options: Parameters<typeof harness>[0] = {}) {
  const h = harness({ accounts, realMkdir: true, ...options });
  h.login.codex = false; // nothing in a default home unless a test puts it there
  return h;
}

const offers = async (h: ReturnType<typeof harness>) => (await h.service.detect(true)).found ?? [];
const declinedOf = async (h: ReturnType<typeof harness>) => (await offers(h)).map((entry) => [entry.email, entry.declined === true]);

test('a removed login stays removed: its other home is no new offer, also after a restart; "Use" brings it back', async (t) => {
  const accounts = temp(t);
  claudeHome(accounts, 'acc_one');
  claudeHome(accounts, 'acc_two');
  const h = company(accounts);
  assert.deepEqual(await declinedOf(h), [[EMAIL, false]], 'one login in two homes is one offer');
  const account = await h.service.useFound((await offers(h))[0].key);
  await h.settle();
  assert.deepEqual(await offers(h), []);

  await h.service.remove(account.id);
  assert.deepEqual(h.repo.list(), []);
  assert.deepEqual(await declinedOf(h), [[EMAIL, true]], 'the second home does not come back as a found login');
  claudeHome(accounts, 'acc_three');
  const restarted = company(accounts, { db: h.db });
  assert.deepEqual(await declinedOf(restarted), [[EMAIL, true]], 'nor does a later one, after a restart');
  assert.deepEqual(restarted.repo.list(), []);

  await restarted.service.useFound((await offers(restarted))[0].key);
  await restarted.settle();
  assert.equal(restarted.repo.list().length, 1, 'the person changed their mind');
  assert.deepEqual(await offers(restarted), []);
});

test('the same address in another workspace is another login: still offered', async (t) => {
  const accounts = temp(t);
  claudeHome(accounts, 'acc_one');
  const h = company(accounts);
  const account = await h.service.useFound((await offers(h))[0].key);
  await h.settle();
  await h.service.remove(account.id);
  claudeHome(accounts, 'acc_business', 'org-two');
  assert.deepEqual((await offers(h)).map((entry) => [entry.key, entry.declined === true]).sort(), [['claude:acc_business', false], ['claude:acc_one', true]]);
});

test('removing a login in one company leaves the other company\'s account and its sign-in as they were', async (t) => {
  const accounts = temp(t);
  const home = claudeHome(accounts, 'acc_one');
  const login = readFileSync(path.join(home, '.credentials.json'), 'utf8');
  const first = company(accounts);
  const second = company(accounts);
  const mine = await first.service.useFound((await offers(first))[0].key);
  const theirs = await second.service.useFound((await offers(second))[0].key);
  await first.settle();
  await second.settle();

  await first.service.remove(mine.id);
  await first.settle();
  assert.deepEqual(first.repo.list(), []);
  assert.deepEqual(second.repo.list().map((entry) => [entry.id, entry.home]), [[theirs.id, home]]);
  assert.equal(readFileSync(path.join(home, '.credentials.json'), 'utf8'), login, 'the sign-in file is untouched');
  assert.equal(first.calls.some((call) => call.args.includes('logout')), false, 'no CLI was signed out');
  assert.deepEqual(await offers(second), [], 'the other company sees no change');
});

test('the person\'s Remove counts on all their PCs, without the address in the settings; a removal that arrives by sync stays this PC\'s', async (t) => {
  const accounts = temp(t);
  claudeHome(accounts, 'acc_one');
  for (const synced of [false, true]) {
    const seed = harness();
    const settings = new SettingsStore({ bus: seed.bus, clock: seed.clock, dataDir: temp(t) });
    const h = company(accounts, { settings });
    const account = await h.service.useFound((await offers(h))[0].key);
    await h.settle();
    await h.service.remove(account.id, { synced });
    const shared = settings.get().preferences.declinedLogins ?? [];
    assert.equal(shared.length, synced ? 0 : 1);
    assert.ok(shared.every((key) => /^claude:login:[0-9a-f]{16}:[0-9a-f]{12}$/.test(key)), shared.join());
    assert.deepEqual(await declinedOf(h), [[EMAIL, true]], 'either way it is not offered as new here');
  }
});

test('a sign-in in a CLI\'s default home is offered with its address, and counts as removed when that login was', async (t) => {
  const accounts = temp(t);
  const homeDir = temp(t);
  const claims = Buffer.from(JSON.stringify({ email: EMAIL })).toString('base64url');
  const auth = JSON.stringify({ tokens: { id_token: `x.${claims}.x`, access_token: 'a', refresh_token: 'r', account_id: 'workspace-one' }, last_refresh: '2026-12-01T00:00:00Z' });
  mkdirSync(path.join(homeDir, '.codex'), { recursive: true });
  writeFileSync(path.join(homeDir, '.codex', 'auth.json'), auth);
  const h = company(accounts, { homeDir });
  h.login.codex = true;
  assert.deepEqual(await offers(h), [{ key: 'codex:default', provider: 'codex', where: 'this-pc', email: EMAIL }]);

  // the same login in a home another company made: taken from there, then removed
  const home = path.join(accounts, 'codex', 'acc_other');
  mkdirSync(home, { recursive: true });
  writeFileSync(path.join(home, '.autark-login.json'), JSON.stringify({ email: EMAIL }));
  writeFileSync(path.join(home, 'auth.json'), auth);
  assert.deepEqual((await offers(h)).map((entry) => entry.key), ['codex:acc_other'], 'one login in both sources: offer the shared home once');
  const account = await h.service.useFound('codex:acc_other');
  assert.deepEqual(await offers(h), [], 'no default-home duplicate after Use');
  await h.settle();
  await h.service.remove(account.id);
  assert.deepEqual((await offers(h)).map((entry) => [entry.key, entry.declined === true]), [['codex:acc_other', true]]);
  assert.equal(readFileSync(path.join(homeDir, '.codex', 'auth.json'), 'utf8'), auth, 'the person\'s own CLI stays signed in');
});

test('a different workspace still has its own offer, also beside an active plan with the same address', async (t) => {
  const accounts = temp(t);
  claudeHome(accounts, 'acc_personal');
  claudeHome(accounts, 'acc_business', 'org-two');
  const h = company(accounts);
  await h.service.useFound('claude:acc_personal');
  await h.settle();
  assert.deepEqual((await offers(h)).map((entry) => entry.key), ['claude:acc_business']);
  await h.service.declineFound('claude:acc_business');
  assert.deepEqual(await declinedOf(h), [[EMAIL, true]]);
});

test('declining a default login keeps its address beside another active plan, Use takes only that login', async (t) => {
  const accounts = temp(t);
  const homeDir = temp(t);
  claudeHome(accounts, 'acc_personal');
  const h = company(accounts, { homeDir });
  await h.service.useFound('claude:acc_personal');
  await h.settle();
  h.login.claude = true;
  writeFileSync(path.join(homeDir, '.claude.json'), JSON.stringify({ oauthAccount: { emailAddress: 'other@example.com' } }));
  await offers(h);
  await h.service.declineFound('claude:default');
  assert.deepEqual(await declinedOf(h), [['other@example.com', true]]);
  assert.equal(h.repo.list().length, 1);
  await h.service.useFound('claude:default');
  assert.equal(h.repo.list().length, 2);
  assert.deepEqual(await offers(h), []);
});

test('a removal another PC sent is written before the call gives way to anything else; a person\'s own says who made it', async (t) => {
  const accounts = temp(t);
  const me = { n: 1, kind: 'human', role: 'ceo', ref: 'human', status: 'active' };
  const numbers = { self: () => ({ user: 1, device: 1 }), users: () => [me], user: () => me, userOf: () => me } as unknown as NonNullable<Parameters<typeof harness>[0]>['numbers'];
  for (const synced of [true, false]) {
    const id = synced ? 'acc_one' : 'acc_two';
    claudeHome(accounts, id);
    const h = company(accounts, { numbers });
    const account = await h.service.useFound((await offers(h))[0].key);
    await h.settle();
    h.db.run("INSERT INTO feed (kind, id, seq, l, at, by, gone, h) VALUES ('accounts', ?, 1, 1, 1, 'dev_here', 1, '')", [account.id]); // the line of its removal, as the list keeps it
    const done = h.service.remove(account.id, { synced });
    if (synced) assert.equal(h.repo.get(account.id), undefined, 'the sync\'s own write is still open');
    await done;
    assert.equal(h.repo.get(account.id), undefined);
    assert.equal(h.db.get<{ h: string }>("SELECT h FROM feed WHERE kind = 'accounts' AND id = ?", [account.id])?.h, synced ? '' : 'by:human');
    rmSync(path.join(accounts, 'claude', id), { recursive: true, force: true, maxRetries: 3 });
  }
});
