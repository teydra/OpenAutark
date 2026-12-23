// CEO order U14 (12.12.2026): a plan goes to all of its user's own PCs; `Account.thisPcOnly` now means "not shared with others" – an employee's PC
// gets it only while it is shared, and drops the row and the login file it copied when that is switched off again.
// Owns: these assertions only. Never: a real login or a second PC (the sync test harness, sync-net.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Account } from '../../../src/shared/model/providers.ts';
import type { AccountRemoval, AccountService, RuntimeServices } from '../../../src/runtime/contracts.ts';
import { withdrawHome } from '../../../src/runtime/accounts/home-access.ts';
import { AccountRepo } from '../../../src/runtime/accounts/repo.ts';
import { droppedLoginFiles, ownLoginFiles } from '../../../src/runtime/devices/sync/login-cleanup.ts';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate } from '../../../src/runtime/db/migrate.ts';
import { link, makePc, Net, settle, type Pc } from './sync-net.ts';

const base = { label: 'Codex', state: 'ok', priority: 0, enabled: true, createdAt: 1 } as const;
const login = (patch: Partial<Account> = {}): Account => ({ ...base, id: 'acc_codex', provider: 'codex', auth: 'cli', detected: true, email: 'lena@example.com', ...patch });

/** A, an employee's PC (B) and A's user's second PC (C); their account services know `get` and `remove` (what the row sync calls). */
function pcs() {
  const net = new Net();
  const a = makePc(net, 'dev_a');
  const b = makePc(net, 'dev_b');
  const c = makePc(net, 'dev_c');
  link(a, b, 'per_lena000001');
  link(a, c);
  const removed: string[] = [];
  for (const pc of [a, b, c]) {
    const repo = new AccountRepo(pc.h.db);
    (pc.h.services as { paths: RuntimeServices['paths'] }).paths = { accounts: path.join('data', pc.id, 'accounts') } as RuntimeServices['paths'];
    pc.h.services.accounts = {
      get: (id: string) => repo.get(id),
      list: () => repo.list(),
      remove: async (id: string, options?: AccountRemoval) => {
        const remove = () => {
          if (pc === b) removed.push(id);
          const home = repo.get(id)?.home;
          if (home) withdrawHome(pc.h.services.host.app, home);
          repo.remove(id);
        };
        if (options?.commit) options.commit(remove);
        else remove();
      },
    } as unknown as AccountService;
  }
  const save = (pc: Pc, account: Account) => { new AccountRepo(pc.h.db).save(account); pc.h.bus.emit('account.upserted', account); };
  const at = (pc: Pc) => new AccountRepo(pc.h.db).get('acc_codex');
  return { a, b, c, save, at, removed };
}

test('a plan not shared with others stays with its user\'s own PCs; shared it reaches the employee; switched off again her PC drops it', async () => {
  const { a, b, c, save, at, removed } = pcs();
  save(a, login({ thisPcOnly: true }));
  await settle();
  assert.equal(at(b), undefined, 'not shared: the employee never gets the row');
  assert.equal(at(c)?.thisPcOnly, true, 'the person\'s own second PC has it, with the choice');

  save(a, login()); // "Share with team"
  await settle();
  assert.equal(at(b)?.provider, 'codex');

  save(a, login({ thisPcOnly: true }));
  await settle();
  assert.deepEqual(removed, ['acc_codex'], 'the employee\'s PC drops it');
  assert.equal(at(b), undefined);
  assert.equal(at(c)?.thisPcOnly, true, 'the own PC keeps it');

  save(a, login()); // and shared once more: it comes back
  await settle();
  assert.equal(at(b)?.provider, 'codex');
});

test('an account that exists and was never kept here stays shared; an environment key still stays on its PC', async () => {
  const { a, b, save, at } = pcs();
  save(a, login());
  save(a, { ...base, id: 'acc_env', provider: 'openai', auth: 'env', envVar: 'OPENAI_API_KEY', detected: true });
  await settle();
  assert.equal(at(b)?.id, 'acc_codex');
  assert.equal(new AccountRepo(b.h.db).get('acc_env'), undefined);
});

