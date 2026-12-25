// 25.12.2026: signing out a plan whose program is not on this device. A phone gets the ChatGPT login from the PC and has no Codex
// unless the person fetched it; a call needs only that login. So a sign-out there ends the login itself, the login sync finds none
// it could read as a new sign-in, no check turns the account back into one that can carry a call, and a file that cannot be deleted
// is said. Where the program is there it signs out itself, and a CLI's default home is never touched.
// Owns: these assertions. Never touches a real home (temp folders only) or runs a real CLI.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { signedOut } from '../../../src/runtime/accounts/cli-homes.ts';
import { engineCandidates } from '../../../src/runtime/calls/voice/engine-choice.ts';
import { loginsKind } from '../../../src/runtime/devices/sync/kinds/logins.ts';
import { harness, row } from './harness.ts';

const LOGIN = JSON.stringify({ tokens: { id_token: 'id', access_token: 'access', refresh_token: 'r1', account_id: 'org-1' }, last_refresh: '2026-12-25T10:00:00Z' });
const MISSING = { state: 'error' as const, message: 'Codex is not installed.', missing: true };

function phone(t: { after(fn: () => void): void }, codex: string | null = null) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'wf-sign-out-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const accounts = path.join(root, 'accounts');
  const user = path.join(root, 'user');
  const home = path.join(accounts, 'codex', 'acc_plan');
  mkdirSync(home, { recursive: true });
  mkdirSync(path.join(user, '.codex'), { recursive: true });
  const h = harness({ accounts, homeDir: user, clis: { codex }, testProfile: true });
  h.repo.save(row('acc_plan', { provider: 'codex', auth: 'cli', home, state: 'error', checkMessage: MISSING.message, planVoice: true }));
  if (!codex) h.answers.set('acc_plan', MISSING);
  const services = { db: h.db, accounts: h.service, clock: h.clock, paths: { accounts }, log: { info() {}, warn() {}, error() {}, debug() {} } };
  const sync = loginsKind(services as never, { platform: 'linux', env: {}, homeDir: user });
  const carries = () => engineCandidates({ accounts: h.service.list(), realtime: 'off', mayBill: () => true, liveOn: () => 0 }).find((one) => one.offer.id === 'codex-live')!.offer.available;
  return { ...h, home, file: path.join(home, 'auth.json'), user, sync, carries, plan: () => h.service.get('acc_plan')! };
}

test('signed out without its program: the login is gone, and neither the login sync nor a check brings the account back into a call', async (t) => {
  const p = phone(t);
  writeFileSync(p.file, LOGIN);
  writeFileSync(path.join(p.home, 'config.toml'), 'x = 1\n');
  assert.equal(p.carries(), true, 'before: the login from the PC carries a call');
  assert.ok(await p.sync.read('acc_plan'), 'and the sync sees it');

  await p.service.logout('acc_plan');
  assert.equal(existsSync(p.file), false, 'the login is gone');
  assert.ok(readdirSync(p.home).includes('config.toml'), 'nothing else is');
  assert.equal(await p.sync.read('acc_plan'), undefined);
  assert.equal(signedOut.has(p.db, p.plan()), true, 'the sync found no login that would end the sign-out');
  for (const background of [true, false]) {
    await p.service.check('acc_plan', background);
    assert.equal(p.plan().state, 'needs_login', background ? 'the monitor\'s check' : 'a check the person asked for');
    assert.equal(p.carries(), false);
  }
  await p.service.dispose();
});

test('a missing program alone is still said as such: only the person\'s own sign-out makes it signed out', async (t) => {
  const p = phone(t);
  writeFileSync(p.file, LOGIN);
  await p.service.check('acc_plan', true);
  assert.deepEqual([p.plan().state, p.plan().checkMessage], ['error', MISSING.message]);
  assert.equal(p.carries(), true);
  await p.service.dispose();
});

test('a login file that cannot be deleted is said, and the account does not pass for signed out', async (t) => {
  const p = phone(t);
  mkdirSync(p.file); // a folder in its place: rm without recursive refuses it
  await assert.rejects(p.service.logout('acc_plan'), /could not be signed out: its login file on this device cannot be deleted/);
  assert.equal(p.plan().state, 'error');
  assert.equal(signedOut.has(p.db, p.plan()), false);
  await p.service.dispose();
});

test('where the program is there it signs out itself, and a plan in the CLI\'s default home keeps its file', async (t) => {
  const there = phone(t, '/bin/codex');
  writeFileSync(there.file, LOGIN);
  await there.service.logout('acc_plan');
  assert.ok(there.calls.some((call) => call.args.join(' ') === 'logout'));
  assert.equal(existsSync(there.file), true, 'the file is the program\'s to remove');
  await there.service.dispose();

  const p = phone(t);
  const theirs = path.join(p.user, '.codex', 'auth.json');
  writeFileSync(theirs, LOGIN);
  p.repo.save(row('acc_default', { provider: 'codex', auth: 'cli', state: 'ok' }));
  await p.service.logout('acc_default');
  assert.equal(existsSync(theirs), true);
  await p.service.dispose();
});