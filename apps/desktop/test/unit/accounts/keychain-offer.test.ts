// Invented plans only. The Mac case must need neither a Mac nor a CLI.
// Owns: evidence for My ID's Keychain offers. Never: reads a real login.

import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { LOCAL_PROFILE_FILE } from '../../../src/shared/model/companies.ts';
import { signedOut } from '../../../src/runtime/accounts/cli-homes.ts';
import { AccountRepo } from '../../../src/runtime/accounts/repo.ts';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate } from '../../../src/runtime/db/migrate.ts';
import { DB_FILE } from '../../../src/runtime/portability/backup.ts';
import { keychainOffers } from '../../../src/runtime/remote/keychain-offer.ts';
import { harness, row } from './harness.ts';

const label = { provider: 'claude', email: 'plan@example.com' } as const;
const checked = row('plan', { ...label, auth: 'cli', createdAt: 10, checkedAt: 11 });

function setup(t: { after(fn: () => void): void }) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'plan-label-'));
  const app = { dataDir: path.join(dir, 'first'), companies: { dir, first: path.join(dir, 'first') } };
  mkdirSync(app.dataDir);
  writeFileSync(path.join(app.dataDir, LOCAL_PROFILE_FILE), '{"id":"legacy","storeId":"legacy"}');
  const db = new Db(path.join(app.dataDir, DB_FILE));
  t.after(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });
  migrate(db);
  return { app, db };
}

test('only Mac Claude with a matching checked plan can use a label instead of a login file', (t) => {
  const here = setup(t);
  const repo = new AccountRepo(here.db);
  const login = { ...label, home: path.join(here.app.dataDir, 'managed') };
  const offer = () => keychainOffers(here, 'darwin')(login);
  assert.equal(offer(), false);
  repo.save({ ...checked, ...login, checkedAt: undefined });
  assert.equal(offer(), false);
  repo.save({ ...checked, ...login, state: 'needs_login' });
  assert.equal(offer(), false);
  repo.save({ ...checked, ...login });
  const mac = keychainOffers(here, 'darwin');
  assert.equal(mac(login), true);
  assert.equal(mac({ ...login, signedIn: false }), false);
  assert.equal(mac({ ...login, provider: 'codex' }), false);
  assert.equal(mac({ ...login, home: login.home + '-other' }), false);
  assert.equal(mac({ ...login, email: 'someone@example.com' }), false);
  assert.equal(mac({ ...login, email: undefined }), false);
  assert.equal(mac(label), false);
  assert.equal(keychainOffers(here, 'linux')(login), false);
});

test('a checked plan still shows while cooling or switched off here, not after sign-out or Remove', (t) => {
  const here = setup(t);
  const { repo, service } = harness(here);
  t.after(() => service.dispose());
  const offer = (after?: number) => keychainOffers(here, 'darwin')({ ...label, after });
  for (const state of ['ok', 'cooling'] as const) {
    repo.save({ ...checked, state });
    assert.equal(offer(), true);
    assert.equal(service.update(checked.id, { enabled: false }).state, 'disabled');
    assert.equal(offer(), true);
    service.update(checked.id, { enabled: false });
    assert.equal(offer(9), true);
    assert.equal(offer(10), false);
    assert.equal(keychainOffers(here, 'darwin')({ ...label, signedIn: false }), false);
  }
  signedOut.mark(here.db, checked, 12);
  assert.equal(offer(), false);
});

test('disabled is not evidence by itself, and an old success cannot certify another reading or login', (t) => {
  const here = setup(t);
  const { repo, service } = harness(here);
  t.after(() => service.dispose());
  const offer = (email: string = label.email) => keychainOffers(here, 'darwin')({ ...label, email });
  const off = { ...checked, enabled: false, state: 'disabled' } as const;
  repo.save(off);
  assert.equal(offer(), false);
  repo.save(checked);
  service.update(checked.id, { enabled: false });
  assert.equal(offer(), true);
  repo.save({ ...off, checkedAt: 12 });
  assert.equal(offer(), false);
  repo.save({ ...off, email: 'new@example.com' });
  assert.equal(offer('new@example.com'), false);
  for (const state of ['error', 'unknown', 'needs_login', 'cooling', 'ok'] as const) {
    repo.save({ ...checked, state, checkedAt: state === 'cooling' || state === 'ok' ? undefined : checked.checkedAt });
    assert.equal(offer(), false);
    service.update(checked.id, { enabled: false });
    assert.equal(offer(), false);
  }
});

test('default: an account must be newer than removal, and a sign-out wins over a stale check', (t) => {
  const here = setup(t);
  new AccountRepo(here.db).save(checked);
  const mac = keychainOffers(here, 'darwin');
  assert.equal(mac({ ...label, after: 9 }), true);
  assert.equal(mac({ ...label, after: 10 }), false);
  signedOut.mark(here.db, checked, 12);
  assert.equal(keychainOffers(here, 'darwin')(label), false);
});

test('only a company of this profile can confirm the plan; its stale success cannot reverse logout here', (t) => {
  const here = setup(t);
  const dir = path.join(here.app.companies.dir, 'company-2');
  mkdirSync(dir);
  const other = new Db(path.join(dir, DB_FILE));
  try { migrate(other); new AccountRepo(other).save(checked); } finally { other.close(); }
  const offer = () => keychainOffers(here, 'darwin')(label);
  const binding = path.join(dir, LOCAL_PROFILE_FILE);
  writeFileSync(binding, '{"id":"12345678-1234-1234-1234-123456789abc"}');
  assert.equal(offer(), false);
  writeFileSync(binding, '{"id":"legacy","storeId":"legacy"}');
  assert.equal(offer(), true);
  new AccountRepo(here.db).save(checked);
  signedOut.mark(here.db, checked, 12);
  assert.equal(offer(), false);
});
