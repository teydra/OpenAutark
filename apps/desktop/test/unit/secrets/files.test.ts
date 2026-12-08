// The route files of the secrets catalog (owner 29.10.2026 – a catalog like a skill; runtime/secrets/files.ts,
// file-format.ts): <data>/secrets/<route>.md lists several entries – id, name (## heading), kind, tags, source,
// fields and the description, never a value or hint. Round Schlank 27.11.2026: they are the one store of what describes
// an entry – the table keeps only the value side; every vault change writes them; an entry that changes its route leaves
// its old file; a disk edit of a name, description, tags or source is the entry's description at once (a value in it
// becomes its handle), an edit of kind or fields is written back; an entry without a vault entry is "value missing"
// until the person stores a value (or deletes it); what the table described before moves into the files once.
// Owns: these assertions only. Never: a real keychain or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate } from '../../../src/runtime/db/migrate.ts';
import { ManualClock } from '../fakes.ts';
import { MemoryLogger } from '../fakes.ts';
import { SecretVault } from '../../../src/runtime/secrets/service.ts';
import { SecretFiles } from '../../../src/runtime/secrets/files.ts';
import { RootWatcher } from '../../../src/runtime/root/watcher.ts';
import { ROOT_SECRETS } from '../../../src/runtime/root/layout.ts';
import { parseRouteFile, renderRouteFile } from '../../../src/runtime/secrets/file-format.ts';
import { tempDir } from '../store/helpers.ts';

const host = {
  encrypt: async (plain: string) => Uint8Array.from(Buffer.from(plain, 'utf8'), (byte) => byte ^ 0x5a),
  decrypt: async (cipher: Uint8Array) => Buffer.from(Uint8Array.from(cipher, (byte) => byte ^ 0x5a)).toString('utf8'),
};
const VALUE = 'sk-live-files-test-0000111122223333';

async function setup(t: { after(fn: () => void): void }, db = new Db(':memory:'), dir?: string) {
  const temp = dir ? { dir, cleanup: () => undefined } : tempDir('wf-secret-files-');
  t.after(temp.cleanup);
  if (!dir) migrate(db);
  const clock = new ManualClock();
  const log = new MemoryLogger();
  const events: unknown[] = [];
  const root = new RootWatcher({ root: temp.dir, clock, log, watch: false });
  root.start();
  const files = new SecretFiles({ dataDir: temp.dir, clock, log, bus: { emit: (_event: string, data: unknown) => { events.push(data); } } as never, root });
  const vault = new SecretVault({ db, host, clock, files });
  const heard: string[] = [];
  vault.observe((id) => { heard.push(id); });
  await vault.init();
  t.after(() => { files.stop(); root.stop(); });
  const file = (name: string) => path.join(temp.dir, ROOT_SECRETS, `${name}.md`);
  const read = (name: string) => readFileSync(file(name), 'utf8');
  /** A person's edit on disk, handed to the owner the way the watcher does. */
  const edit = (name: string, text: string) => { writeFileSync(file(name), text); root.nudge(ROOT_SECRETS, [`${name}.md`]); files.flush(); };
  return { dir: temp.dir, db, vault, files, root, events, heard, file, read, edit };
}

