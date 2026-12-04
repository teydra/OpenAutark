// End-to-end (8.1.12, Felix 04.12.2026): an employee's PC from before the identity-sync work – a REAL schema-103 profile (the
// published 0.3.9 schema, test/fixtures/schema-0.3.9.sql) that knows its employer – is started on 0.3.29, migrates to the current
// schema and moves into the employer's company at its first sync, over the real peer link (two headless runtimes on this machine,
// loopback discovery, demo engine, no meeting server, nothing outside this machine).
//
// A  – the employer: a fresh 0.3.29 company ("Gartenverein Beispiel", CEO) with Mira as a person; her PC is stored there the way the
//      old pairing stored it (devices row with allow.personId, no more) – the one synthetic part on this side.
// E  – Mira's PC: schema 103 with her own company from before (own agents Ida and Bo, chats, tasks, knowledge, a paired employer
//      row `joinedAs: employee`). Its device identity is NOT invented: a first start of the runtime in a probe folder makes the
//      real key (sealed by this folder's runtime.key), the probe's identity and self row go into the 103 profile, so the runtime
//      opens it like a profile of this machine (a profile with partner PCs and an unreadable identity is refused: identity.ts:89).
//
// Checks (before / during / after):
//  - runtime version 0.3.29 (system.info), and the source is the tag's: CI passes WORKFORCE_EXPECT_COMMIT;
//  - BEFORE the start: E's file is schema 103, has no numbers (`users`), no company key, one employer row – read from the file;
//  - the first sync is the real path: A logs "a PC from before is placed in the company" for E, E logs "this PC is a device of the
//    company now" (devices/sync/lists.ts:48, :95) – nothing is set in the database by the test after the start;
//  - AFTER: schema 128 and one pre-upgrade copy (schema 103); E shows A's Company ID (same company); E's person and device numbers
//    are those A gave it; A's users are the same on E; E's own agents are users of the company on both sides with one number;
//    no user, device or company key twice; E's rows of before are still there (conversations, messages, agents, tasks, knowledge,
//    people, spaces, files); A lists E online as Mira's PC, once; A's chat with Mira reaches E and her reply reaches A as hers.
// Not checked: the Electron shell and the installer (headless runtime only), real keychains, a real 0.3.9/0.3.2x A side (its
// device row is synthetic), the meeting server and the Internet relay.
// Run: node scripts/build.mjs --only cli,ui && node --test test/e2e/runtime-s103-sync.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { cp, mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { startRuntime } from './lib/runtime-client.mjs';

const A_ENV = { WORKFORCE_DISCOVERY_TARGETS: '127.0.0.2,127.0.0.3' };
const E_ENV = { WORKFORCE_DISCOVERY_TARGETS: '127.0.0.3,127.0.0.2' };
const T = 1_795_000_000_000;
const fixture = readFileSync(new URL('../fixtures/schema-0.3.9.sql', import.meta.url), 'utf8');
const seed = readFileSync(new URL('../fixtures/schema-103-employee-seed.sql', import.meta.url), 'utf8');
const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));

