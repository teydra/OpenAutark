// Whose plan is offered in a person's other companies (accounts/signer.ts, cli-homes.ts shared): only a login the person signed
// in to themselves. One a colleague shares with a company works there on the person's PC, and is offered nowhere else – by the
// mark of who signed in, and for a login from before that mark by whether another user's PC ever belonged to the company that
// made it. A sign-in the person finishes makes a plan theirs, one they stop changes nothing.
// Owns: these assertions only. Never: a real CLI, account or login; every login here is invented.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { AccountRepo } from '../../../src/runtime/accounts/repo.ts';
import { claimHome } from '../../../src/runtime/accounts/home-access.ts';
import { readNote, writeNote } from '../../../src/runtime/accounts/cli-homes.ts';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate } from '../../../src/runtime/db/migrate.ts';
import { profileLogins } from '../../../src/runtime/root/profiles.ts';
import { LOCAL_PROFILE_FILE } from '../../../src/shared/model/companies.ts';
import { harness, row } from './harness.ts';

const login = (refresh: string) => JSON.stringify({ claudeAiOauth: { accessToken: `a-${refresh}`, refreshToken: refresh, expiresAt: 1_793_900_000_000, scopes: [], subscriptionType: 'max' } });

/** One person's PC with two companies, `work` (where plans are made or arrive) and `side` (which looks for offers). */
function pc(t: { after(fn: () => void): void }) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'plan-signer-'));
  const work = path.join(root, 'first');
  const side = path.join(root, 'company-2');
  const companies = { dir: root, first: work };
  for (const [folder, company] of [[work, 'Work'], [side, 'Side']]) {
    mkdirSync(folder);
    writeFileSync(path.join(folder, 'settings.json'), JSON.stringify({ profile: { name: 'Lena', company } }));
    writeFileSync(path.join(folder, LOCAL_PROFILE_FILE), '{"id":"legacy"}');
  }
  const db = new Db(path.join(work, 'workforce.db'));
  migrate(db);
  t.after(() => { db.close(); rmSync(root, { recursive: true, force: true }); }); // Windows removes no folder with an open database
  let number = 0;
  const app = { dataDir: work, companies };
  const accounts = profileLogins(app)!;
  return {
    db, app,
    /** Another user's (or this person's own) device in the list of `work`. */
    device: (id: string, user: number, { self = 0, removed = null as number | null, kind = 'pc' } = {}) =>
      db.run('INSERT INTO devices (id, name, kind, role, fingerprint, public_key, status, self, paired_at, revoked_at, n, user_n) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', [id, id, kind, 'peer', `fp-${id}`, `key-${id}`, 'offline', self, 1, removed, ++number, user]),
    /** A plan of `work`: signed in here, or `synced` – it came from a linked PC. */
    plan: (id: string, synced = false) => {
      const home = claimHome(app, accounts, 'claude', id, synced);
      mkdirSync(home, { recursive: true });
      writeFileSync(path.join(home, '.credentials.json'), login(id));
      writeNote(home, { email: `${id}@example.com` });
      new AccountRepo(db).save(row(id, { provider: 'claude', auth: 'cli', home, email: `${id}@example.com` }));
      return home;
    },
    offered: async () => {
      const there = { dataDir: side, companies };
      const h = harness({ app: there, accounts: profileLogins(there)!, homeDir: path.join(root, 'user') });
      h.login.codex = false;
      return (await h.service.detect()).found?.map((found) => found.key).sort();
    },
  };
}

test('a plan a colleague signed in to and shares with the company is not offered in the person\'s other company; their own is', async (t) => {
  const { device, plan, offered } = pc(t);
  device('lena-pc', 1, { self: 1 });
  device('max-pc', 2);
  plan('own');
  plan('max', true);
  assert.deepEqual(await offered(), ['claude:own'], 'Max\'s plan arrived from his PC: it works in that company and is offered nowhere else');
});

test('the mark of who signed in decides, whatever the company looks like', async (t) => {
  const { device, plan, offered } = pc(t);
  device('lena-pc', 1, { self: 1 });
  device('max-pc', 2);
  writeNote(plan('mine', true), { signer: 'own' }); // signed in on another PC of hers
  writeNote(plan('his'), { signer: 'other' });
  writeNote(plan('running'), { signer: 'open' });
  assert.deepEqual(await offered(), ['claude:mine']);
});

test('without a mark, a plan from another PC is the person\'s own only where no other user\'s PC ever was', async (t) => {
  const { device, plan, offered } = pc(t);
  device('lena-pc', 1, { self: 1 });
  device('lena-laptop', 1);
  device('max-phone', 2, { kind: 'phone' });
  plan('laptop', true);
  assert.deepEqual(await offered(), ['claude:laptop']);
  device('max-pc', 2, { removed: 5 });
  assert.deepEqual(await offered(), [], 'Max\'s PC was removed, his plan may still be here');
});

test('a finished sign-in makes the plan the person\'s own; a stopped one leaves it as it was; while it runs it is nobody\'s', async (t) => {
  const { db, app, plan } = pc(t);
  const home = plan('shared', true);
  writeNote(home, { signer: 'other' });
  const h = harness({ app, db, accounts: profileLogins(app)! });
  await h.service.login('shared');
  await h.settle();
  assert.equal(readNote(home).signer, 'open');
  h.signIns.at(-1)!.child.exit(1);
  await h.settle();
  assert.equal(readNote(home).signer, 'other', 'closed without signing in: the colleague\'s login is still there');
  await h.service.login('shared');
  await h.settle();
  h.signIns.at(-1)!.child.exit(0);
  await h.settle();
  assert.equal(readNote(home).signer, 'own');
});