test('one file per route listing several entries – name, id, kind, tags, source, fields, description; never a value or hint; the table holds none of it', async (t) => {
  const f = await setup(t);
  const key = await f.vault.save({ label: 'Stripe key', kind: 'api_key', value: VALUE, hint: '3333', description: 'Refunds and payouts.', source: 'dashboard.stripe.com', tags: ['for the API at api.stripe.com'] });
  const token = await f.vault.save({ label: 'GitHub token', kind: 'token', value: 'ghp_files_test_0001', description: 'CI releases.' });
  const login = await f.vault.saveGroup({ label: 'Support login', kind: 'login', fields: [{ field: 'username', kind: 'text', value: 'ada@example.com' }, { field: 'password', kind: 'password', value: 'Pw-files-4821' }] });
  const keys = f.read('keys');
  assert.match(keys, /^---\nroute: keys\n# .*\n---\n## GitHub token\n/);
  assert.ok(keys.includes(`## Stripe key\n- id: ${key.id}\n- kind: api_key\n- tags: for the API at api.stripe.com\n- source: dashboard.stripe.com\n\nRefunds and payouts.`), keys);
  assert.ok(keys.includes(`- id: ${token.id}\n- kind: token\n\nCI releases.`), 'several entries in one route file');
  const logins = f.read('logins');
  assert.match(logins, new RegExp(`## Support login\\n- id: ${login.group.id}\\n- kind: login\\\n- fields: username · text · secret://\\S+; password · password · secret://\\S+`));
  for (const text of [keys, logins]) for (const value of [VALUE, '3333', 'Pw-files-4821', 'ada@example.com', 'a•••', 'ghp_files']) assert.ok(!text.includes(value), value);
  assert.equal(existsSync(f.file(key.id)), false, 'no per-entry files');
  const table = JSON.stringify([f.db.all('SELECT label, description, source, route, tags FROM secrets'), f.db.all('SELECT label, description, source, route, tags FROM secret_groups')]);
  for (const text of ['Stripe', 'Refunds', 'stripe.com', 'Support login', 'keys']) assert.ok(!table.includes(text), `${text}: only in the route file`);
  assert.deepEqual(f.vault.list().find((info) => info.id === key.id)?.description, 'Refunds and payouts.');
});

test('every vault change writes the route files; an entry that changes its route or moves into a group leaves its old file', async (t) => {
  const f = await setup(t);
  const key = await f.vault.save({ label: 'Deploy key', kind: 'api_key', value: VALUE });
  assert.match(f.read('keys'), /## Deploy key/);
  await f.vault.save({ id: key.id, label: 'Deploy key', kind: 'api_key', route: 'servers' });
  assert.equal(existsSync(f.file('keys')), false, 'the empty route file goes');
  assert.match(f.read('servers'), new RegExp(`- id: ${key.id}`));
  const pw = await f.vault.save({ label: 'Mail password', kind: 'password', value: 'Pw-mail-123' });
  await f.vault.saveGroup({ label: 'Mail', kind: 'login', fields: [{ id: pw.id, field: 'password', kind: 'password' }] });
  const logins = f.read('logins');
  assert.ok(!logins.includes(`- id: ${pw.id}\n`) && logins.includes(`secret://${pw.id}`), 'only as a field of its login');
  f.vault.remove(key.id);
  assert.equal(existsSync(f.file('servers')), false);
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(f.events.length, 1, 'secrets.changed told once for the changes of one moment');
});

test('a disk edit of a name, description, tags or source is the description; a value in it becomes its handle; kind is written back', async (t) => {
  const f = await setup(t);
  const key = await f.vault.save({ label: 'Stripe key', kind: 'api_key', value: VALUE, description: 'Refunds.', source: 'stripe.com' });
  f.heard.length = 0;
  f.edit('keys', f.read('keys').replace('## Stripe key', '## Stripe live key').replace('Refunds.', `Refunds and payouts – never ${VALUE}.`)
    .replace('- source: stripe.com', '- tags: payments; live\n- source: dashboard.stripe.com'));
  const info = f.vault.list().find((entry) => entry.id === key.id)!;
  assert.deepEqual([info.label, info.description, info.tags, info.source], ['Stripe live key', `Refunds and payouts – never secret://${key.id}.`, ['payments', 'live'], 'dashboard.stripe.com'], 'a value in the text is stored as its handle');
  assert.ok(!f.read('keys').includes(VALUE), 'and leaves the disk');
  assert.deepEqual(f.heard, [key.id], 'the vault\'s observers (the device sync) hear the edit');
  f.edit('keys', f.read('keys').replace('- kind: api_key', '- kind: password'));
  assert.equal(f.vault.list()[0].kind, 'api_key', 'the kind belongs to the stored value');
  assert.match(f.read('keys'), /- kind: api_key/, 'written back');
  f.edit('keys', f.read('keys').replace('## Stripe live key', '## '));
  assert.equal(f.vault.list()[0].label, 'Stripe live key', 'an empty heading keeps the name');
  assert.deepEqual(f.files.notices(), []);
  f.edit('keys', f.read('keys').replace('Refunds and payouts', 'x'.repeat(4100)));
  assert.equal(f.vault.list()[0].description!.length, 4000, 'cut to the limit');
  assert.deepEqual(f.files.notices().map((notice) => [notice.id, notice.problem]), [['keys', 'invalid']]);
  assert.ok(existsSync(path.join(f.dir, ROOT_SECRETS, 'keys.rejected.md')), 'the person\'s text is kept');
});

test('an entry with a value that its file leaves out is written back; a deleted file is written again', async (t) => {
  const f = await setup(t);
  const key = await f.vault.save({ label: 'Deploy key', kind: 'api_key', value: VALUE, description: 'Deploys.' });
  f.edit('keys', '---\nroute: keys\n---\n');
  assert.match(f.read('keys'), new RegExp(`## Deploy key\\n- id: ${key.id}\\n- kind: api_key\\n\\nDeploys\\.`));
  rmSync(f.file('keys'));
  f.root.nudge(ROOT_SECRETS, ['keys.md']);
  f.files.flush();
  assert.match(f.read('keys'), /## Deploy key/, 'deleting is done in Settings');
});

test('a hand-written entry without a vault entry is "value missing" until the person stores a value; delete removes it', async (t) => {
  const f = await setup(t);
  await f.vault.save({ label: 'Existing', kind: 'note', value: 'note-value-1' });
  f.edit('notes', `${f.read('notes')}\n\n## Wifi at the office\n- id: wifi-office\n- kind: password\n- tags: office\n\nThe guest network password.`);
  const [missing] = f.files.missing();
  assert.deepEqual(missing, { id: 'wifi-office', name: 'Wifi at the office', purpose: 'The guest network password.', kind: 'password', route: 'notes', tags: ['office'] });
  assert.match(f.read('notes'), /## Wifi at the office\n- id: wifi-office/, 'kept in its file');
  await f.vault.save({ id: 'wifi-office', label: missing.name, kind: 'password', value: 'guest-pw-2026', description: missing.purpose, route: missing.route });
  assert.deepEqual(f.files.missing(), [], 'now the vault\'s entry');
  assert.match(f.read('notes'), /## Wifi at the office\n- id: wifi-office\n- kind: password\n- tags: office\n\nThe guest network password\./);
  assert.ok(!f.read('notes').includes('guest-pw-2026'));
  f.vault.remove('wifi-office');
  assert.ok(!f.read('notes').includes('wifi-office'), 'deleted with the entry');
});

test('once: what the table described before round Schlank moves into the route files and leaves the table', async (t) => {
  const db = new Db(':memory:');
  migrate(db);
  db.run(`INSERT INTO secrets (id, label, kind, cipher, created_at, description, source, route, tags) VALUES ('sec_old', 'Old key', 'api_key', ?, 1, 'Builds.', 'ci.example', 'keys', '["ci"]')`, [await host.encrypt('old-key-value-1')]);
  db.run(`INSERT INTO secret_groups (id, label, kind, description, created_at, route) VALUES ('sgr_shop', 'Shop', 'login', 'The shop.', 1, NULL)`);
  db.run(`INSERT INTO secrets (id, label, kind, cipher, created_at, group_id, field) VALUES ('sec_shop_pw', 'Shop · password', 'password', ?, 1, 'sgr_shop', 'password')`, [await host.encrypt('shop-pw-1')]);
  const f = await setup(t, db);
  assert.match(f.read('keys'), /## Old key\n- id: sec_old\n- kind: api_key\n- tags: ci\n- source: ci\.example\n\nBuilds\./);
  assert.match(f.read('logins'), /## Shop\n- id: sgr_shop\n- kind: login\n- fields: password · password · secret:\/\/sec_shop_pw\n\nThe shop\./);
  assert.equal(JSON.stringify(db.all('SELECT label, description, source, route, tags FROM secrets WHERE id = ?', ['sec_old'])), '[{"label":"","description":"","source":null,"route":null,"tags":"[]"}]', 'the table holds no copy');
  assert.deepEqual(f.vault.list().map((info) => [info.id, info.label, info.route]), [['sec_old', 'Old key', 'keys'], ['sec_shop_pw', 'Shop · password', 'logins']]);
  f.files.stop();
  const again = await setup(t, db, f.dir);
  assert.deepEqual(again.vault.groups().map((group) => [group.label, group.description]), [['Shop', 'The shop.']], 'a second start reads the files');
});

test('parse: names with quotes and headings in a description round-trip', async (t) => {
  const f = await setup(t);
  const key = await f.vault.save({ label: 'Say "hi" key', kind: 'api_key', value: VALUE, description: 'Line one\n## not a heading\nLine three' });
  const parsed = parseRouteFile(f.read('keys'));
  assert.equal(parsed.route, 'keys');
  assert.deepEqual(parsed.entries.map((entry) => [entry.id, entry.name, entry.purpose]), [[key.id, 'Say "hi" key', 'Line one\n## not a heading\nLine three']]);
  assert.equal(renderRouteFile('keys', []), '---\nroute: keys\n' + renderRouteFile('keys', []).split('\n').slice(2).join('\n'));
});
