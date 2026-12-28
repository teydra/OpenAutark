// 24.12.2026 a backup opens as a company of its own (src/runtime/portability/new-company.ts), with the shipped policy and on
// every OS: Restore and Import a company stage it in a new folder beside the running company, its first start puts the data
// in, and the running company stays byte for byte as it is. The copy waits for the person's Start and carries nothing that
// would let it act as the original. A database that appeared meanwhile, a start that died in the middle and a damaged backup.
// Owns: these assertions only. Never: the replacement mock, a real company folder, a whole runtime.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { replacementEnabled, RESTORE_FORMAT, RESTORE_MARKER, startupOwnership } from '../../../src/host/company-ownership.ts';
import { isHome, USER_HOME_FILE, writeHome } from '../../../src/host/user-home.ts';
import { START_FILE } from '../../../src/runtime/onboarding/start-attempt.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate } from '../../../src/runtime/db/migrate.ts';
import { importCompany } from '../../../src/runtime/portability/company.ts';
import { BackupNotOpened, newCompanyPending, openAsNewCompany, stageNewCompany } from '../../../src/runtime/portability/new-company.ts';
import { restoreStatus } from '../../../src/runtime/portability/service.ts';
import { unchanged } from '../db/replacement-refusal.ts';
import { MemoryLogger } from '../fakes.ts';
import { portabilityFixture, remember } from './fixture.ts';

const CIPHER = 'cipher-of-the-original';

/** A company with a chat, a file, a note, a skill, a timed task, a secret and links; its "+" and Restore can open companies. */
function company(t: TestContext) {
  const f = portabilityFixture({ fileDb: true });
  t.after(() => f.cleanup());
  const now = f.time.now();
  f.db.run("INSERT INTO conversations (id, title, created_by, last_seq, created_at, updated_at) VALUES ('ch_garden', 'Garden', 'human', 1, ?, ?)", [now, now]);
  f.db.run("INSERT INTO messages (id, conversation_id, seq, author_id, author_kind, body, created_at) VALUES ('msg_sage', 'ch_garden', 1, 'human', 'human', 'Plant the sage.', ?)", [now]);
  f.db.run("INSERT INTO schedules (id, owner_id, kind, title, spec, next_at, created_at) VALUES ('sch_mail', ?, 'agent', 'Send the invoices', '{}', 1, ?)", [f.manager.id, now]);
  f.db.run("INSERT INTO secrets (id, label, kind, cipher, created_at) VALUES ('sec_shop', 'Shop login', 'password', ?, ?)", [new Uint8Array(Buffer.from(CIPHER)), now]);
  f.db.run("INSERT INTO kv (ns, key, value, updated_at) VALUES ('device', 'identity', '{}', 1), ('company', 'key', '{}', 1), ('sync.home', 'x', '{}', 1), ('cloud.jobs.owed', 'x', '{}', 1), ('plan-pc.told', 'x', '1', 1), ('keep', 'me', '1', 1)");
  f.db.run("INSERT INTO devices (id, name, kind, role, fingerprint, addresses, status, self) VALUES ('dev_self', 'PC', 'pc', 'home', 'a', '[]', 'online', 1), ('dev_phone', 'Phone', 'phone', 'client', 'b', '[\"192.0.2.7\"]', 'online', 0)");
  f.db.run("INSERT INTO tokens (id, device_id, kind, hash, scope, created_at) VALUES ('tok_1', 'dev_phone', 'device', 'h', 'client', ?)", [now]);
  remember(f, f.manager.id, 'Office', 'Berlin');
  fs.writeFileSync(path.join(f.paths.blobs, 'photo.bin'), 'bytes of a photo');
  fs.writeFileSync(path.join(f.paths.data, 'settings.json'), '// Autark settings: a comment above each key, as the app writes them\n{\n  "profile": {\n    // the name\n    "company": "Herb Shop",\n  },\n}\n');
  fs.mkdirSync(path.join(f.paths.workspace, 'skills', 'voice'), { recursive: true });
  fs.writeFileSync(path.join(f.paths.workspace, 'skills', 'voice', 'SKILL.md'), '---\nname: voice\n---\n');

  const dir = path.join(f.root, 'companies');
  const opened: string[] = [];
  Object.assign(f.s, { host: { app: { dataDir: f.paths.data, companies: { first: f.paths.data, dir } }, openCompany: async ({ id }: { id: string }) => { opened.push(id); return { ok: true, id }; } } });
  const target = path.join(dir, 'company-2');
  const log = new MemoryLogger();
  const start = () => openAsNewCompany(target, log, { workspace: path.join(target, 'workspace'), now: now + 5 });
  return { f, dir, target, opened, log, start, backup: () => f.portability.backup(path.join(f.root, 'backup')) };
}

