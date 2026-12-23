// Withdrawal on the fake mesh. Only invented accounts and inert files under a temporary home.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { claimHome } from '../../../src/runtime/accounts/home-access.ts';
import { Db } from '../../../src/runtime/db/database.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { harness, row } from '../accounts/harness.ts';
import { link, makePc, Net, settle } from './sync-net.ts';
import { until } from './sync-kinds-rig.ts';

for (const scenario of ['unreadable then free', 'unreadable then used', 'restart at withdrawal', 'intent write fails', 'retry', 'success', 'replacement', 'reuse', 'same id', 'already absent', 'reclaimed', 'other company', 'uncertain', 'no-op', 'Claude retry', 'list refresh']) test('withdrawn login: ' + scenario, async (t) => {
  const claude = scenario === 'Claude retry';
  if (claude && process.platform === 'darwin') return t.skip('no Claude login file on macOS');
  const provider = claude ? 'claude' : 'codex';
  const name = claude ? '.credentials.json' : 'auth.json';
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'withdraw-'));
  const net = new Net();
  const owner = makePc(net, 'dev_owner');
  const id = 'acc_shared';
  const home = path.join(root, 'owner', provider, id);
  const original = path.join(home, name);
  fs.mkdirSync(home, { recursive: true });
  fs.writeFileSync(original, JSON.stringify(claude ? { claudeAiOauth: { accessToken: 'dummy', refreshToken: 'invented', expiresAt: 1793900000000 } } : { tokens: { refresh_token: 'invented', access_token: 'dummy', account_id: 'sample' } }));
  const a = harness({ db: owner.h.db, accounts: path.dirname(path.dirname(home)), homeDir: root });
  Object.assign(owner.h.services, { accounts: a.service, paths: { data: home, workspace: root, accounts: path.join(root, 'owner') } });
  const plan = row(id, { auth: 'cli', provider, home, email: 'plan@example.invalid' });
  a.repo.save(plan);
  owner.restart();

  const second = makePc(net, 'dev_second');
  const secondRoot = path.join(root, 'second');
  const linked = harness({ db: second.h.db, accounts: secondRoot, homeDir: root });
  Object.assign(second.h.services, { accounts: linked.service, paths: { data: secondRoot, workspace: root, accounts: secondRoot } });
  second.restart();
  link(owner, second);

  const companies = { first: path.join(root, 'first'), dir: path.join(root, 'more') };
  const app = { companies, dataDir: companies.first };
  const accounts = path.join(companies.dir, 'logins');
  fs.mkdirSync(companies.first);
  fs.writeFileSync(path.join(companies.first, '.local-profile.json'), '{"id":"legacy","storeId":"legacy"}');
  const open = () => {
    const db = new Db(path.join(app.dataDir, 'workforce.db'));
    const pc = makePc(net, 'dev_member', { db });
    const b = harness({ db, app, accounts, homeDir: root });
    Object.assign(pc.h.services, { accounts: b.service, paths: { data: app.dataDir, workspace: root, accounts } });
    Object.assign(pc.h.services.host, { app });
    pc.restart();
    return { pc, ...b };
  };
  let member = open();
  const local = path.join(accounts, provider, 'acc_personal');
  fs.mkdirSync(local, { recursive: true });
  fs.writeFileSync(path.join(local, name), 'inert local fixture');
  member.repo.save({ ...plan, id: 'acc_personal', home: local, email: 'personal@example.invalid', thisPcOnly: true });
  t.after(async () => {
    await a.service.dispose();
    await linked.service.dispose();
    await member.service.dispose();
    for (const pc of [owner, second, member.pc]) { pc.detach(); pc.h.db.close(); }
    fs.rmSync(root, { recursive: true, force: true });
  });
  const connect = async () => { link(owner, member.pc, 'per_member0001'); await settle(); };
  await connect();
  const copy = path.join(accounts, provider, id, name);
  await until(() => fs.existsSync(copy));
  assert.ok(fs.existsSync(copy), 'verified transfer');
  await member.settle();
  net.part(owner, member.pc);
  const pending = () => new KvRepo(member.db).list('sync.loginCleanup').length;
  const unreadable = scenario.startsWith('unreadable');
  const folder = path.join(companies.dir, 'company-2');
  // The other company's read-only open fails until its fixture DB becomes available.
  if (unreadable) fs.mkdirSync(folder);
  let writes = 0;
  let announced = false;
  if (scenario === 'intent write fails') {
    member.bus.on('account.removed', () => { announced = true; });
    member.db.raw.function('attempted', () => ++writes);
    member.db.exec(`CREATE TEMP TRIGGER reject_cleanup BEFORE INSERT ON kv WHEN NEW.ns = 'sync.loginCleanup'
      BEGIN SELECT attempted(); SELECT RAISE(ABORT, 'injected intent failure'); END`);
  }
  const restart = scenario === 'restart at withdrawal';
  let committed: { account: boolean; pending: boolean } | undefined;
  if (restart) {
    // Observe the first committed tombstone independently of the writer and interrupt
    // the continuation before it can do any post-removal work.
    const reader = new Db(path.join(app.dataDir, 'workforce.db'), { readonly: true });
    const exec = member.db.raw.exec.bind(member.db.raw);
    t.mock.method(member.db.raw, 'exec', (sql: string) => {
      exec(sql);
      if (sql === 'COMMIT' && !committed && reader.get("SELECT 1 FROM feed WHERE kind = 'accounts' AND id = ? AND gone = 1", [id])) {
        committed = { account: !!reader.get('SELECT 1 FROM accounts WHERE id = ?', [id]), pending: new KvRepo(reader).has('sync.loginCleanup', id) };
        reader.close();
      }
    });
    const remove = member.service.remove.bind(member.service);
    t.mock.method(member.service, 'remove', async (...args: Parameters<typeof remove>) => {
      await remove(...args);
      throw new Error('injected stop after local withdrawal');
    });
  }
  let attempts = 0;
  const fail = (file: unknown) => {
    assert.equal(file, copy);
    attempts++;
    if (scenario === 'no-op') return;
    throw new Error('injected transient deletion failure');
  };
  if (scenario !== 'success') {
    t.mock.method(fs.promises, 'rm', async (file: unknown) => fail(file));
    t.mock.method(fs, 'unlinkSync', fail);
    syncBuiltinESMExports();
  }
  try {
    a.repo.save({ ...plan, thisPcOnly: true });
    owner.h.bus.emit('account.upserted', a.repo.get(id)!);
    await settle();
    assert.ok(member.repo.get(id));
    net.together(owner, member.pc);
    await member.pc.sync.catchUp(owner.id);
    await member.settle();
  } finally { t.mock.restoreAll(); syncBuiltinESMExports(); }
  if (scenario === 'intent write fails') {
    assert.ok(writes > 0);
    assert.ok(member.repo.get(id));
    assert.ok(member.db.get("SELECT 1 FROM feed WHERE kind = 'accounts' AND id = ? AND gone = 0", [id]));
    assert.equal(pending(), 0);
    assert.equal(announced, false);
    assert.equal(attempts, 0);
    assert.ok(fs.existsSync(copy));
    return;
  }
  assert.equal(member.repo.get(id), undefined);
  await linked.service.checkNow(id);
  assert.equal(linked.service.get(id)?.state, 'ok');
  assert.equal(linked.service.get(id)?.thisPcOnly, true);
  assert.ok(fs.existsSync(path.join(secondRoot, provider, id, name)));
  await a.service.checkNow(id);
  assert.ok(fs.existsSync(original) && a.service.get(id)?.state === 'ok');
  if (scenario === 'success') {
    assert.equal(fs.existsSync(copy), false);
    assert.equal(pending(), 0);
    return;
  }
  if (restart) assert.deepEqual(committed, { account: false, pending: true });
  assert.equal(attempts, restart || unreadable ? 0 : 1);
  assert.ok(fs.existsSync(copy));
  if (scenario === 'list refresh') {
    // A device-number conflict in apply.ts asks for the lists again on the same link.
    const { core } = member.pc.sync;
    assert.ok(core.greeted.delete(owner.id));
    assert.ok(await core.pull(owner.id));
    assert.ok(core.greeted.has(owner.id));
    assert.ok(fs.existsSync(copy), 'a list refresh is not a reconnect');
    assert.equal(pending(), 1);
  }
  net.part(owner, member.pc);
  member.pc.detach();
  await member.service.dispose();
  member.db.close();
  net.devices.delete(member.pc.id);
  member = open();
  assert.ok(fs.existsSync(copy));
  assert.equal(pending(), 1, 'still pending after reopening the database');
  if (scenario === 'reclaimed') assert.equal(claimHome(app, accounts, provider, id), path.dirname(copy));
  if (unreadable) {
    net.together(owner, member.pc);
    await connect();
    assert.ok(fs.existsSync(copy), 'still unreadable on first reconnect');
    assert.equal(pending(), 1);
    net.part(owner, member.pc);
  }
  if (scenario === 'other company' || unreadable) {
    if (!unreadable) fs.mkdirSync(folder);
    const other = harness({ db: new Db(path.join(folder, 'workforce.db')), accounts, homeDir: root });
    if (scenario !== 'unreadable then free') other.repo.save({ ...plan, home: path.dirname(copy) });
    await other.service.dispose();
    other.db.close();
  }
  if (scenario === 'same id') member.repo.save({ ...plan, home: path.dirname(copy), thisPcOnly: true });
  if (scenario === 'already absent') fs.unlinkSync(copy);
  if (scenario === 'replacement') fs.writeFileSync(copy, 'independent');
  if (scenario === 'reuse') member.repo.save({ ...plan, id: 'acc_local', home: path.dirname(copy) });
  if (scenario === 'uncertain') fs.mkdirSync(folder);
  net.together(owner, member.pc);
  if (scenario === 'no-op') {
    t.mock.method(fs, 'unlinkSync', fail);
    syncBuiltinESMExports();
  }
  try { await connect(); } finally { t.mock.restoreAll(); syncBuiltinESMExports(); }
  if (scenario === 'no-op') assert.equal(attempts, 2);
  const removed = scenario === 'unreadable then free' || restart || scenario === 'list refresh' || scenario === 'retry' || claude || scenario === 'already absent';
  assert.equal(fs.existsSync(copy), !removed, 'only the unchanged withdrawn copy goes on reconnect');
  assert.equal(pending(), removed ? 0 : 1);
  assert.equal(Boolean(member.repo.get(id)), scenario === 'same id');
  await member.service.checkNow('acc_personal');
  assert.equal(member.service.get('acc_personal')?.state, 'ok');
  assert.ok(fs.existsSync(path.join(local, name)));
});
