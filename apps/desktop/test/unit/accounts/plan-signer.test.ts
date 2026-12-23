// Whose plan is offered in a person's other companies (accounts/signer.ts, cli-homes.ts shared): only a login the person signed
// in to themselves. One a colleague shares with a company works there on the person's PC, and is offered nowhere else – by the
// mark of who signed in, and for a login from before that mark by whether another user's PC ever belonged to the company that
// made it. A sign-in the person finishes makes a plan theirs, one they stop changes nothing.
// Owns: these assertions only. Never: a real CLI, account or login; every login here is invented.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { AccountRepo } from '../../../src/runtime/accounts/repo.ts';
import { claimDefault, claimHome, markDefault, offersDefault, ownsDefault } from '../../../src/runtime/accounts/home-access.ts';
import { markArrived, SignerMarks } from '../../../src/runtime/accounts/signer.ts';
import { readNote, writeNote } from '../../../src/runtime/accounts/cli-homes.ts';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate } from '../../../src/runtime/db/migrate.ts';
import { profileLogins } from '../../../src/runtime/root/profiles.ts';
import { LOCAL_PROFILE_FILE, REMOVED_FILE } from '../../../src/shared/model/companies.ts';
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
  const other = new Db(path.join(side, 'workforce.db'));
  try { migrate(other); } finally { other.close(); }
  t.after(() => { db.close(); rmSync(root, { recursive: true, force: true }); }); // Windows removes no folder with an open database
  let number = 0;
  const app = { dataDir: work, companies };
  const accounts = profileLogins(app)!;
  return {
    db, app, side,
    /** Another user's (or this person's own) device in the list of `work`. */
    device: (id: string, user: number, { self = 0, removed = null as number | null, kind = 'pc' } = {}) =>
      db.run('INSERT INTO devices (id, name, kind, role, fingerprint, public_key, status, self, paired_at, revoked_at, n, user_n) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', [id, id, kind, 'peer', `fp-${id}`, `key-${id}`, 'offline', self, 1, removed, ++number, user]),
    /** A plan of `work`: signed in here, or `synced` – it came from a linked PC. */
    plan: (id: string, synced = false, createdLater = 0) => {
      const home = claimHome(app, accounts, 'claude', id, synced);
      mkdirSync(home, { recursive: true });
      writeFileSync(path.join(home, '.credentials.json'), login(id));
      writeNote(home, { email: `${id}@example.com` });
      new AccountRepo(db).save(row(id, { provider: 'claude', auth: 'cli', home, email: `${id}@example.com`, ...(createdLater ? { createdAt: Math.round(statSync(home).birthtimeMs) + createdLater } : {}) }));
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
  writeNote(plan('own'), { signer: 'own' });
  plan('unmarked');
  plan('max', true);
  assert.deepEqual(await offered(), ['claude:own'], 'Max\'s plan arrived from his PC and works in that company; one without a mark may be his too, made here or not');
});

test('the mark of who signed in decides, whatever the company looks like', async (t) => {
  const { device, plan, offered } = pc(t);
  device('lena-pc', 1, { self: 1 });
  device('max-pc', 2);
  writeNote(plan('mine', true), { signer: 'own' }); // signed in on another PC of hers
  writeNote(plan('his'), { signer: 'other' });
  writeNote(plan('running'), { signer: 'open' });
  writeNote(plan('older'), { signer: 'unclear' });
  assert.deepEqual(await offered(), ['claude:mine']);
});