const rows = (file: string, sql: string) => {
  const db = new DatabaseSync(file, { readOnly: true });
  try { return db.prepare(sql).all().map((row) => ({ ...row })); } finally { db.close(); }
};

const same = (dir: string) => rows(path.join(dir, 'workforce.db'), "SELECT body FROM messages WHERE id = 'msg_sage'");

for (const entry of ['Restore', 'Import a company'] as const) {
  test(`${entry}: the backup opens as a new company with its chats and files; the running one stays exactly as it is`, async (t) => {
    assert.equal(replacementEnabled(), false, 'the shipped policy: nothing is replaced in place');
    const c = company(t);
    const { f, target } = c;
    const backup = await c.backup();
    const original = unchanged(f.paths.data);
    const kept = unchanged(backup.path);
    const done = entry === 'Restore' ? await f.portability.restore(backup.path) : await importCompany(f.s as RuntimeServices, path.join(backup.path, 'manifest.json'));
    assert.deepEqual(done, { ok: true, id: 'company-2' });
    assert.deepEqual(c.opened, ['company-2'], 'main opens it');
    assert.deepEqual(fs.readdirSync(target), [RESTORE_MARKER], 'only the note: the data goes in at its first start');

    assert.equal(c.start(), true);
    original();
    kept();
    assert.equal(newCompanyPending(target), false);
    assert.equal(c.start(), false, 'once only');
    assert.equal(fs.readFileSync(path.join(target, 'blobs', 'photo.bin'), 'utf8'), 'bytes of a photo');
    assert.match(fs.readFileSync(path.join(target, 'memory', 'agents', f.manager.id, 'office.md'), 'utf8'), /Berlin/);
    assert.ok(fs.existsSync(path.join(target, 'workspace', 'skills', 'voice', 'SKILL.md')), 'skills go into its own workspace');
    assert.equal(JSON.parse(fs.readFileSync(path.join(target, 'settings.json'), 'utf8')).profile.company, 'Herb Shop (backup)', 'told apart by its name');
    assert.deepEqual(fs.readdirSync(target).filter((name) => /\.part$|^before-|^restore-from/.test(name)), []);

    const db = new Db(path.join(target, 'workforce.db')); // the app's own open and migration take it
    try {
      migrate(db);
      assert.equal(db.get<{ body: string }>("SELECT body FROM messages WHERE id = 'msg_sage'")?.body, 'Plant the sage.');
      assert.equal(db.get<{ n: number }>('SELECT COUNT(*) AS n FROM agents')?.n, f.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM agents')?.n);
    } finally { db.close(); }
  });
}

test('the copy waits for Start and has nothing to act as the original with: no key, no link, no secret value', async (t) => {
  const c = company(t);
  const backup = await c.backup();
  await c.f.portability.restore(backup.path);
  c.start();
  const file = path.join(c.target, 'workforce.db');
  const [stop] = rows(file, "SELECT value FROM kv WHERE ns = 'work' AND key = 'stop'");
  assert.deepEqual(JSON.parse(String(stop.value)), { stopped: true, at: c.f.time.now() + 5, stoppedRuns: 0, why: 'restored' });
  assert.deepEqual(rows(file, "SELECT ns FROM kv WHERE ns IN ('device', 'company', 'sync.home', 'cloud.jobs.owed', 'plan-pc.told', 'keep')"), [{ ns: 'keep' }]);
  assert.deepEqual(rows(file, 'SELECT id, status, addresses FROM devices'), [{ id: 'dev_phone', status: 'revoked', addresses: '[]' }], 'its number stays taken, the link is gone');
  assert.deepEqual(rows(file, 'SELECT id FROM tokens'), []);
  assert.deepEqual(rows(file, "SELECT label, cipher FROM secrets WHERE id = 'sec_shop'"), [{ label: 'Shop login', cipher: null }]);
  assert.deepEqual(rows(file, 'SELECT id, active FROM schedules'), [{ id: 'sch_mail', active: 1 }], 'timed tasks come along and are held, not lost');
  const status = restoreStatus({ paths: { data: c.target }, host: {} } as never);
  assert.deepEqual(status.last?.reentry, { accounts: 0, secrets: 1, devices: 1, homes: 0 }, 'the person is told what to set up again');
  for (const text of [fs.readFileSync(path.join(c.target, 'restore-result.json'), 'utf8'), JSON.stringify(c.log.entries)]) assert.ok(!text.includes(CIPHER));
  assert.deepEqual(rows(path.join(c.f.paths.data, 'workforce.db'), "SELECT status FROM devices WHERE id = 'dev_phone'"), [{ status: 'online' }], 'the original keeps its links');
});

test('a folder reached through a link or a short name is the same folder: the backup opens there, and a workspace outside is refused', async (t) => {
  const c = company(t);
  const backup = await c.backup();
  await c.f.portability.restore(backup.path);
  const link = path.join(c.f.root, 'linked');
  fs.symlinkSync(c.target, link, 'junction');
  const start = (workspace: string) => openAsNewCompany(link, c.log, { workspace });
  assert.throws(() => start(path.join(c.f.root, 'elsewhere')), BackupNotOpened);
  assert.equal(start(path.join(link, 'workspace')), true);
  assert.equal(same(c.target).length, 1);
  assert.ok(fs.existsSync(path.join(c.target, 'workspace', 'skills', 'voice', 'SKILL.md')));
});

test('what Chromium holds open in the new folder stays its own: a backup leaves it out, and an older one that carries it opens', async (t) => {
  const c = company(t);
  const state = (dir: string) => path.join(dir, 'Extension State');
  const write = (dir: string) => { fs.mkdirSync(state(dir)); fs.writeFileSync(path.join(state(dir), 'LOG'), 'of the original'); };
  write(c.f.paths.data);
  const backup = await c.backup();
  assert.ok(!fs.existsSync(state(backup.path)), 'browser state is no company data');
  write(backup.path); // backups made up to 0.3.76-beta.7 carry it
  await c.f.portability.restore(backup.path);
  fs.mkdirSync(state(c.target)); // the new company's window is there before its data
  const held = new DatabaseSync(path.join(state(c.target), 'held.db')); // SQLite opens without the right to delete, as a program can: on Windows the folder cannot go
  t.after(() => { if (held.isOpen) held.close(); });
  held.exec('CREATE TABLE mine (x)');
  assert.equal(c.start(), true);
  held.close();
  assert.deepEqual(fs.readdirSync(state(c.target)), ['held.db']);
  assert.equal(same(c.target).length, 1);
});

test('a company opened from a backup never says that it is not set up yet: no such mark comes along, and one in its folder is gone before its data counts', async (t) => {
  const c = company(t);
  const backup = await c.backup();
  for (const name of [USER_HOME_FILE, 'User-Home.JSON']) fs.writeFileSync(path.join(backup.path, name), '{"version":1,"user":"legacy","begin":"new"}\n');
  fs.writeFileSync(path.join(backup.path, START_FILE), '{"version":1,"id":"foreign"}\n');
  await c.f.portability.restore(backup.path);
  writeHome(c.target, { user: 'legacy', begin: 'connect' });
  const marked: boolean[] = [];
  const alive = dieAt(t, 'renameSync', (to) => to.endsWith('workforce.db'), () => { marked.push(isHome(c.target)); });
  assert.throws(c.start, BackupNotOpened);
  alive();
  assert.deepEqual(marked, [false], 'gone before the database gets its name');
  assert.equal(c.start(), true);
  assert.equal(same(c.target).length, 1);
  assert.deepEqual(fs.readdirSync(c.target).filter((name) => [USER_HOME_FILE, START_FILE].includes(name.toLowerCase())), []);
});

test('a backup kept read-only opens, and the new company may write its files; without its folder the start says what to do', async (t) => {
  const c = company(t);
  fs.writeFileSync(path.join(c.f.paths.data, 'wake.json'), '{}'); // what the original's wake helper starts from
  const backup = await c.backup();
  const settings = path.join(backup.path, 'settings.json');
  const photo = (dir: string) => path.join(dir, 'blobs', 'photo.bin');
  const mode = (value: number) => { for (const file of [settings, photo(backup.path)]) fs.chmodSync(file, value); };
  await c.f.portability.restore(backup.path);
  mode(0o444);
  fs.mkdirSync(path.join(c.target, 'blobs')); // what a start that was cut short left of a read-only folder
  fs.writeFileSync(photo(c.target), 'half');
  for (const left of [photo(c.target), path.join(c.target, 'blobs')]) fs.chmodSync(left, 0o555);
  try {
    fs.renameSync(backup.path, `${backup.path}-away`);
    assert.throws(c.start, /The backup folder is not there any more/);
    fs.renameSync(`${backup.path}-away`, backup.path);
    assert.equal(c.start(), true);
    assert.equal(fs.statSync(settings).mode & 0o200, 0, 'the backup stays as it was');
  } finally { mode(0o644); }
  assert.equal(JSON.parse(fs.readFileSync(path.join(c.target, 'settings.json'), 'utf8')).profile.company, 'Herb Shop (backup)');
  assert.notEqual(fs.readFileSync(photo(c.target), 'utf8'), 'half');
  fs.appendFileSync(photo(c.target), ' and more');
  assert.ok(!fs.existsSync(path.join(c.target, 'wake.json')), 'no wake helper starts from the note of the original');
});

test('settings nobody can read do not keep a backup closed: they come along as they are', async (t) => {
  const c = company(t);
  fs.writeFileSync(path.join(c.f.paths.data, 'settings.json'), '{ "profile": { "company": ');
  const backup = await c.backup();
  await c.f.portability.restore(backup.path);
  assert.equal(c.start(), true);
  assert.equal(fs.readFileSync(path.join(c.target, 'settings.json'), 'utf8'), '{ "profile": { "company": ');
  assert.equal(same(c.target).length, 1);
});

test('a database that appeared before the first start: refused, and nothing in the folder is touched', async (t) => {
  for (const suffix of ['', '-wal', '-shm', '-journal']) {
    const c = company(t);
    const backup = await c.backup();
    await c.f.portability.restore(backup.path);
    fs.writeFileSync(path.join(c.target, `workforce.db${suffix}`), 'someone else');
    const check = unchanged(c.dir);
    assert.throws(c.start, BackupNotOpened, suffix);
    check();
  }
});

test('a folder that holds anything is never staged', async (t) => {
  const c = company(t);
  const backup = await c.backup();
  const check = unchanged(c.f.paths.data);
  assert.throws(() => stageNewCompany(c.f.paths.data, backup.path, 1), { code: 'conflict' });
  check();
  // Nothing runs in this one and it has no database: a single file of someone's is reason enough.
  const taken = path.join(c.f.root, 'taken');
  fs.mkdirSync(taken);
  fs.writeFileSync(path.join(taken, 'notes.txt'), 'mine');
  assert.throws(() => stageNewCompany(taken, backup.path, 1), { code: 'conflict', message: 'A backup opens only in a new, empty folder.' });
  assert.deepEqual(fs.readdirSync(taken), ['notes.txt']);
});

test('only the note of a new company passes the start gate; a replacement over a company, and a note nobody can read, stay refused', async (t) => {
  const c = company(t);
  const backup = await c.backup();
  await c.f.portability.restore(backup.path);
  startupOwnership(c.target).close();
  const note = path.join(c.target, RESTORE_MARKER);
  const good = JSON.parse(fs.readFileSync(note, 'utf8'));
  assert.equal(good.format, RESTORE_FORMAT);
  for (const other of [JSON.stringify({ ...good, into: undefined }), JSON.stringify({ ...good, into: 'here' }), JSON.stringify({ ...good, version: 2 }), JSON.stringify({ ...good, format: 'x' }), 'null', '{']) {
    fs.writeFileSync(note, other);
    assert.throws(() => startupOwnership(c.target), { code: 'conflict', message: /^Replacement disabled/ }, other);
    assert.equal(c.start(), false, 'and is not opened as a new company');
  }
  assert.deepEqual(fs.readdirSync(c.target), [RESTORE_MARKER]);
});

/** Lets one file operation fail once, as a start that died there leaves the folder. */
function dieAt(t: TestContext, name: 'cpSync' | 'copyFileSync' | 'renameSync' | 'rmSync', when: (target: string) => boolean, before: (from: string, to: string) => void = () => {}) {
  const real = fs[name] as (...args: unknown[]) => unknown;
  let died = 0;
  (fs as unknown as Record<string, unknown>)[name] = (...args: unknown[]) => {
    const target = String(name === 'rmSync' ? args[0] : args[1]);
    if (!died && when(target)) { died++; before(String(args[0]), target); throw new Error('died here'); }
    return real(...args);
  };
  syncBuiltinESMExports();
  const back = () => { (fs as unknown as Record<string, unknown>)[name] = real; syncBuiltinESMExports(); };
  t.after(back);
  return () => { back(); assert.equal(died, 1, 'reached the point'); };
}

for (const [where, name, when, before] of [
  ['while the files go in', 'cpSync', (to: string) => to.endsWith('blobs'), (_: string, to: string) => { fs.mkdirSync(to, { recursive: true }); fs.writeFileSync(path.join(to, 'half.bin'), 'x'); }],
  ['while the database goes in', 'copyFileSync', (to: string) => to.endsWith('workforce.db.part'), (from: string, to: string) => fs.writeFileSync(to, fs.readFileSync(from).subarray(0, 5000))],
  ['before the database gets its name', 'renameSync', (to: string) => to.endsWith('workforce.db')],
  ['before the note is taken away', 'rmSync', (to: string) => to.endsWith(RESTORE_MARKER)],
] as const) {
  test(`a start that died ${where}: the next one finishes from the untouched backup`, async (t) => {
    const c = company(t);
    const backup = await c.backup();
    await c.f.portability.restore(backup.path);
    const kept = unchanged(backup.path);
    const alive = dieAt(t, name, when, before);
    assert.throws(c.start, BackupNotOpened);
    alive();
    if (name !== 'rmSync') assert.equal(fs.existsSync(path.join(c.target, 'workforce.db')), false, 'half a company has no database to open');
    assert.equal(newCompanyPending(c.target), true, 'the next start tries again');
    assert.equal(c.start(), true);
    kept();
    assert.deepEqual(same(c.target), [{ body: 'Plant the sage.' }]);
    assert.deepEqual(fs.readdirSync(path.join(c.target, 'blobs')).filter((file) => file === 'half.bin'), []);
    assert.deepEqual(fs.readdirSync(c.target).filter((file) => file.includes('.part')), []);
    assert.equal(restoreStatus({ paths: { data: c.target }, host: {} } as never).last?.reentry?.secrets, 1, 'still says what to set up again');
  });
}

test('a damaged backup is refused before a folder is made; one damaged later never opens, and a whole one again does', async (t) => {
  const c = company(t);
  const backup = await c.backup();
  const file = path.join(backup.path, 'workforce.db');
  const whole = fs.readFileSync(file);
  for (const broken of [whole.subarray(0, whole.length - 4096), Buffer.from('not a database'.padEnd(200)), Buffer.alloc(0)]) {
    fs.writeFileSync(file, broken);
    await assert.rejects(c.f.portability.restore(backup.path), { code: 'bad_request' });
  }
  fs.writeFileSync(file, whole);
  fs.writeFileSync(`${file}-wal`, 'written after the backup');
  await assert.rejects(c.f.portability.restore(backup.path), { code: 'bad_request' });
  fs.rmSync(`${file}-wal`);
  await assert.rejects(c.f.portability.restore(path.join(c.f.root, 'missing')), { code: 'bad_request' });
  assert.deepEqual([fs.existsSync(c.dir), c.opened], [false, []]);

  await c.f.portability.restore(backup.path);
  const inside = Buffer.from(whole);
  inside.fill(0xff, 4096, 4096 * 6); // right length and header, broken pages
  fs.writeFileSync(file, inside);
  assert.throws(c.start, BackupNotOpened);
  assert.equal(fs.existsSync(path.join(c.target, 'workforce.db')), false);
  // One page of the messages, which nothing else reads while the copy is made.
  const [{ rootpage }] = rows(file, "SELECT rootpage FROM sqlite_schema WHERE type = 'table' AND name = 'messages'");
  const page = whole.readUInt16BE(16) === 1 ? 65_536 : whole.readUInt16BE(16);
  const hidden = Buffer.from(whole);
  hidden.fill(0xff, page * (Number(rootpage) - 1), page * Number(rootpage));
  fs.writeFileSync(file, hidden);
  assert.throws(c.start, BackupNotOpened, 'a damaged page of the messages');
  assert.equal(fs.existsSync(path.join(c.target, 'workforce.db')), false);
  fs.writeFileSync(file, whole);
  assert.equal(c.start(), true);
  assert.deepEqual(same(c.target), [{ body: 'Plant the sage.' }]);
});

test('without a desktop app that opens companies: a refusal in plain words, and no folder', async (t) => {
  const c = company(t);
  const backup = await c.backup();
  Object.assign(c.f.s, { host: { app: { dataDir: c.f.paths.data } } });
  await assert.rejects(c.f.portability.restore(backup.path), { code: 'unavailable', message: 'A backup opens as a new company only in the Autark desktop app.' });
  assert.equal(fs.existsSync(c.dir), false);
});

test('main.ts starts timed tasks and watches only through afterFirstStart (agents/work-stop.ts)', () => {
  const main = fs.readFileSync(path.join(import.meta.dirname, '../../../src/runtime/main.ts'), 'utf8');
  assert.match(main, /afterFirstStart\(s, \(\) => \{ core\.scheduler\.start\(\); watches\.start\(\); \}\)/);
  assert.equal(main.match(/(scheduler|watches)\.start\(\)/g)?.length, 2);
});