async function until(read, ok, what, timeoutMs = 60_000, stepMs = 300) {
  const deadline = Date.now() + timeoutMs;
  let value;
  for (;;) {
    try { value = await read(); } catch (error) { value = { error: String(error?.message ?? error) }; }
    if (ok(value)) return value;
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}: ${JSON.stringify(value)?.slice(0, 700)}`);
    await new Promise((resolve) => setTimeout(resolve, stepMs));
  }
}

/** Read-only query of a profile's database (a running runtime's too). */
function query(dataDir, sql, ...args) {
  const db = new DatabaseSync(path.join(dataDir, 'workforce.db'), { readOnly: true });
  try { return db.prepare(sql).all(...args); } finally { db.close(); }
}
const one = (dataDir, sql, ...args) => query(dataDir, sql, ...args)[0];

/** The runtime's log lines (<data>/logs/runtime.log, JSON lines) with message `msg`. */
function logLines(dataDir, msg) {
  let text = '';
  try { text = readFileSync(path.join(dataDir, 'logs', 'runtime.log'), 'utf8'); } catch { return []; }
  return text.split('\n').flatMap((line) => { try { const entry = JSON.parse(line); return entry.msg === msg ? [entry] : []; } catch { return []; } });
}

const deviceOf = (runtime, id) => runtime.client.call('devices.list').then((list) => list.find((device) => device.id === id));
const dupes = (rows, key) => { const seen = new Map(); for (const row of rows) seen.set(row[key], (seen.get(row[key]) ?? 0) + 1); return [...seen].filter(([, n]) => n > 1).map(([k]) => k); };

test('a schema-103 employee PC moves into its employer\'s company at its first sync on 0.3.29 (real peer link)', { timeout: 600_000 }, async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'workforce-s103-'));
  const dirA = path.join(root, 'employer');
  const dirProbe = path.join(root, 'probe');
  const dirE = path.join(root, 'employee');
  const live = {};
  const findings = { version: pkg.version, commit: process.env.WORKFORCE_EXPECT_COMMIT ?? null, checks: [] };
  const say = (text) => { findings.checks.push(text); t.diagnostic(text); };
  t.after(async () => {
    for (const name of ['e', 'a', 'probe']) await live[name]?.stop().catch(() => undefined);
    if (process.env.WORKFORCE_E2E_LOGS) {
      const out = process.env.WORKFORCE_E2E_LOGS;
      mkdirSync(out, { recursive: true });
      for (const [name, dir] of [['employer', dirA], ['employee', dirE]]) await cp(path.join(dir, 'logs'), path.join(out, name), { recursive: true }).catch(() => undefined);
      writeFileSync(path.join(out, 'findings.json'), JSON.stringify(findings, null, 1));
    }
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }).catch(() => undefined);
  });

  // ---- 0. The source is the tag's
  assert.equal(pkg.version, '0.3.29', 'the tree under test is 0.3.29');
  if (process.env.WORKFORCE_EXPECT_COMMIT) say(`source commit ${process.env.WORKFORCE_EXPECT_COMMIT}`);

  // ---- 1. This PC's real identity: a first start in a probe folder (its runtime.key seals the private key)
  live.probe = await startRuntime({ dataDir: dirProbe, keepData: true, env: E_ENV });
  await live.probe.stop();
  live.probe = undefined;
  const identityRow = one(dirProbe, "SELECT value FROM kv WHERE ns = 'device' AND key = 'identity'");
  const selfRow = one(dirProbe, 'SELECT id, name, fingerprint, public_key FROM devices WHERE self = 1');
  assert.ok(identityRow && selfRow, 'the probe made an identity and a self row');
  const identity = JSON.parse(identityRow.value);
  delete identity.keyHost; // a profile from before has no marker (identity.ts: set at the first read)
  assert.ok(identity.deviceId === selfRow.id && identity.privateCipher && identity.publicKey, 'identity has id, key and sealed private half');
  const eId = selfRow.id;

  // ---- 2. A: the employer, a fresh 0.3.29 company with Mira as a person
  live.a = await startRuntime({ dataDir: dirA, keepData: true, env: A_ENV });
  const info = await live.a.client.call('system.info');
  assert.equal(info.version, '0.3.29', 'the runtime says 0.3.29');
  say(`runtime version ${info.version}`);
  await live.a.client.call('settings.update', { profile: { company: 'Gartenverein Beispiel', name: 'Hanna Muster' } });
  const mira = await live.a.client.call('people.save', { name: 'Mira Beispiel' });
  const olga = await live.a.client.call('agents.create', { name: 'Olga', role: 'Vereinsassistentin' });
  await until(() => live.a.client.call('remote.state').then((state) => state.self.companyId), Boolean, 'A to make its Company ID');
  await live.a.stop();
  live.a = undefined;
  // The old pairing's trace on the employer's PC: Mira's PC as her device (no number yet – the start gives it one).
  {
    const db = new DatabaseSync(path.join(dirA, 'workforce.db'));
    try {
      db.prepare('INSERT INTO devices (id, name, kind, role, fingerprint, public_key, addresses, caps, status, self, paired_at, allow) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(eId, 'Miras PC', 'pc', 'home', selfRow.fingerprint, selfRow.public_key, '[]', '{}', 'offline', 0, T, JSON.stringify({ personId: mira.id }));
    } finally { db.close(); }
  }
  live.a = await startRuntime({ dataDir: dirA, keepData: true, env: A_ENV });
  const peer = await until(() => live.a.client.call('system.info').then((value) => value.peer), (state) => state?.status === 'open', 'A to accept requests');
  if (!peer.addresses.length) { t.skip('this machine has no LAN or tailnet address for the peer listener'); return; }
  const aSelf = (await live.a.client.call('remote.state')).self;
  const aRow = one(dirA, 'SELECT id, name, fingerprint, public_key FROM devices WHERE self = 1');
  assert.equal(aRow.id, aSelf.deviceId);
  const aNumbers = await until(async () => one(dirA, 'SELECT n, user_n FROM devices WHERE id = ?', eId), (row) => row?.n != null && row?.user_n != null, 'A to number Mira\'s PC');
  const usersBeforeA = query(dirA, 'SELECT n, ref, kind FROM users ORDER BY n');
  const deviceRowsBeforeA = query(dirA, "SELECT id FROM devices WHERE kind = 'pc'").length;
  say(`A: Company ID ${aSelf.companyId}, Mira = user ${aNumbers.user_n}, her PC = device ${aNumbers.n}; users ${JSON.stringify(usersBeforeA.map((u) => u.ref))}`);

  // ---- 3. E: the real schema-103 profile
  mkdirSync(dirE, { recursive: true });
  copyFileSync(path.join(dirProbe, 'runtime.key'), path.join(dirE, 'runtime.key'));
  if (existsSync(path.join(dirProbe, 'settings.json'))) copyFileSync(path.join(dirProbe, 'settings.json'), path.join(dirE, 'settings.json')); // first run done
  const assets = [
    ['memory/seed.md', '# Garden memory\nMira chose sage.\n'],
    ['memory/agents/ag_ida/profil.md', '---\nname: Ida\n---\nPlant Beete. Salbei, Lavendel.\n'],
    ['workspace/garden/plot.txt', 'Existing project file.\r\n'],
  ];
  for (const [file, text] of assets) { mkdirSync(path.dirname(path.join(dirE, file)), { recursive: true }); writeFileSync(path.join(dirE, file), text); }
  {
    const db = new DatabaseSync(path.join(dirE, 'workforce.db'));
    try {
      db.exec(fixture);
      db.exec(seed.replaceAll('@FUTURE@', String(Date.now() + 30 * 86_400_000)));
      db.prepare("INSERT INTO kv (ns, key, value, updated_at) VALUES ('device', 'identity', ?, ?)").run(JSON.stringify(identity), T);
      const add = db.prepare('INSERT INTO devices (id, name, kind, role, fingerprint, public_key, addresses, caps, status, self, paired_at, allow) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
      add.run(eId, 'Miras PC', 'pc', 'home', selfRow.fingerprint, selfRow.public_key, '[]', '{}', 'offline', 1, T, '{}');
      add.run(aRow.id, 'Gartenbüro', 'pc', 'home', aRow.fingerprint, aRow.public_key, JSON.stringify(peer.addresses), '{}', 'offline', 0, T + 200, JSON.stringify({ joinedAs: 'employee' }));
    } finally { db.close(); }
  }

  // BEFORE (read from the file, nothing running): schema 103, no numbers, no company key, the employer link as an employee
  assert.equal(one(dirE, "SELECT value FROM meta WHERE key = 'schema'").value, '103', 'before: schema 103');
  assert.equal(query(dirE, "SELECT name FROM sqlite_master WHERE name = 'users'").length, 0, 'before: no numbers list yet');
  assert.equal(query(dirE, "SELECT 1 FROM kv WHERE ns = 'company'").length, 0, 'before: no company key');
  assert.deepEqual(query(dirE, "SELECT id, allow FROM devices WHERE self = 0").map((row) => [row.id, row.allow]), [[aRow.id, '{"joinedAs":"employee"}']], 'before: one employer row, joined as employee');
  const tables = { conversations: ['id', 'title'], messages: ['id', 'body'], agents: ['id', 'name'], tasks: ['id', 'title'], knowledge: ['id', 'title'], people: ['id', 'name'], spaces: ['id', 'name'], files: ['id', 'name'], members: ['conversation_id', 'member_id'] };
  const kept = Object.fromEntries(Object.entries(tables).map(([table, [key, field]]) => [table, query(dirE, `SELECT ${key} AS k, ${field} AS v FROM ${table}`)]));
  say(`E before: schema 103; rows ${Object.entries(kept).map(([table, rows]) => `${table} ${rows.length}`).join(', ')}`);
  assert.ok(kept.conversations.length >= 5 && kept.tasks.length >= 15 && kept.agents.length === 2, 'the seed is the full profile');

  // ---- 4. E starts on 0.3.29 and syncs with A
  live.e = await startRuntime({ dataDir: dirE, keepData: true, env: E_ENV });
  assert.equal((await live.e.client.call('system.info')).version, '0.3.29');
  assert.equal(one(dirE, "SELECT value FROM meta WHERE key = 'schema'").value, '128', 'E migrated to 128');
  await until(() => deviceOf(live.a, eId).then((device) => device?.status), (status) => status === 'online', 'A to list Mira\'s PC online', 90_000);
  const eSelf = await until(() => live.e.client.call('remote.state').then((state) => state.self), (self) => self.companyId === aSelf.companyId, 'E to show A\'s Company ID', 90_000);
  say(`E now shows Company ID ${eSelf.companyId} (A: ${aSelf.companyId})`);
  assert.equal(eSelf.deviceId, eId, 'same device identity');

  // The path was the real one: both sides logged the switch.
  const placed = await until(() => logLines(dirA, 'a PC from before is placed in the company'), (lines) => lines.some((line) => line.data?.peer === eId), 'A to log the placement');
  const joined = await until(() => logLines(dirE, 'this PC is a device of the company now'), (lines) => lines.length === 1, 'E to log the switch');
  say(`A placed E: ${JSON.stringify(placed.at(-1).data)}; E joined: ${JSON.stringify(joined[0].data)}`);
  assert.equal(logLines(dirE, 'sync waits: that device did not place this PC in the company yet').length, 0, 'no refusal on the way');

  // Numbers: E's person and device are those A gave it, A's users are the same on E, E's agents are users of the company on both.
  const eMe = await until(async () => one(dirE, 'SELECT n, user_n FROM devices WHERE self = 1'), (row) => row?.n === aNumbers.n && row?.user_n === aNumbers.user_n, 'E to hold the numbers A gave it');
  const usersE = query(dirE, 'SELECT n, ref, kind FROM users ORDER BY n');
  for (const user of usersBeforeA) assert.ok(usersE.some((row) => row.n === user.n && row.ref === user.ref), `A's user ${user.n} (${user.ref}) is the same on E`);
  const ownAgents = ['ag_ida', 'ag_bo'];
  const aUsers = await until(async () => query(dirA, 'SELECT n, ref FROM users ORDER BY n'), (rows) => ownAgents.every((ref) => rows.some((row) => row.ref === ref)), 'A to know E\'s agents as users', 90_000);
  for (const ref of ownAgents) {
    const onE = query(dirE, 'SELECT n FROM users WHERE ref = ?', ref);
    const onA = aUsers.filter((row) => row.ref === ref);
    assert.equal(onE.length, 1, `${ref}: one user on E`);
    assert.deepEqual(onA.map((row) => row.n), onE.map((row) => row.n), `${ref}: the same number on both`);
    assert.ok(onE[0].n > Math.max(...usersBeforeA.map((user) => user.n)), `${ref} sits above the company's numbers`);
  }
  assert.deepEqual([dupes(aUsers, 'ref'), dupes(aUsers, 'n'), dupes(usersE, 'ref'), dupes(usersE, 'n')], [[], [], [], []], 'no user twice (by id or number), on either side');
  const devicesE = query(dirE, "SELECT id, public_key, self, n FROM devices WHERE kind = 'pc'");
  const devicesA = query(dirA, "SELECT id, public_key, self, n FROM devices WHERE kind = 'pc'");
  assert.deepEqual([dupes(devicesE, 'public_key'), dupes(devicesA, 'public_key'), dupes(devicesE.filter((d) => d.n != null), 'n'), dupes(devicesA.filter((d) => d.n != null), 'n')], [[], [], [], []], 'no PC twice, on either side');
  assert.equal(devicesA.length, deviceRowsBeforeA, 'A holds no extra PC row after the switch');
  assert.equal(devicesE.filter((device) => device.public_key === aRow.public_key).length, 1, 'E holds the employer once');
  assert.equal(query(dirE, "SELECT 1 FROM kv WHERE ns = 'company' AND key = 'key'").length, 1, 'E holds one company key');
  say(`numbers: E = user ${eMe.user_n} / device ${eMe.n} (A's numbers); E's agents ${JSON.stringify(ownAgents.map((ref) => query(dirE, 'SELECT n FROM users WHERE ref = ?', ref)[0].n))}; users on A ${aUsers.length}, on E ${usersE.length}`);

  // A sees E as Mira's PC, once.
  const seen = await deviceOf(live.a, eId);
  assert.equal(seen.personId, mira.id, 'A lists the PC as Mira\'s');
  assert.equal((await live.a.client.call('devices.list')).filter((device) => device.id === eId).length, 1, 'once in A\'s list');

  // Migration: one copy of schema 103, the work of before is still there.
  const copies = readdirSync(path.join(dirE, 'backups', 'pre-upgrade')).filter((name) => name.endsWith('.db'));
  assert.equal(copies.length, 1, 'one pre-upgrade copy');
  const copy = new DatabaseSync(path.join(dirE, 'backups', 'pre-upgrade', copies[0]), { readOnly: true });
  try { assert.equal(copy.prepare("SELECT value FROM meta WHERE key = 'schema'").get().value, '103', 'the copy is schema 103'); } finally { copy.close(); }
  for (const [table, [key, field]] of Object.entries(tables)) {
    const now = new Map(query(dirE, `SELECT ${key} AS k, ${field} AS v FROM ${table}`).map((row) => [row.k, row.v]));
    for (const row of kept[table]) {
      if (table === 'members') continue; // the person's own member rows may be re-keyed by the switch; counted below
      assert.ok(now.has(row.k), `${table} ${row.k} is still there`);
      assert.equal(now.get(row.k), row.v, `${table} ${row.k}: same ${field}`);
    }
  }
  assert.ok(query(dirE, 'SELECT 1 FROM members').length >= kept.members.length, 'no chat member lost');
  for (const [file, text] of assets) {
    const here = path.join(dirE, file);
    say(`file ${file}: ${existsSync(here) ? (readFileSync(here, 'utf8') === text ? 'unchanged' : 'CHANGED') : 'moved or gone'}`);
  }

  // ---- 5. The link works as one company's: A -> E and back, in her terms
  const chat = await live.a.client.call('chats.create', { title: 'Mit Mira', agentIds: [], people: [mira.id] });
  await live.a.client.call('messages.send', { conversationId: chat.id, body: 'Hallo Mira' });
  const down = await until(() => live.e.client.call('messages.list', { conversationId: chat.id }).catch(() => []), (list) => list.some((message) => message.body === 'Hallo Mira'), 'the employer\'s line on E', 90_000);
  assert.equal(down.find((message) => message.body === 'Hallo Mira').authorId, 'owner', 'the employer is the owner there');
  await live.e.client.call('messages.send', { conversationId: chat.id, body: 'Hallo, von meinem PC' });
  const back = await until(() => live.a.client.call('messages.list', { conversationId: chat.id }), (list) => list.some((message) => message.body === 'Hallo, von meinem PC'), 'her line on A', 90_000);
  assert.equal(back.find((message) => message.body === 'Hallo, von meinem PC').authorId, mira.id, 'hers, not the employer\'s');
  const agentsE = await live.e.client.call('agents.list');
  say(`Olga (A's agent) on E: ${agentsE.some((agent) => agent.id === olga.id)}; own agents on E: ${['ag_ida', 'ag_bo'].filter((id) => agentsE.some((agent) => agent.id === id)).join(',')}`);
  assert.ok(agentsE.some((agent) => agent.id === olga.id), 'the company\'s agent is on E');
  const company = (await live.e.client.call('settings.get')).profile?.company;
  say(`company name on E: ${company}`);
  say('first sync after the migration: OK');
});