test('without a mark, a plan is the person\'s own only when it was made here and no other user\'s device ever was in the company', async (t) => {
  const { device, plan, offered } = pc(t);
  device('lena-pc', 1, { self: 1 });
  device('lena-laptop', 1);
  plan('laptop', true);
  plan('here');
  assert.deepEqual(await offered(), ['claude:here'], 'one that came from a PC may be anybody\'s: whose PC sent it is not known any more');
  device('max-phone', 2, { kind: 'phone', removed: 5 });
  assert.deepEqual(await offered(), [], 'Max may have finished that sign-in on his phone, which is gone by now');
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

test('a plan of a company that is gone is not taken for the person\'s own because another company adopted it', async (t) => {
  const { device, plan, offered } = pc(t);
  device('lena-pc', 1, { self: 1 });
  plan('adopted', false, 60_000); // its home is a minute older than its row: some other company made it
  plan('made', false, 1000);
  assert.deepEqual(await offered(), ['claude:made']);
});

test('a removed company that cannot be read any more takes back what nobody marked', async (t) => {
  const { device, plan, offered, side } = pc(t);
  device('lena-pc', 1, { self: 1 });
  plan('made');
  assert.deepEqual(await offered(), ['claude:made']);
  const gone = path.join(path.dirname(side), 'company-3');
  mkdirSync(gone);
  writeFileSync(path.join(gone, REMOVED_FILE), '{}');
  assert.deepEqual(await offered(), [], 'it may have had other users, and may have run this plan');
});

test('a login of somebody else in a CLI\'s default home takes the offer back until the person signs in there', (t) => {
  const { app } = pc(t);
  assert.equal(claimDefault(app, 'claude'), true);
  assert.equal(offersDefault(app, 'claude'), true);
  markDefault(app, 'claude', false);
  assert.equal(offersDefault(app, 'claude'), false);
  assert.equal(ownsDefault(app, 'claude'), true, 'it still runs here, for this company');
  claimDefault(app, 'claude');
  assert.equal(offersDefault(app, 'claude'), false, 'one more plan here says nothing about whose login it is');
  markDefault(app, 'claude', true);
  assert.equal(offersDefault(app, 'claude'), true);
});

test('a login from another user\'s PC never becomes the person\'s own by the key it names', (t) => {
  const { db, plan } = pc(t);
  const mine = { user: 1, device: 'lena-pc', key: 'key-lena-pc' };
  const numbers = { self: () => mine, device: () => mine, deviceByRef: () => undefined, deviceByKey: (key: string) => (key === mine.key ? mine : { user: 2, device: 'max-pc', key }) } as never;
  const account = (id: string) => ({ id, provider: 'claude' as const, home: plan(id) });
  const says = (from: number, signer: string | undefined, same: boolean, before?: 'own' | 'other') => {
    const at = account(`p${from}${signer ?? ''}${same}${before ?? ''}`);
    if (before) writeNote(at.home, { signer: before });
    markArrived(db, numbers, at, { signer, from }, same, 1);
    return readNote(at.home).signer;
  };
  assert.equal(says(2, mine.key, false, 'own'), 'other', 'Max\'s PC sends another login and names Lena\'s PC');
  assert.equal(says(2, mine.key, true, 'other'), 'other');
  assert.equal(says(2, mine.key, true, 'own'), 'own', 'the very login she signed in to, back from his PC');
  assert.equal(says(1, mine.key, false), 'own');
  assert.equal(says(1, 'key-max-pc', false, 'own'), 'other');
  assert.equal(says(1, undefined, false, 'own'), 'unclear', 'her own PC with an older version names nobody');
  assert.equal(says(2, undefined, false, 'own'), 'other');
  assert.equal(says(1, undefined, true, 'own'), 'own');
});

test('a sign-in finished on a device this company does not know is not the person\'s', (t) => {
  const { db, app, plan } = pc(t);
  const mine = { user: 1, device: 'lena-pc', key: 'key-lena-pc' };
  const numbers = { self: () => mine, device: () => mine, deviceByKey: () => undefined, deviceByRef: (ref: string) => (ref === 'lena-phone' ? { ...mine, device: ref } : undefined) } as never;
  const account = { id: 'made', provider: 'claude' as const, home: plan('made') };
  const hooks = new SignerMarks().hooks({ db, app, numbers, now: () => 1, stopped: () => false, again: () => undefined });
  const finished = (device?: string) => { hooks.signing(account); hooks.signed(account, true, device); return readNote(account.home).signer; };
  assert.equal(finished('unknown-phone'), 'other');
  assert.equal(finished('lena-phone'), 'own');
  assert.equal(finished(), 'own', 'at this PC');
});

test('a crash during a sign-in leaves the mark of before, unless a new login was written', (t) => {
  const { plan } = pc(t);
  const same = { id: 'same', provider: 'claude' as const, home: plan('same') };
  const newer = { id: 'newer', provider: 'claude' as const, home: plan('newer') };
  const before = new SignerMarks();
  for (const account of [same, newer]) { writeNote(account.home, { signer: 'own' }); before.start(account); assert.equal(readNote(account.home).signer, 'open'); }
  writeFileSync(path.join(newer.home, '.credentials.json'), login('somebody-elses'));
  new SignerMarks().recover([same, newer]);
  assert.equal(readNote(same.home).signer, 'own');
  assert.equal(readNote(newer.home).signer, 'open', 'who finished it is not known: offered nowhere until the next sign-in');
});