test('switched off after it was shared: B drops the row and the login file it copied (no token stays), nothing else in the folder', async (t) => {
  const { a, b, save, at, removed } = pcs();
  const root = mkdtempSync(path.join(os.tmpdir(), 'wf-login-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const companies = { first: path.join(root, 'first'), dir: path.join(root, 'more') };
  mkdirSync(companies.first);
  writeFileSync(path.join(companies.first, '.local-profile.json'), '{"id":"legacy","storeId":"legacy"}');
  const accounts = path.join(companies.dir, 'logins');
  Object.assign(b.h.services, { paths: { accounts }, host: { app: { dataDir: companies.first, companies } } });
  save(a, login());
  await settle();
  const home = at(b)?.home;
  assert.equal(home, path.join(accounts, 'codex', 'acc_codex'), 'sync wrote the home as the folder named by the account id');
  mkdirSync(home!, { recursive: true });
  writeFileSync(path.join(home!, 'auth.json'), '{"tokens":{}}');
  writeFileSync(path.join(home!, 'config.toml'), 'model = "x"');
  save(a, login({ thisPcOnly: true }));
  await settle();
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.deepEqual(removed, ['acc_codex']);
  assert.equal(existsSync(path.join(home!, 'auth.json')), false, 'the copied login is gone');
  assert.equal(existsSync(path.join(home!, 'config.toml')), true, 'only login files go, the CLI settings stay');
});

test('another company on the PC is signed in with that home: the row goes here, the login file stays', async (t) => {
  const { a, b, save, at, removed } = pcs();
  const root = mkdtempSync(path.join(os.tmpdir(), 'wf-companies-'));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 3 }));
  const companies = { first: path.join(root, 'first'), dir: path.join(root, 'more') };
  const app = { dataDir: path.join(companies.dir, 'company-2'), companies };
  const accounts = path.join(companies.dir, 'logins');
  const services = b.h.services as unknown as { paths: RuntimeServices['paths']; host: { app: typeof app } };
  services.paths = { accounts } as RuntimeServices['paths'];
  services.host = { app };
  mkdirSync(app.dataDir, { recursive: true });
  writeFileSync(path.join(app.dataDir, '.local-profile.json'), '{"id":"legacy","storeId":"legacy"}');
  save(a, login());
  await settle();
  const home = at(b)!.home!;
  mkdirSync(home, { recursive: true });
  writeFileSync(path.join(home, 'auth.json'), '{"tokens":{}}');
  mkdirSync(companies.first, { recursive: true });
  const first = new Db(path.join(companies.first, 'workforce.db'));
  migrate(first);
  new AccountRepo(first).save(login({ id: 'acc_theirs', home }));
  first.close();

  save(a, login({ thisPcOnly: true }));
  await settle();
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.deepEqual(removed, ['acc_codex'], 'this company drops the account');
  assert.equal(existsSync(path.join(home, 'auth.json')), true, 'the other company stays signed in');

  const row = { id: 'acc_codex', provider: 'codex', auth: 'cli', home } as const;
  const files = () => droppedLoginFiles(app, accounts, row, []);
  const book = path.join(companies.first, 'workforce.db');
  const released = new Db(book);
  new AccountRepo(released).remove('acc_theirs');
  released.close();
  assert.deepEqual(files(), [path.join(home, 'auth.json')], 'a copy sync made here, that no company uses any more, goes');
  writeFileSync(book, 'not a database');
  assert.deepEqual(files(), [], 'accounts that cannot be read: in doubt the sign-in stays');
  rmSync(book);
  assert.deepEqual(files(), [], 'a missing database cannot prove the sign-in is unused');
});

test('a plan that arrives takes the home its person\'s other company runs in the old plan store, not a second one', async (t) => {
  const { a, b, save, at } = pcs();
  const root = mkdtempSync(path.join(os.tmpdir(), 'wf-companies-'));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 3 }));
  const companies = { first: path.join(root, 'first'), dir: path.join(root, 'more') };
  const id = '00000000-0000-0000-0000-000000000002';
  const [app, sibling] = ['company-2', 'company-3'].map((name) => ({ dataDir: path.join(companies.dir, name), companies }));
  for (const { dataDir } of [app!, sibling!]) {
    mkdirSync(dataDir, { recursive: true });
    writeFileSync(path.join(dataDir, '.local-profile.json'), JSON.stringify({ id }));
  }
  const home = path.join(companies.dir, 'logins', 'codex', 'acc_before');
  mkdirSync(home, { recursive: true });
  writeFileSync(path.join(home, '.autark-login.json'), JSON.stringify({ email: 'lena@example.com' }));
  const book = new Db(path.join(sibling!.dataDir, 'workforce.db'));
  migrate(book);
  new AccountRepo(book).save(login({ id: 'acc_before', home }));
  book.close();
  const services = b.h.services as unknown as { paths: RuntimeServices['paths']; host: { app: typeof app } };
  services.paths = { accounts: path.join(companies.dir, 'logins', '.profiles', id) } as RuntimeServices['paths'];
  services.host = { app };
  save(a, login());
  await settle();
  assert.equal(at(b)?.home, home);
});

test('login files go only from a home sync made for this very account: not a default home, another folder, a home another row uses, or an odd id', () => {
  const accounts = path.join('data', 'accounts');
  const own = path.join(accounts, 'codex', 'acc_codex');
  const row = { id: 'acc_codex', provider: 'codex', auth: 'cli', home: own } as const;
  assert.deepEqual(ownLoginFiles(accounts, row, []), [path.join(own, 'auth.json')]);
  assert.deepEqual(ownLoginFiles(accounts, { ...row, home: path.join('home', 'me', '.codex') }, []), [], 'a CLI default home');
  assert.deepEqual(ownLoginFiles(accounts, { ...row, home: path.join(accounts, 'codex', 'acc_other') }, []), [], 'the folder of another account');
  assert.deepEqual(ownLoginFiles(accounts, row, [{ id: 'acc_two', home: own }]), [], 'another row here uses the same home');
  assert.deepEqual(ownLoginFiles(accounts, { ...row, id: '../x', home: path.join(accounts, 'codex', '..', 'x') }, []), [], 'an id that is no folder name');
  assert.deepEqual(ownLoginFiles(accounts, { ...row, auth: 'api_key' }, []), [], 'no plan login');
  assert.deepEqual(ownLoginFiles(accounts, { ...row, home: undefined }, []), []);
});
